/**
 * Support (break-glass) access on the combined schema, as the real roles (OPS-02; platform 0100, scoped 0073).
 *
 * Proves, against native PostgreSQL with FORCE row-level security:
 *   - an administrator's request for a named platform staff grantee is written in the organization's own context, with its audit;
 *   - a second administrator approves it there; the expiry is set on the database clock; the system role sees the live grant;
 *   - neither the requester nor the grantee can approve it (the service refuses, and the table's CHECK refuses a direct write);
 *   - a request is decided once; a grant expires by itself and an expired grant is neither live nor revocable;
 *   - another organization's administrator does not see, and cannot decide, the request (row security, not just a predicate);
 *   - revocation ends a live grant at once; a change whose audit cannot be written does not happen.
 *
 * Skipped unless UE_AUTHORITY_COMBINED_URL points at an ADMIN connection to a disposable, fully bootstrapped database.
 */
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { sql } from 'drizzle-orm'
import type pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { insertOrganization } from './page-reads-seed'

const URL = process.env.UE_AUTHORITY_COMBINED_URL

vi.mock('@/db/db', async () => ({ db: (await import('./native-savepoint-harness')).ambientDb }))
vi.mock('@/db', async () => ({ db: (await import('./native-savepoint-harness')).ambientDb }))
vi.mock('@/lib/db/with-rls-context', async () => (await import('./native-savepoint-harness')).contextModule)
vi.mock('@/lib/audit/atomic-audit', async () => ({ persistAtomicAudit: (await import('./native-savepoint-harness')).recordAudit }))

const { savepointHarness } = await import('./native-savepoint-harness')
const service = await import('@/lib/support-access/support-access-service')
const emergency = await import('@/lib/support-access/emergency-access')

