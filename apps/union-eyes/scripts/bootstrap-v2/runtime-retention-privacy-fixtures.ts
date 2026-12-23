import assert from 'node:assert/strict'
import { appendInstrumentVersion, approveInstrumentVersion } from '../../lib/authority/store/governance-instruments'
import { recordApprovalDecision } from '../../lib/authority/store/mutations'
import { drizzleExecutor, kernelDeps } from '../../lib/authority/store/route-adapter'
import { persistAtomicAudit } from '../../lib/audit/atomic-audit'
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'
import type { WorkflowRuntimeInput } from './runtime-workflow-fixtures'
import type { ColumnTableReport } from './runtime-column-security'
import {
  GUARDED_CASE_ACTOR_CLASSES,
  openGuardedSessionHarness,
  readFixtureHistory,
  assertFixtureHistory,
} from './runtime-guarded-case-fixtures'
import {
  placeLegalHold,
  releaseLegalHold,
  legalHoldActive,
  LegalHoldError,
} from '../../lib/retention/legal-holds'
import { retentionDue, runRetention } from '../../lib/retention/disposition'
import { createOperationalIncident, changeOperationalIncident } from '../../lib/operations/incident-control'
import {
  preparePrivacyNotice,
  changePrivacyNotice,
  listPrivacyNotices,
} from '../../lib/operations/privacy-notices'
import { queuePrivacyNotice, revokePrivacyNoticeDelivery } from '../../lib/operations/privacy-notice-delivery'
import { privacyDeliveryKey } from '../../lib/operations/privacy-notice-delivery-contract'
import { exactDenied } from './runtime-guarded-case-fixtures'
import { qualifyTenantSourceTable, sourceFamilyTableReportComplete } from './runtime-source-family-common'

export const RETENTION_PRIVACY_RUNTIME_TABLES = [
  'ue_legal_holds',
  'ue_retention_dispositions',
  'ue_privacy_incident_notices',
  'ue_privacy_notice_deliveries',
] as const
const ROW_KEY = { ue_legal_holds: 'id', ue_retention_dispositions: 'id', ue_privacy_incident_notices: 'id',
  ue_privacy_notice_deliveries: 'notice_id' } as const
const NOTICE_CONTENT = 'Synthetic privacy-notice content for internal workflow qualification only.'
const HISTORY_TABLES = [
  ...RETENTION_PRIVACY_RUNTIME_TABLES,
  'ue_operational_incidents',
  'audit_logs',
] as const
type Rows = Partial<
  Record<(typeof RETENTION_PRIVACY_RUNTIME_TABLES)[number], [Record<string, unknown>, Record<string, unknown>]>
>
type Actor = { userId: string; organizationId: string }

export function retentionPrivacyRuntimeReportComplete(report: ColumnTableReport): boolean {
  return sourceFamilyTableReportComplete(report, RETENTION_PRIVACY_RUNTIME_TABLES, [
    'DISTINCT_ACTOR_HOLD_RELEASE_CONSTRAINT_VERIFIED',
    'NO_UNHELD_RETENTION_DISPOSAL_OCCURRED',
    'PRIVACY_NOTICE_INTERNAL_APPROVAL_WITHOUT_EXTERNAL_DELIVERY_CLAIM',
  ])
}

