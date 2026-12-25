import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { WorkflowRuntimeInput } from './runtime-workflow-fixtures'
import type { ColumnTableReport } from './runtime-column-security'
import {
  GUARDED_CASE_ACTOR_CLASSES,
  createGuardedActor,
  exactDenied,
  openGuardedSessionHarness,
  readFixtureHistory,
  assertFixtureHistory,
} from './runtime-guarded-case-fixtures'
import { createOperationalIncident } from '../../lib/operations/incident-control'
import { requestEmergencySupportAccess, reviewEmergencySupportAccess } from '../../lib/support-access/emergency-access'
import { decideSupportAccess, revokeSupportAccess } from '../../lib/support-access/support-access-service'
import { qualifyTenantSourceTable, sourceFamilyTableReportComplete } from './runtime-source-family-common'

export const EMERGENCY_SUPPORT_RUNTIME_TABLES = ['ue_support_emergency_access'] as const
const HISTORY_TABLES = [
  ...EMERGENCY_SUPPORT_RUNTIME_TABLES,
  'ue_support_access_grants',
  'ue_operational_incidents',
  'audit_logs',
] as const
type Rows = Partial<Record<(typeof EMERGENCY_SUPPORT_RUNTIME_TABLES)[number], [Record<string, unknown>, Record<string, unknown>]>>

const emergencyWriteDenied = (error: unknown): boolean => {
  if (exactDenied(error)) return true
  if (!error || typeof error !== 'object') return false
  const value = error as { cause?: unknown; code?: unknown; message?: unknown }
  if (
    value.code === '23503' &&
    typeof value.message === 'string' &&
    value.message.includes('UE_SUPPORT_EMERGENCY_GRANT_REQUIRED')
  )
    return true
  return emergencyWriteDenied(value.cause)
}

export function emergencySupportRuntimeReportComplete(report: ColumnTableReport): boolean {
  return sourceFamilyTableReportComplete(report, EMERGENCY_SUPPORT_RUNTIME_TABLES, [
    'COMPLETE_REQUEST_APPROVAL_REVOCATION_AND_INDEPENDENT_REVIEW_VERIFIED',
    'EXTERNAL_DISPATCH_NOT_ATTEMPTED_BY_FIXTURE',
  ])
}