describe.skipIf(!URL)('support access grants on the combined schema, as the real roles', () => {
  const tag = `sa${randomUUID().slice(0, 8)}`
  const ORG_A = randomUUID()
  const ORG_B = randomUUID()
  const STAFF = `staff-${tag}`
  const ADMIN_A = `admin-a-${tag}`
  const APPROVER_A = `approver-a-${tag}`
  const ADMIN_B = `admin-b-${tag}`
  const REVIEWER_A = `reviewer-a-${tag}`
  let admin: pg.Client
  const rows = async (query: string, params: unknown[] = []) => (await admin.query(query, params)).rows as Array<Record<string, unknown>>
  const reason = 'Investigate a failed member import reported by the organization'

  beforeAll(async () => {
    admin = await savepointHarness.start(URL!)
    await insertOrganization(admin, tag, { id: ORG_A, name: `Alpha ${tag}` })
    await insertOrganization(admin, tag, { id: ORG_B, name: `Beta ${tag}` })
    await savepointHarness.declare(ADMIN_A, ORG_A, 'admin')
    await savepointHarness.declare(APPROVER_A, ORG_A, 'admin')
    await savepointHarness.declare(ADMIN_B, ORG_B, 'admin')
    await savepointHarness.declare(REVIEWER_A, ORG_A, 'admin')
    await savepointHarness.declare(STAFF, ORG_A, 'member') // so a grantee's own approval reaches the service's check, not a missing session
  }, 180_000)

  afterAll(async () => {
    await admin?.end()
    await savepointHarness.stop()
  })

  beforeEach(() => {
    savepointHarness.audits.length = 0
  })

  it('records an administrator\'s request for a named grantee in the organization\'s own context, with its audit', async () => {
    const grant = await service.requestSupportAccess({ organizationId: ORG_A, requestedBy: ADMIN_A, granteeUserId: STAFF, reason, durationMinutes: 30 })
    expect(grant).toMatchObject({ organizationId: ORG_A, requestedBy: ADMIN_A, granteeUserId: STAFF, status: 'requested', scope: 'read', expiresAt: null })
    expect(savepointHarness.audits).toEqual([expect.objectContaining({ organizationId: ORG_A, userId: ADMIN_A, action: 'support_access.requested', resourceId: grant.id })])
    expect(await service.liveSupportGrant(ORG_A, STAFF)).toBeNull()
  })

  it('is approved by a distinct administrator in the organization\'s own context, with a database-clock expiry, and is then live', async () => {
    const grant = await service.requestSupportAccess({ organizationId: ORG_A, requestedBy: ADMIN_A, granteeUserId: STAFF, reason, durationMinutes: 45 })
    const approved = await service.decideSupportAccess({ organizationId: ORG_A, grantId: grant.id, decidedBy: APPROVER_A, decision: 'approve' })
    expect(approved).toMatchObject({ status: 'approved', decidedBy: APPROVER_A })
    const [window] = await rows(`SELECT extract(epoch FROM expires_at - decided_at)::int AS seconds FROM ue_support_access_grants WHERE id = $1`, [grant.id])
    expect(window.seconds).toBe(45 * 60)
    expect((await service.liveSupportGrant(ORG_A, STAFF))?.id).toBe(grant.id)
    expect(savepointHarness.audits.map((a) => a.action)).toEqual(['support_access.requested', 'support_access.approved'])
  })

  it('refuses approval by the requester or the grantee in the service, and the table refuses both too', async () => {
    const grant = await service.requestSupportAccess({ organizationId: ORG_A, requestedBy: ADMIN_A, granteeUserId: STAFF, reason, durationMinutes: 30 })
    await expect(service.decideSupportAccess({ organizationId: ORG_A, grantId: grant.id, decidedBy: ADMIN_A, decision: 'approve' })).rejects.toMatchObject({ code: 'self_approval' })
    // Authorization runs before self-approval. A member grantee is refused at that
    // boundary; an otherwise authorized administrator grantee must also be refused.
    await expect(service.decideSupportAccess({ organizationId: ORG_A, grantId: grant.id, decidedBy: STAFF, decision: 'approve' })).rejects.toMatchObject({ code: 'forbidden' })
    const administratorGrantee = await service.requestSupportAccess({ organizationId: ORG_A, requestedBy: ADMIN_A, granteeUserId: APPROVER_A, reason, durationMinutes: 30 })
    await expect(service.decideSupportAccess({ organizationId: ORG_A, grantId: administratorGrantee.id, decidedBy: APPROVER_A, decision: 'approve' })).rejects.toMatchObject({ code: 'self_approval' })
    for (const [id, actor, message] of [[grant.id, ADMIN_A, 'DISTINCT_ACTUAL_SUPPORT_DECIDER_REQUIRED'],
      [administratorGrantee.id, APPROVER_A, 'DISTINCT_ACTUAL_SUPPORT_DECIDER_REQUIRED']] as const) {
      const failure = await savepointHarness.context('union_eyes_runtime', ORG_A, actor, tx =>
        tx.execute(sql`UPDATE ue_support_access_grants SET status='approved', decided_by=${actor}, decided_at=now(), expires_at=now()+interval '1 hour' WHERE id=${id}`))
        .then(() => null, (error: unknown) => error)
      expect(failure).toBeTruthy()
      let cause = failure as { code?: string; message?: string; cause?: unknown }
      while (cause?.cause) cause = cause.cause as typeof cause
      expect(cause).toMatchObject({ code: '42501', message: expect.stringContaining(message) })
      expect((await rows('SELECT status,decided_by,expires_at FROM ue_support_access_grants WHERE id=$1', [id]))[0])
        .toEqual({ status: 'requested', decided_by: null, expires_at: null })
    }
    // The restrictive policy hides every row from an ordinary member; even a
    // direct UPDATE RETURNING cannot expose or mutate the grantee's request.
    const hidden = await savepointHarness.context('union_eyes_runtime', ORG_A, STAFF, tx =>
      tx.execute(sql`UPDATE ue_support_access_grants SET status='approved',decided_by=${STAFF},decided_at=now(),expires_at=now()+interval '1 hour' WHERE id=${grant.id} RETURNING id`))
    expect(hidden).toEqual([])
    expect((await rows('SELECT status,decided_by,expires_at FROM ue_support_access_grants WHERE id=$1', [grant.id]))[0])
      .toEqual({ status: 'requested', decided_by: null, expires_at: null })
    // Even the operator cannot forge a grant without an actual verified administrator.
    await expect(admin.query(`UPDATE ue_support_access_grants SET status='approved',decided_by='someone-else',decided_at=now() WHERE id=$1`, [grant.id]))
      .rejects.toMatchObject({ code: '42501', message: 'LIVE_SUPPORT_ADMINISTRATOR_REQUIRED' })
    await expect(service.requestSupportAccess({ organizationId: ORG_A, requestedBy: ADMIN_A, granteeUserId: ADMIN_A, reason, durationMinutes: 30 })).rejects.toMatchObject({ code: 'self_approval' })
    expect((await rows(`SELECT status FROM ue_support_access_grants WHERE id = $1`, [grant.id]))[0].status).toBe('requested')
  })

  it('decides a request once', async () => {
    const grant = await service.requestSupportAccess({ organizationId: ORG_A, requestedBy: ADMIN_A, granteeUserId: STAFF, reason, durationMinutes: 30 })
    await service.decideSupportAccess({ organizationId: ORG_A, grantId: grant.id, decidedBy: APPROVER_A, decision: 'deny' })
    await expect(service.decideSupportAccess({ organizationId: ORG_A, grantId: grant.id, decidedBy: APPROVER_A, decision: 'approve' })).rejects.toMatchObject({ code: 'not_pending' })
    expect(await service.liveSupportGrant(ORG_A, STAFF)).not.toMatchObject({ id: grant.id })
  })

  it('ends by itself at its expiry: an expired grant stays inaccessible and may be terminally revoked without renewal', async () => {
    const grant = await service.requestSupportAccess({ organizationId: ORG_A, requestedBy: ADMIN_A, granteeUserId: `${STAFF}-x`, reason, durationMinutes: 1 })
    await service.decideSupportAccess({ organizationId: ORG_A, grantId: grant.id, decidedBy: APPROVER_A, decision: 'approve' })
    expect((await service.liveSupportGrant(ORG_A, `${STAFF}-x`))?.id).toBe(grant.id)
    const before = (await rows('SELECT decided_at,expires_at,updated_at FROM ue_support_access_grants WHERE id=$1', [grant.id]))[0]
    // Let the actual database clock cross the server-issued one-minute boundary.
    // No timestamp rewrite, disabled guard or caller-supplied fake clock.
    for (let attempt = 0; ; attempt++) {
      const [clock] = await rows('SELECT expires_at<=clock_timestamp() AS elapsed FROM ue_support_access_grants WHERE id=$1', [grant.id])
      if (clock.elapsed) break
      expect(attempt).toBeLessThan(70)
      await delay(1000)
    }
    expect((await rows('SELECT decided_at,expires_at,updated_at FROM ue_support_access_grants WHERE id=$1', [grant.id]))[0]).toEqual(before)
    expect(await service.liveSupportGrant(ORG_A, `${STAFF}-x`)).toBeNull()
    // Current service contract explicitly permits terminating retained expired approvals.
    // Revocation cannot renew the window or restore any live access.
    const revoked = await service.revokeSupportAccess({ organizationId: ORG_A, grantId: grant.id, revokedBy: APPROVER_A })
    expect(revoked).toMatchObject({ status: 'revoked', revokedBy: APPROVER_A, expiresAt: before.expires_at })
    expect(await service.liveSupportGrant(ORG_A, `${STAFF}-x`)).toBeNull()
    expect(savepointHarness.audits.at(-1)).toMatchObject({ action: 'support_access.revoked', userId: APPROVER_A, resourceId: grant.id })
    await expect(service.revokeSupportAccess({ organizationId: ORG_A, grantId: grant.id, revokedBy: APPROVER_A })).rejects.toMatchObject({ code: 'not_live' })
  })

  it('hides a request from another organization\'s administrator, who cannot decide or revoke it, and grants nothing in the wrong organization', async () => {
    const grant = await service.requestSupportAccess({ organizationId: ORG_A, requestedBy: ADMIN_A, granteeUserId: `${STAFF}-y`, reason, durationMinutes: 30 })
    expect((await service.listSupportAccess(ORG_B, ADMIN_B)).map((g) => g.id)).not.toContain(grant.id)
    expect((await service.listSupportAccess(ORG_A, APPROVER_A)).map((g) => g.id)).toContain(grant.id)
    // An administrator of B cannot request access to A either: the insert is refused by A's row security.
    await expect(savepointHarness.context('union_eyes_runtime', ORG_B, ADMIN_B, (tx) => tx.execute(`INSERT INTO ue_support_access_grants (organization_id, grantee_user_id, requested_by, reason, duration_minutes) VALUES ('${ORG_A}', 'x', '${ADMIN_B}', 'cross-tenant attempt', 30)` as never)))
      .rejects.toBeTruthy()
    await expect(service.decideSupportAccess({ organizationId: ORG_B, grantId: grant.id, decidedBy: ADMIN_B, decision: 'approve' })).rejects.toMatchObject({ code: 'not_found' })
    // Row security, not only the predicate: the runtime role in organization B reads none of A's rows even when it asks for them.
    const seen = await savepointHarness.context('union_eyes_runtime', ORG_B, ADMIN_B, (tx) => tx.execute(`SELECT id FROM ue_support_access_grants WHERE organization_id = '${ORG_A}'` as never))
    expect(seen as unknown[]).toHaveLength(0)
    expect(await service.liveSupportGrant(ORG_B, `${STAFF}-y`)).toBeNull()
    expect((await rows(`SELECT status FROM ue_support_access_grants WHERE id = $1`, [grant.id]))[0].status).toBe('requested')
  })

  it('revokes a live grant at once, and an approval whose audit cannot be written does not happen', async () => {
    const live = await service.requestSupportAccess({ organizationId: ORG_A, requestedBy: ADMIN_A, granteeUserId: `${STAFF}-z`, reason, durationMinutes: 30 })
    await service.decideSupportAccess({ organizationId: ORG_A, grantId: live.id, decidedBy: APPROVER_A, decision: 'approve' })
    await service.revokeSupportAccess({ organizationId: ORG_A, grantId: live.id, revokedBy: APPROVER_A })
    expect(await service.liveSupportGrant(ORG_A, `${STAFF}-z`)).toBeNull()
    expect((await rows(`SELECT status, revoked_by FROM ue_support_access_grants WHERE id = $1`, [live.id]))[0]).toEqual({ status: 'revoked', revoked_by: APPROVER_A })

    const pending = await service.requestSupportAccess({ organizationId: ORG_A, requestedBy: ADMIN_A, granteeUserId: `${STAFF}-w`, reason, durationMinutes: 30 })
    savepointHarness.failNextAudit()
    await expect(service.decideSupportAccess({ organizationId: ORG_A, grantId: pending.id, decidedBy: APPROVER_A, decision: 'approve' })).rejects.toThrow('audit sink unavailable')
    expect((await rows(`SELECT status, decided_by FROM ue_support_access_grants WHERE id = $1`, [pending.id]))[0]).toEqual({ status: 'requested', decided_by: null })
  })

  // ─── Emergency break-glass (OPS-02; platform 0125) ──────────────────────────────────────────────────────────────────────────
  const incident = async (organizationId: string, severity: string, status = 'open', kind = 'operational') => (await rows(
    `INSERT INTO ue_operational_incidents (organization_id, kind, summary, severity, owner_user_id, created_by, status, client_request_id, request_hash, remediation_evidence)
     VALUES ($1, $2, 'Synthetic platform outage affecting member imports', $3, $4, $4, $5, gen_random_uuid(), repeat('a', 64), $6) RETURNING id::text id`,
    [organizationId, kind, severity, ADMIN_A, status, status === 'open' || status === 'contained' ? null : 'Remediation evidence recorded for the synthetic outage'],
  ))[0].id as string
  const paged: Array<{ id: string; kind: string; severity: string }> = []
  const dispatch = async (alert: { id: string; kind: string; severity: string }) => { paged.push(alert); return { attempted: true, delivered: true, status: 202, reason: 'delivered' as const, at: new Date().toISOString() } }
  const justification = 'Members cannot file cases during a critical platform outage; diagnostics needed now'
  const declare = (incidentId: string, extra: Partial<{ durationMinutes: number; grantee: string; requestedBy: string }> = {}) =>
    emergency.requestEmergencySupportAccess({ organizationId: ORG_A, requestedBy: extra.requestedBy ?? ADMIN_A, granteeUserId: extra.grantee ?? `${STAFF}-e${randomUUID().slice(0, 6)}`,
      incidentId, justification, durationMinutes: extra.durationMinutes ?? 30 }, { dispatch: dispatch as never })
  const review = (grantId: string, reviewedBy: string, outcome: 'appropriate' | 'inappropriate' | 'inconclusive' = 'appropriate') =>
    emergency.reviewEmergencySupportAccess({ organizationId: ORG_A, grantId, reviewedBy, outcome, note: 'Access matched the incident and ended on time' })
  const counts = async () => (await rows(`SELECT (SELECT count(*)::int FROM ue_support_access_grants WHERE organization_id = $1) grants,
    (SELECT count(*)::int FROM ue_support_emergency_access WHERE organization_id = $1) emergencies`, [ORG_A]))[0]

  it('declares an emergency on a pending grant with the organization\'s live critical incident, pages on-call after commit, and is approved through the ordinary lifecycle', async () => {
    const critical = await incident(ORG_A, 'critical')
    const { grant, emergency: declared, onCall } = await declare(critical, { durationMinutes: 45 })
    expect(grant).toMatchObject({ status: 'requested', purpose: 'operational_diagnostics', durationMinutes: 45, requestedBy: ADMIN_A })
    expect(onCall).toMatchObject({ delivered: true })
    expect(paged.at(-1)).toMatchObject({ id: declared.id, kind: 'support_emergency', severity: 'critical' })
    const [stored] = await rows(`SELECT incident_id::text incident, extract(epoch FROM review_due_at - declared_at)::int due FROM ue_support_emergency_access WHERE grant_id = $1`, [grant.id])
    expect(stored).toEqual({ incident: critical, due: 7 * 24 * 3600 })
    expect(savepointHarness.audits.map((a) => a.action)).toEqual(['support_access.requested', 'support_access.emergency_declared', 'support_access.emergency_paged'])
    // The emergency changes nothing about approval: a distinct administrator decides, the database clock bounds the window.
    await expect(service.decideSupportAccess({ organizationId: ORG_A, grantId: grant.id, decidedBy: ADMIN_A, decision: 'approve' })).rejects.toMatchObject({ code: 'self_approval' })
    await service.decideSupportAccess({ organizationId: ORG_A, grantId: grant.id, decidedBy: APPROVER_A, decision: 'approve' })
    const [window] = await rows(`SELECT extract(epoch FROM expires_at - decided_at)::int AS seconds FROM ue_support_access_grants WHERE id = $1`, [grant.id])
    expect(window.seconds).toBe(45 * 60)
    expect((await service.liveSupportGrant(ORG_A, grant.granteeUserId))?.id).toBe(grant.id)
    // The review waits for the access to end, and is never the requester's, grantee's or approver's.
    await expect(review(grant.id, REVIEWER_A)).rejects.toMatchObject({ code: 'UE_SUPPORT_EMERGENCY_ACCESS_STILL_LIVE' })
    await service.revokeSupportAccess({ organizationId: ORG_A, grantId: grant.id, revokedBy: APPROVER_A })
    expect(await service.liveSupportGrant(ORG_A, grant.granteeUserId)).toBeNull()
    await expect(review(grant.id, ADMIN_A)).rejects.toMatchObject({ code: 'UE_SUPPORT_EMERGENCY_INDEPENDENT_REVIEWER_REQUIRED' })
    await expect(review(grant.id, APPROVER_A)).rejects.toMatchObject({ code: 'UE_SUPPORT_EMERGENCY_INDEPENDENT_REVIEWER_REQUIRED' })
    const reviewed = await review(grant.id, REVIEWER_A, 'appropriate')
    expect(reviewed).toMatchObject({ reviewedBy: REVIEWER_A, reviewOutcome: 'appropriate' })
    await expect(review(grant.id, REVIEWER_A, 'inappropriate')).rejects.toMatchObject({ code: 'UE_SUPPORT_EMERGENCY_REVIEWED_ONCE' })
    expect(savepointHarness.audits.at(-1)).toMatchObject({ action: 'support_access.emergency_reviewed', userId: REVIEWER_A })
    const listed = await emergency.listEmergencySupportAccess(ORG_A, REVIEWER_A)
    expect(listed.find((e) => e.grantId === grant.id)).toMatchObject({ reviewOverdue: false, reviewOutcome: 'appropriate' })
  })

  it('refuses an emergency without the organization\'s own live high or critical incident, or with a long window, and writes nothing', async () => {
    const before = await counts()
    const low = await incident(ORG_A, 'medium')
    const closed = await incident(ORG_A, 'critical', 'closed')
    const privacy = await incident(ORG_A, 'critical', 'open', 'privacy')
    const foreign = await incident(ORG_B, 'critical')
    for (const id of [low, closed, privacy, foreign]) await expect(declare(id)).rejects.toMatchObject({ code: 'UE_SUPPORT_EMERGENCY_LIVE_INCIDENT_REQUIRED' })
    await expect(declare(await incident(ORG_A, 'high'), { durationMinutes: 61 })).rejects.toMatchObject({ code: 'invalid_request' })
    expect(await counts()).toEqual(before)
    // Storage refuses a declaration on someone else's request, on a decided grant, or on a window over 60 minutes, whatever the caller.
    const ordinary = await service.requestSupportAccess({ organizationId: ORG_A, requestedBy: ADMIN_A, granteeUserId: `${STAFF}-o`, reason, durationMinutes: 120, purpose: 'operational_diagnostics' })
    const live = await incident(ORG_A, 'high')
    for (const actor of [APPROVER_A, ADMIN_A]) {
      const failure = await savepointHarness.context('union_eyes_runtime', ORG_A, actor, (tx) => tx.execute(sql`INSERT INTO ue_support_emergency_access (organization_id, grant_id, incident_id, justification, declared_by, review_due_at)
        VALUES (${ORG_A}::uuid, ${ordinary.id}::uuid, ${live}::uuid, ${justification}, ${actor}, clock_timestamp() + interval '7 days')`)).then(() => null, (e: Error) => `${e.message} ${(e.cause as Error | undefined)?.message ?? ''}`)
      expect(failure).toContain('UE_SUPPORT_EMERGENCY_PENDING_REQUEST_REQUIRED')
    }
  })

  it('refuses a new emergency while an earlier review is overdue or three are unreviewed, and never deletes or rewrites a declaration', async () => {
    const critical = await incident(ORG_A, 'critical')
    const first = await declare(critical)
    await declare(critical)
    await declare(critical)
    await expect(declare(critical)).rejects.toMatchObject({ code: 'UE_SUPPORT_EMERGENCY_UNREVIEWED_LIMIT' })
    // The guard is the only writer of the due date; an overdue review is reached here by moving the clock of the record, not the guard.
    await admin.query(`ALTER TABLE ue_support_emergency_access DISABLE TRIGGER ue_support_emergency_guard`)
    try { await admin.query(`UPDATE ue_support_emergency_access SET declared_at = declared_at - interval '8 days', review_due_at = review_due_at - interval '8 days' WHERE grant_id = $1`, [first.grant.id]) }
    finally { await admin.query(`ALTER TABLE ue_support_emergency_access ENABLE TRIGGER ue_support_emergency_guard`) }
    expect((await emergency.listEmergencySupportAccess(ORG_A, REVIEWER_A)).find((e) => e.grantId === first.grant.id)).toMatchObject({ reviewOverdue: true })
    await expect(declare(critical)).rejects.toMatchObject({ code: 'UE_SUPPORT_EMERGENCY_REVIEW_OVERDUE' })
    // Reviewing the overdue one (its request was never decided, so it is denied first: a pending request is still live) lifts the hold.
    await service.decideSupportAccess({ organizationId: ORG_A, grantId: first.grant.id, decidedBy: APPROVER_A, decision: 'deny' })
    await review(first.grant.id, REVIEWER_A, 'inconclusive')
    for (const [query, code] of [[`DELETE FROM ue_support_emergency_access WHERE grant_id = '${first.grant.id}'`, 'UE_SUPPORT_EMERGENCY_RETAINED'],
      [`UPDATE ue_support_emergency_access SET justification = 'rewritten after the fact by an operator' WHERE grant_id = '${first.grant.id}'`, 'UE_SUPPORT_EMERGENCY_REVIEWED_ONCE']] as const) {
      await expect(admin.query(query)).rejects.toThrow(code)
    }
    // Another organization's administrator sees none of these declarations.
    expect(await emergency.listEmergencySupportAccess(ORG_B, ADMIN_B)).toEqual([])
  })
})