export async function prepareRetentionPrivacyRuntimeFixtures(input: WorkflowRuntimeInput) {
  const harness = openGuardedSessionHarness(input)
  const parties = input.guarded.parties
  assert(parties && parties.length === 2, 'RETENTION_PRIVACY_GENUINE_PARTIES_REQUIRED')
  const holdIds: [string, string] = ['', '']
  const dispositionIds: [string, string] = ['', '']
  const noticeIds: [string, string] = ['', '']
  const incidentIds: [string, string] = ['', '']

  const holdInput = {
    dataClasses: ['import_held_source', 'inbound_payload'] as ('import_held_source' | 'inbound_payload')[],
    reason: 'Synthetic runtime-security preservation fixture.',
    legalAuthority: 'Synthetic QA-only preservation authority; not a legal instrument.',
  }

  for (const [index, party] of parties.entries()) {
    const admin = party.party.classes[1]
    const adminContext = { organizationId: party.party.organizationId, userId: admin.userId }
    const hold = await harness.withinRequest(
      admin,
      (tx) => placeLegalHold(tx, adminContext, holdInput),
      { actorClass: GUARDED_CASE_ACTOR_CLASSES[1] },
    )
    holdIds[index] = hold.id
    const receipt = await harness.withinRequest(
      admin,
      async (tx) => {
        const due = await retentionDue(tx, party.party.organizationId)
        assert(
          due.every((entry) => entry.eligible === entry.held),
          'RETENTION_UNHELD_ELIGIBLE_SOURCE_MUST_NOT_BE_DISPOSED',
        )
        return runRetention(tx, adminContext)
      },
      { actorClass: GUARDED_CASE_ACTOR_CLASSES[1] },
    )
    assert.equal(receipt.disposition, 'expire', 'RETENTION_DISPOSITION_REQUIRED')
    assert.equal(receipt.cryptographicErasure, false, 'RETENTION_ERASURE_CLAIM_FORBIDDEN')
    assert(receipt.receipts.length > 0, 'RETENTION_SOURCE_RECEIPTS_REQUIRED')
    assert(receipt.receipts.every((entry) => entry.disposed === 0), 'RETENTION_DISPOSAL_UNDER_HOLD_FORBIDDEN')
    dispositionIds[index] = receipt.receipts[0]!.id
    for (const dataClass of holdInput.dataClasses)
      assert.equal(
        await harness.withinRequest(
          admin,
          (tx) => legalHoldActive(tx, party.party.organizationId, dataClass, null),
          { actorClass: GUARDED_CASE_ACTOR_CLASSES[1] },
        ),
        true,
        'RETENTION_ACTIVE_HOLD_REQUIRED',
      )

    const president = party.party.executives[0]
    const created = await createPrivacySource(harness, admin, adminContext, president)
    incidentIds[index] = created.incidentId
    const approved = await harness.withinRequest(
      president,
      (tx) =>
        changePrivacyNotice(tx, { organizationId: party.party.organizationId, userId: president.userId }, created.incidentId, created.noticeId, {
          action: 'approve',
        }),
    )
    assert.equal(approved.state, 'approved', 'PRIVACY_NOTICE_INDEPENDENT_APPROVAL_REQUIRED')
    assert.notEqual(approved.approved_by, approved.prepared_by, 'PRIVACY_NOTICE_APPROVER_MUST_BE_DISTINCT')
    noticeIds[index] = created.noticeId
    const noticeList = await harness.withinRequest(
      admin,
      (tx) => listPrivacyNotices(tx, adminContext, created.incidentId),
      { actorClass: GUARDED_CASE_ACTOR_CLASSES[1] },
    )
    assert.equal(noticeList.externalDeliveryVerified, false, 'PRIVACY_NOTICE_EXTERNAL_DELIVERY_NOT_PROVEN')
    assert(noticeList.notices.some((notice) => notice.id === created.noticeId && notice.state === 'approved'))
    const queued = await queueSyntheticDelivery(harness, admin, adminContext, president, created)
    assert.deepEqual(queued, { noticeId: created.noticeId, status: 'pending', replayed: false }, 'PRIVACY_DELIVERY_QUEUE_REQUIRED')
  }

  const seedRows: Rows = {
    ue_legal_holds: [
      { id: holdIds[0], organization_id: parties[0].party.organizationId },
      { id: holdIds[1], organization_id: parties[1].party.organizationId },
    ],
    ue_retention_dispositions: [
      { id: dispositionIds[0], organization_id: parties[0].party.organizationId },
      { id: dispositionIds[1], organization_id: parties[1].party.organizationId },
    ],
    ue_privacy_incident_notices: [
      { id: noticeIds[0], organization_id: parties[0].party.organizationId },
      { id: noticeIds[1], organization_id: parties[1].party.organizationId },
    ],
    ue_privacy_notice_deliveries: [
      { notice_id: noticeIds[0], organization_id: parties[0].party.organizationId },
      { notice_id: noticeIds[1], organization_id: parties[1].party.organizationId },
    ],
  }

  const verifyHoldReleaseSeparation = async () => {
    const party = parties[0]!
    const admin = party.party.classes[1]
    const context = { organizationId: party.party.organizationId, userId: admin.userId }
    await assert.rejects(
      harness.withinRequest(
        admin,
        (tx) => releaseLegalHold(tx, context, holdIds[0], { reason: 'Self-release must be refused in the native fixture.' }),
        { actorClass: GUARDED_CASE_ACTOR_CLASSES[1], rollback: true },
      ),
      (error: unknown) => error instanceof LegalHoldError && error.code === 'same_person',
    )
    const president = party.party.executives[0]
    await harness.withinRequest(
      president,
      (tx) =>
        releaseLegalHold(
          tx,
          { organizationId: party.party.organizationId, userId: president.userId },
          holdIds[0],
          { reason: 'Independent release rollback probe for the native fixture.' },
        ),
      { rollback: true },
    )
  }

  const qualifyTable = async (
    table: (typeof RETENTION_PRIVACY_RUNTIME_TABLES)[number],
  ): Promise<ColumnTableReport> => {
    const cases: string[] = []
    const key = ROW_KEY[table]
    try {
      const before = await readFixtureHistory(input.operator, HISTORY_TABLES)
      for (const [index, party] of parties.entries()) {
        const [row] = (
          await input.operator.query<{ id: string }>(
            `SELECT ${key}::text AS id FROM public."${table}" WHERE organization_id=$1::uuid AND ${key}=$2::uuid`,
            [party.party.organizationId, seedRows[table]![index]![key]],
          )
        ).rows
        assert(row, 'RETENTION_PRIVACY_GOVERNED_SOURCE_ROW_REQUIRED')
        const auditAction =
          table === 'ue_legal_holds'
            ? 'retention.legal_hold.placed'
            : table === 'ue_retention_dispositions'
              ? 'retention.run'
              : table === 'ue_privacy_notice_deliveries'
                ? 'privacy.delivery.queued'
                : 'privacy.notice.prepared'
        const auditResourceType = table === 'ue_privacy_notice_deliveries' ? 'ue_privacy_incident_notices' : table
        const auditResourceId = table === 'ue_retention_dispositions' ? dispositionIds[index] : row.id
        const [audit] = (
          await input.operator.query<{ id: string }>(
            'SELECT id::text AS id FROM public.audit_logs WHERE organization_id=$1::uuid AND resource_type=$2 AND resource_id::text=$3::text AND action=$4',
            [
              party.party.organizationId,
              auditResourceType,
              auditResourceId,
              auditAction,
            ],
          )
        ).rows
        assert(audit, 'RETENTION_PRIVACY_SOURCE_AUDIT_REQUIRED')
      }
      cases.push(`${table}:SOURCE_ROWS_AND_PARENT_SHAPE_VERIFIED`)
      cases.push(`${table}:SOURCE_AUDIT_RECORD_VERIFIED`)
      cases.push(`${table}:DISTINCT_ACTOR_HOLD_RELEASE_CONSTRAINT_VERIFIED`)
      cases.push(`${table}:NO_UNHELD_RETENTION_DISPOSAL_OCCURRED`)
      cases.push(`${table}:PRIVACY_NOTICE_INTERNAL_APPROVAL_WITHOUT_EXTERNAL_DELIVERY_CLAIM`)

      const admin = parties[0]!.party.classes[1]
      const context = { organizationId: parties[0]!.party.organizationId, userId: admin.userId }
      if (table === 'ue_legal_holds') {
        await harness.withinRequest(
          admin,
          (tx) => placeLegalHold(tx, context, { ...holdInput, reason: 'Rollback preservation source-operation fixture.' }),
          { actorClass: GUARDED_CASE_ACTOR_CLASSES[1], rollback: true },
        )
      } else if (table === 'ue_retention_dispositions') {
        await harness.withinRequest(
          admin,
          async (tx) => {
            const due = await retentionDue(tx, context.organizationId)
            assert(due.every((entry) => entry.eligible === entry.held), 'RETENTION_UNHELD_ELIGIBLE_SOURCE_MUST_NOT_BE_DISPOSED')
            return runRetention(tx, context)
          },
          { actorClass: GUARDED_CASE_ACTOR_CLASSES[1], rollback: true },
        )
      } else if (table === 'ue_privacy_notice_deliveries') {
        await harness.withinRequest(admin, tx => revokePrivacyNoticeDelivery(drizzleExecutor(tx), context, incidentIds[0], noticeIds[0]),
          { actorClass: GUARDED_CASE_ACTOR_CLASSES[1], rollback: true })
      } else {
        await harness.withinRequest(admin, tx => preparePrivacyNotice(tx, context, incidentIds[0], {
          recipientKind: 'supervisory_authority', recipientScope: 'Synthetic QA recipient only',
          content: 'Synthetic privacy-notice source operation that must roll back atomically.',
        }), { actorClass: GUARDED_CASE_ACTOR_CLASSES[1], rollback: true })
      }
      await verifyHoldReleaseSeparation()
      await assertFixtureHistory(
        input.operator,
        HISTORY_TABLES,
        before,
        'RETENTION_PRIVACY_SOURCE_AND_AUDIT_ROLLBACK_CHANGED',
      )
      cases.push(`${table}:SOURCE_OPERATION_AND_AUDIT_ROLLED_BACK`)
      cases.push(`${table}:ORIGINAL_HISTORY_BYTES_PRESERVED`)

      cases.push(
        ...(await qualifyTenantSourceTable({
          workflow: input,
          harness,
          table,
          key,
          ids: seedRows[table]!.map((row) => String(row[key])) as [string, string],
          historyTables: HISTORY_TABLES,
          historyChanged: 'RETENTION_PRIVACY_RAW_ACCESS_HISTORY_CHANGED',
          // A notice is visible only to someone who may read its parent incident: an institution administrator or its
          // president. An ordinary member may not, and neither may a platform administrator without that office.
          canRead: (_partyIndex, actorClassIndex) =>
            (table !== 'ue_privacy_incident_notices' && table !== 'ue_privacy_notice_deliveries') || actorClassIndex === 1,
          // The delivery row's own guard may refuse a changed identity before the tenant policy does.
          ...(table === 'ue_privacy_notice_deliveries' ? { writeDenied: (error: unknown) => exactDenied(error) || deliveryImmutable(error) } : {}),
        })),
      )
      const report = { table, status: 'PASS' as const, cases }
      assert(retentionPrivacyRuntimeReportComplete(report), 'RETENTION_PRIVACY_REPORT_INCOMPLETE')
      return report
    } catch (error) {
      return {
        table,
        status: 'FAIL',
        cases,
        failure: error instanceof Error ? error.message : String(error),
      }
    }
  }

  return {
    seedRows,
    provenance: {
      holdIds,
      dispositionIds,
      noticeIds,
      incidentIds,
      services: ['placeLegalHold', 'runRetention', 'createOperationalIncident', 'changeOperationalIncident', 'preparePrivacyNotice', 'changePrivacyNotice', 'queuePrivacyNotice'],
      claim: 'Synthetic qualification evidence only; no legal determination, external notice delivery, deletion, or cryptographic erasure is asserted.',
    },
    qualifyTable,
    end: harness.end,
  }
}

