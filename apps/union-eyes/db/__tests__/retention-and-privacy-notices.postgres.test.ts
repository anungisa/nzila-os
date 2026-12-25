/**
 * Privacy notification and legal holds on the combined schema, as the real roles (AFP-10; platform 0128).
 *
 * Proves, against native PostgreSQL with FORCE row-level security:
 *   - a privacy incident whose review requires notification closes only when every notice prepared for it is resolved and each
 *     recipient kind has a delivered notice; a failed notice is kept and needs a delivered successor; an assertion never closes it,
 *     through the service or a raw UPDATE;
 *   - a notice is approved only by an administrator other than its preparer, delivered only after approval and with evidence,
 *     acknowledged once; nothing is rewritten or deleted; an undetermined review admits no notice and never closes;
 *   - a legal hold is placed by the acting administrator, released once and only by another, never edited or deleted;
 *   - a retention run records insert-only receipts with its audit; the adopted retention policy lengthens the period the storage
 *     guards read and never shortens it below the product floor;
 *   - another organization sees and changes none of it.
 *
 * Skipped unless UE_AUTHORITY_COMBINED_URL points at an ADMIN connection to a disposable, fully bootstrapped database.
 */
import { createHash, randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import type pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { insertOrganization } from './page-reads-seed'
import { RETENTION_DECISION_LOCK_PREFIX } from '@/db/auth/retention-decision-fence'

const URL = process.env.UE_AUTHORITY_COMBINED_URL

vi.mock('@/db/db', async () => ({ db: (await import('./native-savepoint-harness')).ambientDb }))
vi.mock('@/db', async () => ({ db: (await import('./native-savepoint-harness')).ambientDb }))
vi.mock('@/lib/db/with-rls-context', async () => (await import('./native-savepoint-harness')).contextModule)
vi.mock('@/lib/audit/atomic-audit', async () => ({ persistAtomicAudit: (await import('./native-savepoint-harness')).recordAudit }))

const { savepointHarness, RUNTIME_ROLE } = await import('./native-savepoint-harness')
const incidents = await import('@/lib/operations/incident-control')
const notices = await import('@/lib/operations/privacy-notices')
const holds = await import('@/lib/retention/legal-holds')
const disposition = await import('@/lib/retention/disposition')
const { instrumentContentProblem } = await import('@/lib/governance/instrument-content')
const { appendInstrumentVersion, approveInstrumentVersion } = await import('@/lib/authority/store/governance-instruments')
const { recordApprovalDecision } = await import('@/lib/authority/store/mutations')
const { drizzleExecutor, kernelDeps } = await import('@/lib/authority/store/route-adapter')
const { persistAtomicAudit } = await import('@/lib/audit/atomic-audit')

describe.skipIf(!URL)('privacy notification and legal holds on the combined schema, as the real roles', () => {
  const tag = `rt${randomUUID().slice(0, 8)}`
  const ORG = randomUUID()
  const FOREIGN = randomUUID()
  const ADMIN = `admin-${tag}`
  const SECOND = `second-${tag}`
  const OUTSIDER = `outsider-${tag}`
  let admin: pg.Client
  const rows = async (query: string, params: unknown[] = []) => (await admin.query(query, params)).rows as Array<Record<string, unknown>>
  type Tx = Parameters<Parameters<typeof savepointHarness.context>[3]>[0]
  const as = <T,>(userId: string, work: (tx: Tx) => Promise<T>, organizationId = ORG) => savepointHarness.context(RUNTIME_ROLE, organizationId, userId, work)
  const actor = (userId: string, organizationId = ORG) => ({ userId, organizationId })
  const content = 'Synthetic notice: a controlled test incident affected synthetic records only.'

  const reviewedIncident = async (decision: 'notification_required' | 'undetermined') => {
    const { incident } = await as(ADMIN, (tx) => incidents.createOperationalIncident(tx as never, actor(ADMIN), { kind: 'privacy', clientRequestId: randomUUID(), summary: 'Controlled synthetic privacy incident', severity: 'high' }))
    let version = 1
    for (const step of [{ action: 'contain' as const, evidence: 'Controlled containment reference' }, { action: 'remediate' as const, evidence: 'Controlled remediation reference' }])
      await as(ADMIN, (tx) => incidents.changeOperationalIncident(tx as never, actor(ADMIN), incident.id, { ...step, expectedVersion: version++ }))
    await as(ADMIN, (tx) => incidents.changeOperationalIncident(tx as never, actor(ADMIN), incident.id, {
      action: 'review_privacy', expectedVersion: version++, decision, applicableLaw: 'Human review reference', evidence: 'No legal period invented here',
    }))
    return { id: incident.id, version }
  }
  // Real kernel-backed adoption, as the two declared tenant actors; no operator-inserted approval rows.
  const adoptNotificationInventory = async (id: string) => {
    const [{ privacy_review: review }] = await rows('SELECT privacy_review FROM ue_operational_incidents WHERE id=$1', [id])
    const key = `privacy-notification.${id}`
    const content = { schema: 'ue.privacy-notification.v1', incidentId: id, review,
      requiredRecipients: ['supervisory_authority', 'affected_individuals'].map(recipientKind => ({ recipientKind, recipientScope: 'Synthetic recipients' })) }
    expect(instrumentContentProblem('policy', key, content)).toBeNull()
    const appended = await as(ADMIN, tx => appendInstrumentVersion(drizzleExecutor(tx as never), kernelDeps, {
      organizationId: ORG, authorUserId: ADMIN, kind: 'policy', key, content, approval: 'kernel',
      sourceInstrument: 'Controlled synthetic notification assessment', namedApproverIds: [SECOND],
    }, entry => persistAtomicAudit(tx as never, entry)))
    expect(appended.approvalRequestId).not.toBeNull()
    await as(SECOND, tx => recordApprovalDecision(drizzleExecutor(tx as never), kernelDeps, {
      organizationId: ORG, approvalRequestId: appended.approvalRequestId!, approverUserId: SECOND, decision: 'approved',
    }))
    await as(ADMIN, tx => approveInstrumentVersion(drizzleExecutor(tx as never), kernelDeps, {
      organizationId: ORG, actorUserId: ADMIN, kind: 'policy', key, versionId: appended.versionId, approval: 'kernel',
    }, entry => persistAtomicAudit(tx as never, entry)))
  }
  const close = (id: string, version: number) => as(ADMIN, (tx) => incidents.changeOperationalIncident(tx as never, actor(ADMIN), id, { action: 'close', expectedVersion: version, evidence: 'Closure attempted with recorded notices' }))
  const prepare = (incidentId: string, recipientKind: (typeof notices.NOTICE_RECIPIENT_KINDS)[number], who = ADMIN) =>
    as(who, (tx) => notices.preparePrivacyNotice(tx as never, actor(who), incidentId, { recipientKind, recipientScope: 'Synthetic recipients', content }))
  const act = (incidentId: string, noticeId: string, who: string, action: Parameters<typeof notices.changePrivacyNotice>[4]) =>
    as(who, (tx) => notices.changePrivacyNotice(tx as never, actor(who), incidentId, noticeId, action))
  /** A raw statement in the actor's own tenant session: the storage guard, not the service, is what decides. */
  const raw = (who: string, statement: ReturnType<typeof sql>) => as(who, (tx) => (tx as unknown as { execute: (s: unknown) => Promise<unknown> }).execute(statement))
  // The driver reports a guard's refusal as its failed statement, with the guard's own message on the cause.
  const refused = async (work: Promise<unknown>, code: string) => {
    const error = await work.then(() => null, (e: unknown) => e as { message?: string; cause?: { message?: string } })
    expect(error, `expected ${code}`).not.toBeNull()
    expect(`${error!.message} ${error!.cause?.message ?? ''}`).toContain(code)
  }

  beforeAll(async () => {
    admin = await savepointHarness.start(URL!)
    await insertOrganization(admin, tag, { id: ORG, name: `Retention ${tag}` })
    await insertOrganization(admin, tag, { id: FOREIGN, name: `Foreign ${tag}` })
    await savepointHarness.declare(ADMIN, ORG, 'admin')
    await savepointHarness.declare(SECOND, ORG, 'admin')
    await savepointHarness.declare(OUTSIDER, FOREIGN, 'admin')
  }, 180_000)

  afterAll(async () => {
    await admin?.end()
    await savepointHarness.stop()
  })

  beforeEach(() => {
    savepointHarness.audits.length = 0
  })

  it('keeps a privacy incident open while its notices rest on typed delivery evidence that no provider has verified', async () => {
    const incident = await reviewedIncident('notification_required')
    await expect(close(incident.id, incident.version)).rejects.toMatchObject({ code: 'privacy_notices_unresolved' })

    await expect(prepare(incident.id, 'supervisory_authority')).rejects.toMatchObject({ code: 'privacy_review_required' })
    await adoptNotificationInventory(incident.id)
    const authority = await prepare(incident.id, 'supervisory_authority')
    expect(authority).toMatchObject({ state: 'prepared', prepared_by: ADMIN, content_digest: expect.stringMatching(/^[0-9a-f]{64}$/) })
    expect(JSON.stringify(authority)).not.toContain(content)
    // The preparer never approves it, and nothing is delivered before approval.
    await expect(act(incident.id, authority.id, ADMIN, { action: 'approve' })).rejects.toMatchObject({ code: 'forbidden' })
    await expect(act(incident.id, authority.id, SECOND, { action: 'deliver', method: 'registered mail', evidence: 'Tracking reference RR-0001' })).rejects.toMatchObject({ code: 'invalid_transition' })
    await refused(raw(ADMIN, sql`UPDATE ue_privacy_incident_notices SET approved_by = ${ADMIN}, approved_at = clock_timestamp() WHERE id = ${authority.id}::uuid`), 'UE_PRIVACY_NOTICE_TRANSITION_REFUSED')
    expect(await act(incident.id, authority.id, SECOND, { action: 'approve' })).toMatchObject({ state: 'approved', approved_by: SECOND })
    // Approved but not delivered: still pending, so the incident cannot close, through the service or a raw update.
    await expect(close(incident.id, incident.version)).rejects.toMatchObject({ code: 'privacy_notices_unresolved' })
    await refused(raw(ADMIN, sql`UPDATE ue_operational_incidents SET status = 'closed', version = version + 1 WHERE id = ${incident.id}::uuid`), 'UE_PRIVACY_INCIDENT_NOTICES_UNRESOLVED')
    expect(await act(incident.id, authority.id, SECOND, { action: 'deliver', method: 'registered mail', evidence: 'Tracking reference RR-0001' }))
      .toMatchObject({ state: 'delivered', delivered_by: SECOND, delivery_method: 'registered mail' })

    // A failed notice to individuals is kept and needs a delivered successor of the same kind.
    const failed = await prepare(incident.id, 'affected_individuals', SECOND)
    expect(await act(incident.id, failed.id, SECOND, { action: 'fail', reason: 'Mailing address list was incomplete' })).toMatchObject({ state: 'failed' })
    await expect(close(incident.id, incident.version)).rejects.toMatchObject({ code: 'privacy_notices_unresolved' })
    const resent = await prepare(incident.id, 'affected_individuals', SECOND)
    await act(incident.id, resent.id, ADMIN, { action: 'approve' })
    await act(incident.id, resent.id, ADMIN, { action: 'deliver', method: 'e-mail', evidence: 'Send log reference SL-42 for 3 recipients' })
    expect(await act(incident.id, resent.id, ADMIN, { action: 'acknowledge', evidence: 'Two recipients replied to confirm receipt' })).toMatchObject({ state: 'acknowledged' })
    await expect(act(incident.id, resent.id, ADMIN, { action: 'acknowledge', evidence: 'A second acknowledgement attempt' })).rejects.toMatchObject({ code: 'invalid_transition' })

    const listed = await as(SECOND, (tx) => notices.listPrivacyNotices(tx as never, actor(SECOND), incident.id))
    // Every notice is resolved in the product, but a typed reference is not proof that a provider delivered anything: closure stays refused,
    // through the service and through a raw update. Closure on verified delivery is proven in privacy-notice-delivery-retention.
    expect(listed).toMatchObject({ internalClosureEligible: true, closureEligible: false, externalDeliveryVerified: false })
    expect(listed.notices.map((n) => n.state)).toEqual(['delivered', 'failed', 'acknowledged'])
    await expect(close(incident.id, incident.version)).rejects.toMatchObject({ code: 'privacy_notices_unresolved' })
    await refused(raw(ADMIN, sql`UPDATE ue_operational_incidents SET status = 'closed', version = version + 1 WHERE id = ${incident.id}::uuid`), 'PRIVACY_VERIFIED_NOTIFICATION_REQUIRED')
    expect(await rows('SELECT status FROM ue_operational_incidents WHERE id=$1', [incident.id])).not.toEqual([{ status: 'closed' }])
    // The evidence is retained: never rewritten and never deleted.
    await refused(raw(ADMIN, sql`UPDATE ue_privacy_incident_notices SET delivery_evidence = 'Rewritten afterwards' WHERE id = ${authority.id}::uuid`), 'UE_PRIVACY_NOTICE')
    // The runtime role holds no DELETE; the guard refuses even the owner.
    await refused(raw(ADMIN, sql`DELETE FROM ue_privacy_incident_notices WHERE id = ${failed.id}::uuid`), 'permission denied')
    await expect(admin.query(`DELETE FROM ue_privacy_incident_notices WHERE id = $1`, [failed.id])).rejects.toThrow(/UE_PRIVACY_NOTICE_RETAINED/)
    expect(savepointHarness.audits.map((a) => a.action)).toEqual(expect.arrayContaining(['privacy.notice.prepared', 'privacy.notice.approve', 'privacy.notice.deliver', 'privacy.notice.fail', 'privacy.notice.acknowledge']))
  })

  it('admits no notice to an undetermined review, which never closes, and shows another organization nothing', async () => {
    const incident = await reviewedIncident('undetermined')
    await expect(prepare(incident.id, 'supervisory_authority')).rejects.toMatchObject({ code: 'invalid_transition' })
    await refused(raw(ADMIN, sql`INSERT INTO ue_privacy_incident_notices (organization_id, incident_id, recipient_kind, recipient_scope, content_digest, prepared_by)
      VALUES (${ORG}::uuid, ${incident.id}::uuid, 'supervisory_authority', 'Synthetic', ${'c'.repeat(64)}, ${ADMIN})`), 'UE_PRIVACY_NOTICE_PREPARATION_REFUSED')
    await expect(close(incident.id, incident.version)).rejects.toMatchObject({ code: 'privacy_review_required' })
    await expect(as(OUTSIDER, (tx) => notices.listPrivacyNotices(tx as never, actor(OUTSIDER, FOREIGN), incident.id), FOREIGN)).rejects.toMatchObject({ code: 'not_found' })
    expect(await rows(`SELECT count(*)::int n FROM ue_privacy_incident_notices WHERE incident_id = $1`, [incident.id])).toEqual([{ n: 0 }])
  })

  it('places a legal hold as the acting administrator and lets only another release it, once; a hold is never edited or deleted', async () => {
    const hold = await as(ADMIN, (tx) => holds.placeLegalHold(tx as never, actor(ADMIN), { dataClasses: ['import_held_source', 'document'], reason: 'Preservation order in a synthetic dispute', legalAuthority: 'Synthetic tribunal order 7' }))
    expect(hold).toMatchObject({ data_classes: ['import_held_source', 'document'], placed_by: ADMIN, released_at: null })
    expect(await as(ADMIN, (tx) => holds.legalHoldActive(tx as never, ORG, 'document', null))).toBe(true)
    expect(await as(ADMIN, (tx) => holds.legalHoldActive(tx as never, ORG, 'inbound_payload', null))).toBe(false)
    await expect(as(ADMIN, (tx) => holds.releaseLegalHold(tx as never, actor(ADMIN), hold.id, { reason: 'The dispute was settled' }))).rejects.toMatchObject({ code: 'same_person' })
    await refused(raw(ADMIN, sql`UPDATE ue_legal_holds SET released_by = ${ADMIN}, released_at = clock_timestamp(), release_reason = 'Self release attempt' WHERE id = ${hold.id}::uuid`), 'UE_LEGAL_HOLD_IMMUTABLE')
    await refused(raw(ADMIN, sql`UPDATE ue_legal_holds SET data_classes = '{document}' WHERE id = ${hold.id}::uuid`), 'UE_LEGAL_HOLD_IMMUTABLE')
    await refused(raw(ADMIN, sql`DELETE FROM ue_legal_holds WHERE id = ${hold.id}::uuid`), 'permission denied')
    await expect(admin.query(`DELETE FROM ue_legal_holds WHERE id = $1`, [hold.id])).rejects.toThrow(/UE_LEGAL_HOLD_RETAINED/)
    await refused(raw(ADMIN, sql`INSERT INTO ue_legal_holds (organization_id, data_classes, reason, legal_authority, placed_by) VALUES (${ORG}::uuid, '{document}', 'Placed in another name', 'Order', ${SECOND})`), 'UE_LEGAL_HOLD_PLACEMENT_REFUSED')
    // Another organization neither sees nor releases it.
    expect(await as(OUTSIDER, (tx) => holds.listLegalHolds(tx as never, FOREIGN), FOREIGN)).toEqual([])
    await expect(as(OUTSIDER, (tx) => holds.releaseLegalHold(tx as never, actor(OUTSIDER, FOREIGN), hold.id, { reason: 'Foreign release attempt' }), FOREIGN)).rejects.toMatchObject({ code: 'not_found' })
    expect(await as(SECOND, (tx) => holds.releaseLegalHold(tx as never, actor(SECOND), hold.id, { reason: 'The dispute was settled' }))).toMatchObject({ released_by: SECOND })
    await expect(as(SECOND, (tx) => holds.releaseLegalHold(tx as never, actor(SECOND), hold.id, { reason: 'Released a second time' }))).rejects.toMatchObject({ code: 'already_released' })
    expect(await as(ADMIN, (tx) => holds.legalHoldActive(tx as never, ORG, 'document', null))).toBe(false)
    expect(savepointHarness.audits.map((a) => a.action)).toEqual(['retention.legal_hold.placed', 'retention.legal_hold.released'])
  })

  it('refuses the deletion of what a hold covers, to every member, until the hold is released', async () => {
    const [kept, free] = [randomUUID(), randomUUID()]
    const deletion = (dataClass: string, resourceId: string | null) => as(SECOND, (tx) => holds.refuseWhileHeld(tx as never, ORG, [{ dataClass, resourceId }]))
    const one = await as(ADMIN, (tx) => holds.placeLegalHold(tx as never, actor(ADMIN), { dataClasses: ['case_file'], resourceIds: [kept], reason: 'Preservation order for one synthetic case', legalAuthority: 'Synthetic order 8' }))
    await expect(deletion('case_file', kept)).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(deletion('case_file', free)).resolves.toBeUndefined()
    const all = await as(ADMIN, (tx) => holds.placeLegalHold(tx as never, actor(ADMIN), { dataClasses: ['communication', 'document'], reason: 'Preservation order for a whole synthetic class', legalAuthority: 'Synthetic order 9' }))
    await expect(deletion('communication', free)).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(deletion('document', null)).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(as(OUTSIDER, (tx) => holds.refuseWhileHeld(tx as never, FOREIGN, [{ dataClass: 'communication', resourceId: free }]), FOREIGN)).resolves.toBeUndefined()
    for (const hold of [one, all]) await as(SECOND, (tx) => holds.releaseLegalHold(tx as never, actor(SECOND), hold.id, { reason: 'The synthetic order was lifted' }))
    await expect(deletion('case_file', kept)).resolves.toBeUndefined()
  })

  it('records an insert-only receipt per class for each run, and the adopted policy lengthens but never shortens the period', async () => {
    const run = await as(ADMIN, (tx) => disposition.runRetention(tx as never, actor(ADMIN)))
    expect(run).toMatchObject({ disposition: 'expire', cryptographicErasure: false })
    expect(run.receipts.map((r) => [r.dataClass, r.policySource, r.retainDays])).toEqual([['import_held_source', 'product_floor', 180], ['inbound_payload', 'product_floor', 180]])
    expect(savepointHarness.audits.map((a) => a.action)).toEqual(['retention.run'])
    await refused(raw(ADMIN, sql`UPDATE ue_retention_dispositions SET disposed = 0 WHERE organization_id = ${ORG}::uuid`), 'permission denied')
    await expect(admin.query(`UPDATE ue_retention_dispositions SET held = held + 1 WHERE organization_id = $1`, [ORG])).rejects.toThrow(/UE_RETENTION_DISPOSITION_IMMUTABLE/)
    await refused(raw(ADMIN, sql`INSERT INTO ue_retention_dispositions (organization_id, data_class, policy_source, retain_days, eligible, disposed, held, run_by)
      VALUES (${ORG}::uuid, 'inbound_payload', 'product_floor', 180, 0, 0, 0, ${SECOND})`), 'UE_RETENTION_DISPOSITION_ACTOR_REQUIRED')

    // A policy shorter than the floor is refused when proposed; an adopted longer one is what the guards read.
    expect(instrumentContentProblem('policy', 'retention', { schema: 'ue.retention.v1', basis: 'Synthetic bylaw', classes: { import_held_source: { retainDays: 30 } } })).toContain('180')
    const policy = { schema: 'ue.retention.v1', basis: 'Synthetic bylaw section 9', classes: { import_held_source: { retainDays: 400 } } }
    expect(instrumentContentProblem('policy', 'retention', policy)).toBeNull()
    await admin.query(`INSERT INTO ue_governance_instrument_versions (organization_id, instrument_kind, instrument_key, version, content, content_sha256, authored_by) VALUES ($1, 'policy', 'retention', 1, $2, $3, $4)`,
      [ORG, JSON.stringify(policy), createHash('sha256').update(JSON.stringify(policy)).digest('hex'), ADMIN])
    await admin.query(`UPDATE ue_governance_instrument_versions SET approved_by = $2, approved_at = now() WHERE organization_id = $1 AND instrument_key = 'retention'`, [ORG, SECOND])
    const { resolveRetention } = await import('@/lib/retention/policy')
    const days = async (organizationId: string, who: string) => Object.fromEntries((await as(who, (tx) => resolveRetention(tx as never, organizationId), organizationId)).map((r) => [r.dataClass, r.retainDays]))
    expect(await days(ORG, ADMIN)).toEqual({ import_held_source: 400, inbound_payload: 180 })
    expect(await days(FOREIGN, OUTSIDER)).toEqual({ import_held_source: 180, inbound_payload: 180 })
    const again = await as(ADMIN, (tx) => disposition.runRetention(tx as never, actor(ADMIN)))
    expect(again.receipts[0]).toMatchObject({ dataClass: 'import_held_source', policySource: 'adopted:v1', retainDays: 400 })
  })
  it('adopts an exact information/copy inventory through independent kernel approval without exporting data', async () => {
    const { DATA_CLASSES } = await import('@/lib/retention/data-classes')
    const { readInformationInventory } = await import('@/lib/retention/information-inventory')
    expect(await as(ADMIN, tx => readInformationInventory(tx as never, actor(ADMIN))))
      .toMatchObject({ state: 'adoption_required', inventory: null, exportAuthorized: false })
    const key = 'information-inventory'
    const content = { schema: 'ue.information-inventory.v1', organizationId: ORG,
      basis: 'Synthetic independently reviewed inventory', controllerReference: 'Synthetic controller record',
      classes: DATA_CLASSES.map(entry => ({ dataClass: entry.id, purposes: ['Synthetic institutional purpose'],
        retentionBasis: 'Synthetic retention obligation', copies: [{ copyId: randomUUID(), systemId: 'synthetic-database',
          locatorReference: `catalogue:${entry.id}`, kind: 'primary', classification: 'restricted', custody: 'institution',
          obligationReference: 'Synthetic obligation', evidenceReference: 'Synthetic evidence', evidenceSha256: 'a'.repeat(64) }] })) }
    expect(instrumentContentProblem('policy', key, content)).toBeNull()
    const appended = await as(ADMIN, tx => appendInstrumentVersion(drizzleExecutor(tx as never), kernelDeps, {
      organizationId: ORG, authorUserId: ADMIN, kind: 'policy', key, content, approval: 'kernel',
      sourceInstrument: 'Synthetic inventory authority', namedApproverIds: [SECOND],
    }, entry => persistAtomicAudit(tx as never, entry)))
    await as(SECOND, tx => recordApprovalDecision(drizzleExecutor(tx as never), kernelDeps, {
      organizationId: ORG, approvalRequestId: appended.approvalRequestId!, approverUserId: SECOND, decision: 'approved',
    }))
    await as(ADMIN, tx => approveInstrumentVersion(drizzleExecutor(tx as never), kernelDeps, {
      organizationId: ORG, actorUserId: ADMIN, kind: 'policy', key, versionId: appended.versionId, approval: 'kernel',
    }, entry => persistAtomicAudit(tx as never, entry)))
    expect(await as(ADMIN, tx => readInformationInventory(tx as never, actor(ADMIN))))
      .toMatchObject({ state: 'adopted', version: { id: appended.versionId }, exportAuthorized: false, externalCopiesVerified: false })
    expect(await as(OUTSIDER, tx => readInformationInventory(tx as never, actor(OUTSIDER, FOREIGN)), FOREIGN))
      .toMatchObject({ state: 'adoption_required', inventory: null })
  })

  it('stores an independently approved finite retention plan with immutable run identities and tenant isolation', async () => {
    const { readRetentionExecutionPlan } = await import('@/lib/retention/retention-execution-plan')
    expect(await as(ADMIN, tx => readRetentionExecutionPlan(tx as never, actor(ADMIN))))
      .toMatchObject({ state: 'adoption_required', plan: null })
    const key = 'retention-execution-plan'
    const runId = randomUUID()
    const content = { schema: 'ue.retention-execution-plan.v1', organizationId: ORG,
      purpose: 'Synthetic governed bounded retention execution',
      notBefore: new Date(Date.now() - 60_000).toISOString(), expiresAt: new Date(Date.now() + 3 * 3_600_000).toISOString(),
      entries: [{ organizationId: ORG, sourceId: randomUUID(), policyVersionId: randomUUID(), runId }] }
    expect(instrumentContentProblem('policy', key, content)).toBeNull()
    const appended = await as(ADMIN, tx => appendInstrumentVersion(drizzleExecutor(tx as never), kernelDeps, {
      organizationId: ORG, authorUserId: ADMIN, kind: 'policy', key, content, approval: 'kernel',
      sourceInstrument: 'Synthetic retention-plan authority', namedApproverIds: [SECOND],
    }, entry => persistAtomicAudit(tx as never, entry)))
    expect(await as(ADMIN, tx => readRetentionExecutionPlan(tx as never, actor(ADMIN))))
      .toMatchObject({ state: 'adoption_required', plan: null })
    await as(SECOND, tx => recordApprovalDecision(drizzleExecutor(tx as never), kernelDeps, {
      organizationId: ORG, approvalRequestId: appended.approvalRequestId!, approverUserId: SECOND, decision: 'approved',
    }))
    const { Client } = await import('pg')
    const competitor = new Client({ connectionString: URL! })
    await competitor.connect()
    try {
      await as(ADMIN, async tx => {
        await approveInstrumentVersion(drizzleExecutor(tx as never), kernelDeps, {
          organizationId: ORG, actorUserId: ADMIN, kind: 'policy', key, versionId: appended.versionId, approval: 'kernel',
        }, entry => persistAtomicAudit(tx as never, entry))
        // Another actual PostgreSQL connection must wait on the same organization decision fence.
        expect((await competitor.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS admitted',
          [`${RETENTION_DECISION_LOCK_PREFIX}${ORG}`])).rows).toEqual([{ admitted: false }])
        expect((await competitor.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS admitted',
          [`${RETENTION_DECISION_LOCK_PREFIX}${FOREIGN}`])).rows).toEqual([{ admitted: true }])
      })
      expect((await competitor.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS admitted',
        [`${RETENTION_DECISION_LOCK_PREFIX}${ORG}`])).rows).toEqual([{ admitted: true }])
    } finally { await competitor.end() }
    const first = await as(ADMIN, tx => readRetentionExecutionPlan(tx as never, actor(ADMIN)))
    expect(first).toMatchObject({ state: 'adopted', window: 'effective', version: { id: appended.versionId }, plan: { entries: [{ runId }] } })
    expect(await as(ADMIN, tx => readRetentionExecutionPlan(tx as never, actor(ADMIN)))).toEqual(first)
    expect(await as(OUTSIDER, tx => readRetentionExecutionPlan(tx as never, actor(OUTSIDER, FOREIGN)), FOREIGN))
      .toMatchObject({ state: 'adoption_required', plan: null })
    // The scheduled job's own role: it is told which approved run is due, and it can neither read the plan nor run another.
    const asJob = async (statement: string, params: unknown[] = []) => {
      await admin.query('BEGIN')
      try {
        await admin.query("SELECT set_config('app.current_org_id','',true), set_config('app.current_user_id','',true)")
        await admin.query('SET LOCAL ROLE union_eyes_system')
        return (await admin.query(statement, params)).rows
      } finally { await admin.query('ROLLBACK') }
    }
    const [entry] = content.entries
    expect(await asJob('SELECT source_id::text, policy_version_id::text, run_id::text FROM public.ue_due_scheduled_inbound_expiry() WHERE organization_id=$1', [ORG]))
      .toEqual([{ source_id: entry.sourceId, policy_version_id: entry.policyVersionId, run_id: runId }])
    expect(await asJob("SELECT id FROM public.ue_governance_instrument_versions WHERE instrument_key='retention-execution-plan'")).toEqual([])
    // This plan names a policy version the organization never adopted, so the run declines and records nothing.
    const invoke = 'SELECT public.ue_run_scheduled_inbound_expiry($1,$2,$3,$4) AS receipt'
    expect(await asJob(invoke, [ORG, entry.sourceId, entry.policyVersionId, runId])).toEqual([{ receipt: null }])
    await expect(as(ADMIN, tx => (tx as unknown as { execute: (s: unknown) => Promise<unknown> }).execute(sql`SELECT * FROM public.ue_due_scheduled_inbound_expiry()`)))
      .rejects.toMatchObject({ cause: { code: '42501' } })
  })

})