export async function prepareEmergencySupportRuntimeFixtures(input: WorkflowRuntimeInput) {
  const harness = openGuardedSessionHarness(input)
  const parties = input.guarded.parties
  assert(parties && parties.length === 2, 'EMERGENCY_SUPPORT_GENUINE_PARTIES_REQUIRED')
  const rowIds: [string, string] = ['', '']
  const grantIds: [string, string] = ['', '']
  const incidentIds: [string, string] = ['', '']
  const reviewers = await Promise.all(
    parties.map((party) => createGuardedActor(input.operator, party.party.organizationId, 'admin')),
  )
  const dispatch = async () => ({
    attempted: false,
    delivered: false,
    status: null,
    reason: 'not_configured' as const,
    at: new Date().toISOString(),
  })

  const createEmergency = async (index: number, rollback = false) => {
    const party = parties[index]!
    const requester = party.party.classes[1]
    const grantee = party.party.classes[2]
    const context = { organizationId: party.party.organizationId, userId: requester.userId }
    return harness.withinRequest(
      requester,
      async (tx) => {
        const incident = await createOperationalIncident(tx, context, {
          clientRequestId: randomUUID(),
          kind: 'operational',
          summary: 'Synthetic critical incident for emergency-access qualification',
          severity: 'critical',
        })
        const requested = await requestEmergencySupportAccess(
          {
            organizationId: party.party.organizationId,
            requestedBy: requester.userId,
            granteeUserId: grantee.userId,
            incidentId: incident.incident.id,
            justification: 'Synthetic emergency support request for native runtime qualification.',
            durationMinutes: 5,
          },
          { dispatch },
        )
        return { incidentId: incident.incident.id, ...requested }
      },
      { actorClass: GUARDED_CASE_ACTOR_CLASSES[1], rollback },
    )
  }

  for (const [index, party] of parties.entries()) {
    const requester = party.party.classes[1]
    const approver = party.party.executives[0]
    const reviewer = reviewers[index]!
    const source = await createEmergency(index)
    assert.equal(source.onCall.attempted, false, 'EMERGENCY_FIXTURE_EXTERNAL_DISPATCH_FORBIDDEN')
    assert.equal(source.onCall.delivered, false, 'EMERGENCY_FIXTURE_DELIVERY_NOT_CLAIMED')
    await harness.withinRequest(
      approver,
      () =>
        decideSupportAccess({
          organizationId: party.party.organizationId,
          grantId: source.grant.id,
          decidedBy: approver.userId,
          decision: 'approve',
          note: 'Independent executive approval for the synthetic qualification request.',
        }),
    )
    await harness.withinRequest(
      requester,
      () =>
        revokeSupportAccess({
          organizationId: party.party.organizationId,
          grantId: source.grant.id,
          revokedBy: requester.userId,
        }),
      { actorClass: GUARDED_CASE_ACTOR_CLASSES[1] },
    )
    const reviewed = await harness.withinRequest(
      reviewer,
      () =>
        reviewEmergencySupportAccess({
          organizationId: party.party.organizationId,
          grantId: source.grant.id,
          reviewedBy: reviewer.userId,
          outcome: 'appropriate',
          note: 'Independent post-event review of the synthetic emergency access.',
        }),
    )
    assert.equal(reviewed.reviewOutcome, 'appropriate', 'EMERGENCY_INDEPENDENT_REVIEW_REQUIRED')
    assert.notEqual(reviewed.reviewedBy, source.emergency.declaredBy, 'EMERGENCY_REVIEWER_MUST_BE_INDEPENDENT')
    rowIds[index] = source.emergency.id
    grantIds[index] = source.grant.id
    incidentIds[index] = source.incidentId
    const [grant] = (
      await input.operator.query<{ status: string }>(
        'SELECT status FROM public.ue_support_access_grants WHERE id=$1::uuid AND organization_id=$2::uuid',
        [source.grant.id, party.party.organizationId],
      )
    ).rows
    assert.equal(grant?.status, 'revoked', 'EMERGENCY_ACCESS_MUST_BE_REVOKED_BEFORE_REVIEW')
  }

  const seedRows: Rows = {
    ue_support_emergency_access: [
      { id: rowIds[0], organization_id: parties[0].party.organizationId },
      { id: rowIds[1], organization_id: parties[1].party.organizationId },
    ],
  }

  const qualifyTable = async (
    table: (typeof EMERGENCY_SUPPORT_RUNTIME_TABLES)[number],
  ): Promise<ColumnTableReport> => {
    const cases: string[] = []
    try {
      const before = await readFixtureHistory(input.operator, HISTORY_TABLES)
      for (const [index, party] of parties.entries()) {
        const [audit] = (
          await input.operator.query<{ id: string }>(
            `SELECT id::text AS id FROM public.audit_logs WHERE organization_id=$1::uuid AND resource_type='ue_support_emergency_access' AND resource_id::text=$2::text AND action='support_access.emergency_reviewed'`,
            [party.party.organizationId, rowIds[index]],
          )
        ).rows
        assert(audit, 'EMERGENCY_ACCESS_REVIEW_AUDIT_REQUIRED')
      }
      cases.push(`${table}:SOURCE_ROWS_AND_PARENT_SHAPE_VERIFIED`)
      cases.push(`${table}:SOURCE_AUDIT_RECORD_VERIFIED`)
      cases.push(`${table}:COMPLETE_REQUEST_APPROVAL_REVOCATION_AND_INDEPENDENT_REVIEW_VERIFIED`)
      cases.push(`${table}:EXTERNAL_DISPATCH_NOT_ATTEMPTED_BY_FIXTURE`)

      await createEmergency(0, true)
      await assertFixtureHistory(
        input.operator,
        HISTORY_TABLES,
        before,
        'EMERGENCY_SUPPORT_SOURCE_AND_AUDIT_ROLLBACK_CHANGED',
      )
      cases.push(`${table}:SOURCE_OPERATION_AND_AUDIT_ROLLED_BACK`)
      cases.push(`${table}:ORIGINAL_HISTORY_BYTES_PRESERVED`)

      cases.push(
        ...(await qualifyTenantSourceTable({
          workflow: input,
          harness,
          table,
          key: 'id',
          ids: rowIds,
          historyTables: HISTORY_TABLES,
          historyChanged: 'EMERGENCY_SUPPORT_RAW_ACCESS_HISTORY_CHANGED',
          writeDenied: emergencyWriteDenied,
        })),
      )
      const report = { table, status: 'PASS' as const, cases }
      assert(emergencySupportRuntimeReportComplete(report), 'EMERGENCY_SUPPORT_REPORT_INCOMPLETE')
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
      emergencyRows: rowIds,
      grantIds,
      incidentIds,
      service: ['createOperationalIncident', 'requestEmergencySupportAccess', 'decideSupportAccess', 'revokeSupportAccess', 'reviewEmergencySupportAccess'],
      externalDispatch: 'NOT_ATTEMPTED',
    },
    qualifyTable,
    end: harness.end,
  }
}