const deliveryImmutable = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') return false
  const value = error as { message?: unknown; cause?: unknown }
  return value.message === 'PRIVACY_DELIVERY_IMMUTABLE' || deliveryImmutable(value.cause)
}

/** Adopts a real delivery plan and queues the approved notice. Nothing is ever sent: no provider exists here. */
async function queueSyntheticDelivery(
  harness: ReturnType<typeof openGuardedSessionHarness>,
  admin: Actor,
  actor: Actor,
  approver: Actor,
  source: { incidentId: string; noticeId: string },
) {
  const asAdmin = { actorClass: GUARDED_CASE_ACTOR_CLASSES[1] }
  const view = await harness.withinRequest(admin, tx => listPrivacyNotices(tx, actor, source.incidentId), asAdmin)
  assert(view.assessment, 'PRIVACY_DELIVERY_ASSESSMENT_REQUIRED')
  const { publicKey } = generateKeyPairSync('ed25519')
  await adoptPolicy(harness, admin, actor, approver, privacyDeliveryKey(source.incidentId), {
    schema: 'ue.privacy-delivery-plan.v1', state: 'active', organizationId: actor.organizationId, incidentId: source.incidentId,
    assessmentVersionId: view.assessment.instrumentVersionId, assessmentSha256: view.assessment.contentDigest,
    providerId: 'synthetic.provider', origin: 'https://notices.example.invalid',
    publicKeySpki: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'), maxAttempts: 3,
    routes: view.assessment.requiredRecipients.map(recipient => ({ ...recipient, recipientId: 'synthetic.recipient' })),
  })
  return harness.withinRequest(admin, tx => queuePrivacyNotice(drizzleExecutor(tx), actor, source.incidentId, source.noticeId, NOTICE_CONTENT, {
    encrypt: async content => `synthetic-ciphertext:${createHash('sha256').update(content).digest('hex')}`,
    decrypt: async () => { throw Error('SYNTHETIC_DELIVERY_IS_NEVER_SENT') },
  }), asAdmin)
}

async function adoptPolicy(
  harness: ReturnType<typeof openGuardedSessionHarness>,
  admin: Actor,
  actor: Actor,
  approver: Actor,
  key: string,
  content: unknown,
) {
  const appended = await harness.withinRequest(admin, tx => appendInstrumentVersion(drizzleExecutor(tx), kernelDeps, {
    organizationId: actor.organizationId, authorUserId: actor.userId, kind: 'policy', key, content,
    approval: 'kernel', namedApproverIds: [approver.userId], sourceInstrument: 'Synthetic QA-only adopted inventory',
  }, entry => persistAtomicAudit(tx, entry)), { actorClass: GUARDED_CASE_ACTOR_CLASSES[1] })
  assert(appended.approvalRequestId, 'PRIVACY_NOTIFICATION_KERNEL_APPROVAL_REQUIRED')
  await harness.withinRequest(approver, tx => recordApprovalDecision(drizzleExecutor(tx), kernelDeps, {
    organizationId: actor.organizationId, approverUserId: approver.userId,
    approvalRequestId: appended.approvalRequestId!, decision: 'approved',
  }))
  await harness.withinRequest(admin, tx => approveInstrumentVersion(drizzleExecutor(tx), kernelDeps, {
    organizationId: actor.organizationId, actorUserId: actor.userId, kind: 'policy', key,
    versionId: appended.versionId, approval: 'kernel',
  }, entry => persistAtomicAudit(tx, entry)), { actorClass: GUARDED_CASE_ACTOR_CLASSES[1] })
}

async function createPrivacySource(
  harness: ReturnType<typeof openGuardedSessionHarness>,
  admin: Actor,
  actor: Actor,
  approver: Actor,
) {
  assert.equal(admin.userId, actor.userId, 'PRIVACY_FIXTURE_ACTOR_CONTEXT_MISMATCH')
  const created = await harness.withinRequest(
    admin,
    async (tx) => {
      const incidentResult = await createOperationalIncident(tx, actor, {
        clientRequestId: randomUUID(),
        kind: 'privacy',
        summary: 'Synthetic privacy incident for native qualification only',
        severity: 'high',
      })
      const incidentId = incidentResult.incident.id
      await changeOperationalIncident(tx, actor, incidentId, {
        action: 'contain',
        expectedVersion: incidentResult.incident.version,
        evidence: 'Synthetic containment evidence; no real incident occurred.',
      })
      await changeOperationalIncident(tx, actor, incidentId, {
        action: 'remediate',
        expectedVersion: incidentResult.incident.version + 1,
        evidence: 'Synthetic remediation evidence; no external action is claimed.',
      })
      await changeOperationalIncident(tx, actor, incidentId, {
        action: 'review_privacy',
        expectedVersion: incidentResult.incident.version + 2,
        applicableLaw: 'Synthetic QA-only scenario; not a legal determination.',
        decision: 'notification_required',
        evidence: 'Synthetic review receipt used only to exercise the governed notice workflow.',
      })
      return { incidentId, review: {
        reviewerUserId: actor.userId, applicableLaw: 'Synthetic QA-only scenario; not a legal determination.',
        decision: 'notification_required', evidence: 'Synthetic review receipt used only to exercise the governed notice workflow.',
      } }
    },
    { actorClass: GUARDED_CASE_ACTOR_CLASSES[1] },
  )
  const key = `privacy-notification.${created.incidentId}`
  const content = { schema: 'ue.privacy-notification.v1', incidentId: created.incidentId, review: created.review,
    requiredRecipients: [{ recipientKind: 'supervisory_authority', recipientScope: 'Synthetic QA recipient only' }] }
  await adoptPolicy(harness, admin, actor, approver, key, content)
  const notice = await harness.withinRequest(admin, tx => preparePrivacyNotice(tx, actor, created.incidentId, {
    recipientKind: 'supervisory_authority', recipientScope: 'Synthetic QA recipient only',
    content: NOTICE_CONTENT,
  }), { actorClass: GUARDED_CASE_ACTOR_CLASSES[1] })
  assert.equal(notice.state, 'prepared', 'PRIVACY_NOTICE_PREPARATION_REQUIRED')
  return { incidentId: created.incidentId, noticeId: notice.id }
}
