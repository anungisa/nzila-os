/**
 * Governed communication classes on the combined schema, as the real roles (C17).
 *
 * Proves, against native PostgreSQL with FORCE row-level security, through the production sender and queue worker with
 * every database step as the system role:
 *   - a mandatory deadline alert ignores the member's category opt-out and a declined channel moves it to the permitted
 *     in-app inbox; a retry with the same key delivers nothing twice;
 *   - when no permitted channel reaches the member, the responsible actor is escalated to (inbox notice, ledger, audit),
 *     once; with nobody accountable in the member's own organization it is recorded as failed and held, never dropped,
 *     and no other organization's administrator is told;
 *   - the organization's adopted policy/communications instrument, read by the system role, decides the class's channels
 *     and escalation roles;
 *   - a quiet-hours deferral waits in the queue and is delivered by the worker once due; due digest items become one
 *     delivery listing them, settled once.
 *
 * Skipped unless UE_AUTHORITY_COMBINED_URL points at an ADMIN connection to a disposable, fully bootstrapped database.
 */
import { createHash, randomUUID } from 'node:crypto'
import type pg from 'pg'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { insertMember, insertOrganization } from './page-reads-seed'

const URL = process.env.UE_AUTHORITY_COMBINED_URL

vi.mock('@/db/db', async () => ({ db: (await import('./native-savepoint-harness')).ambientDb }))
vi.mock('@/db', async () => ({ db: (await import('./native-savepoint-harness')).ambientDb }))
vi.mock('@/lib/db/with-rls-context', async () => (await import('./native-savepoint-harness')).contextModule)
vi.mock('@/lib/audit/atomic-audit', async () => ({ persistAtomicAudit: (await import('./native-savepoint-harness')).recordAudit }))

const { savepointHarness, SYSTEM_ROLE } = await import('./native-savepoint-harness')
const notifications = await import('@/lib/services/notification-service')
const { PROCEDURAL_FLOOR } = await import('@/lib/notifications/communication-policy')

describe.skipIf(!URL)('governed communications on the combined schema, as the real roles', () => {
  const tag = `cm${randomUUID().slice(0, 8)}`
  const ORG_A = randomUUID()
  const ORG_B = randomUUID()
  const ORG_C = randomUUID()
  const MEMBER = `member-${tag}`
  const STEWARD = `steward-${tag}`
  const LONE = `lone-${tag}`
  const ADMIN_B = `admin-b-${tag}`
  const POLICY_MEMBER = `policy-member-${tag}`
  const POLICY_STEWARD = `policy-steward-${tag}`
  const AUTHOR = `author-${tag}`
  const APPROVER = `approver-${tag}`
  let admin: pg.Client
  const rows = async (query: string, params: unknown[] = []) => (await admin.query(query, params)).rows as Array<Record<string, unknown>>
  const service = () => notifications.getNotificationService()
  const send = (payload: Parameters<ReturnType<typeof service>['send']>[0]) => service().send(payload, { systemSteps: true })
  const events = async (id: string) => (await rows(`SELECT event FROM notification_delivery_log WHERE notification_id = $1 ORDER BY event_timestamp, event`, [id])).map((r) => r.event)
  const inbox = (userId: string, organizationId: string) =>
    rows(`SELECT title, message, data FROM in_app_notifications WHERE user_id = $1 AND organization_id = $2 ORDER BY created_at`, [userId, organizationId])

  const preferences = async (userId: string, organizationId: string, over: Record<string, unknown>) => {
    const values = { email_enabled: true, sms_enabled: false, push_enabled: false, in_app_enabled: true, deadline_alerts: true, quiet_hours_start: null, quiet_hours_end: null, digest_frequency: 'immediate', ...over }
    await admin.query(
      `INSERT INTO user_notification_preferences (user_id, organization_id, email, email_enabled, sms_enabled, push_enabled, in_app_enabled, deadline_alerts, quiet_hours_start, quiet_hours_end, digest_frequency)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (user_id) DO UPDATE SET organization_id = EXCLUDED.organization_id, email_enabled = EXCLUDED.email_enabled, sms_enabled = EXCLUDED.sms_enabled,
         push_enabled = EXCLUDED.push_enabled, in_app_enabled = EXCLUDED.in_app_enabled, deadline_alerts = EXCLUDED.deadline_alerts,
         quiet_hours_start = EXCLUDED.quiet_hours_start, quiet_hours_end = EXCLUDED.quiet_hours_end, digest_frequency = EXCLUDED.digest_frequency`,
      [userId, organizationId, `${userId}@example.test`, values.email_enabled, values.sms_enabled, values.push_enabled, values.in_app_enabled, values.deadline_alerts,
        values.quiet_hours_start, values.quiet_hours_end, values.digest_frequency],
    )
  }

  beforeAll(async () => {
    admin = await savepointHarness.start(URL!)
    await insertOrganization(admin, tag, { id: ORG_A, name: `Alpha ${tag}` })
    await insertOrganization(admin, tag, { id: ORG_B, name: `Beta ${tag}` })
    await insertOrganization(admin, tag, { id: ORG_C, name: `Gamma ${tag}` })
    // Each actor is a canonical user and a member on the organization's roster, which the sender and escalation read.
    const actor = async (userId: string, organizationId: string, role: string) => {
      await savepointHarness.declare(userId, organizationId, role)
      await insertMember(admin, organizationId, { userId, role })
    }
    await actor(MEMBER, ORG_A, 'member')
    await actor(STEWARD, ORG_A, 'steward')
    await actor(LONE, ORG_B, 'member')
    await actor(ADMIN_B, ORG_C, 'admin')
    await actor(POLICY_MEMBER, ORG_C, 'member')
    await actor(POLICY_STEWARD, ORG_C, 'steward')
    await actor(AUTHOR, ORG_C, 'admin')
    await actor(APPROVER, ORG_C, 'admin')
  }, 180_000)

  afterAll(async () => {
    await admin?.end()
    await savepointHarness.stop()
  })

  beforeEach(() => {
    savepointHarness.audits.length = 0
  })

  it('moves a mandatory deadline alert the member opted out of, on a declined channel, to the permitted inbox, once', async () => {
    await preferences(MEMBER, ORG_A, { email_enabled: false, deadline_alerts: false })
    const key = randomUUID()
    const payload = { organizationId: ORG_A, recipientId: MEMBER, type: 'email' as const, category: 'deadline_alert' as const, title: 'Step 2 reply due', body: 'Your grievance step 2 reply is due Friday.', idempotencyKey: key }
    const first = await send(payload)
    expect(first.status).toBe('delivered')
    expect(await events(key)).toEqual(['rerouted'])
    const delivered = await inbox(MEMBER, ORG_A)
    expect(delivered).toEqual([expect.objectContaining({ title: 'Step 2 reply due', data: expect.objectContaining({ communicationClass: 'material_procedural' }) })])
    const [rerouted] = await rows(`SELECT details FROM notification_delivery_log WHERE notification_id = $1 AND event = 'rerouted'`, [key])
    expect(rerouted.details).toMatchObject({ reroutedTo: 'in_app', policySource: 'procedural_floor', communicationClass: 'material_procedural' })

    const again = await send(payload)
    expect(again.status).toBe('sent')
    expect(await inbox(MEMBER, ORG_A)).toHaveLength(1)
  })

  it('escalates to the responsible actor, with audit, when no permitted channel reaches the member, and only once', async () => {
    await preferences(MEMBER, ORG_A, { email_enabled: false, in_app_enabled: false })
    const key = randomUUID()
    const payload = { organizationId: ORG_A, recipientId: MEMBER, responsibleActorId: STEWARD, type: 'email' as const, communicationClass: 'formal_notice' as const, body: 'Confidential hearing notice', idempotencyKey: key }
    const result = await send(payload)
    expect(result).toMatchObject({ status: 'failed', failureReason: expect.stringContaining('escalated to 1 responsible actor') })
    const notices = await inbox(STEWARD, ORG_A)
    expect(notices).toEqual([expect.objectContaining({ title: 'Required notice not delivered / Avis obligatoire non remis', data: expect.objectContaining({ memberId: MEMBER, dedupeKey: `escalation:${key}` }) })])
    expect(String(notices[0].message)).not.toContain('Confidential hearing notice')
    expect(await events(key)).toEqual(['escalated'])
    expect(savepointHarness.audits).toEqual([expect.objectContaining({ organizationId: ORG_A, action: 'notification.escalated', resourceId: key })])

    await send(payload)
    expect(await inbox(STEWARD, ORG_A)).toHaveLength(1)
    expect(await events(key)).toEqual(['escalated'])
  })

  it('with nobody accountable in the member\'s organization, records the failure and holds it, and tells no other organization', async () => {
    await preferences(LONE, ORG_B, { email_enabled: false, in_app_enabled: false })
    const key = randomUUID()
    const result = await send({ organizationId: ORG_B, recipientId: LONE, type: 'email', category: 'security_alert', body: 'New sign-in', idempotencyKey: key })
    expect(result).toMatchObject({ status: 'failed', failureReason: expect.stringContaining('held for review') })
    expect(await events(key)).toEqual(['failed'])
    expect(await rows(`SELECT status FROM notification_queue WHERE id = $1`, [key])).toEqual([{ status: 'failed' }])
    expect(await inbox(ADMIN_B, ORG_C)).toEqual([])
  })

  it('follows the organization\'s adopted communications policy, which the system role reads', async () => {
    const policy = structuredClone(PROCEDURAL_FLOOR)
    policy.classes.material_procedural = { mandatory: true, channels: ['email'], quietHours: 'override', escalationRoles: ['steward'] }
    await admin.query(
      `INSERT INTO ue_governance_instrument_versions (organization_id, instrument_kind, instrument_key, version, content, content_sha256, authored_by)
       VALUES ($1, 'policy', 'communications', 1, $2::jsonb, $4, $3)`,
      [ORG_C, JSON.stringify(policy), AUTHOR, createHash('sha256').update(JSON.stringify(policy)).digest('hex')],
    )
    await admin.query(`UPDATE ue_governance_instrument_versions SET approved_by = $2, approved_at = now() WHERE organization_id = $1 AND instrument_key = 'communications'`, [ORG_C, APPROVER])
    await preferences(POLICY_MEMBER, ORG_C, { email_enabled: false })
    const key = randomUUID()
    // The floor would move this to the in-app inbox; the adopted policy permits email alone, so its steward is told.
    await send({ organizationId: ORG_C, recipientId: POLICY_MEMBER, type: 'email', category: 'deadline_alert', body: 'Reply due', idempotencyKey: key })
    const [escalated] = await rows(`SELECT details FROM notification_delivery_log WHERE notification_id = $1 AND event = 'escalated'`, [key])
    expect(escalated.details).toMatchObject({ policySource: 'adopted:v1', escalatedTo: [POLICY_STEWARD] })
    expect(await inbox(POLICY_MEMBER, ORG_C)).toEqual([])
    expect(await inbox(ADMIN_B, ORG_C)).toEqual([])
    expect(await inbox(POLICY_STEWARD, ORG_C)).toHaveLength(1)
  })

  it('a quiet-hours deferral waits in the queue and the worker delivers it once due', async () => {
    const { loadOrganizationTimeZone } = await import('@/lib/deadline-engine/organization-time-zone')
    const { timeZone } = await savepointHarness.context(SYSTEM_ROLE, null, null, () => loadOrganizationTimeZone(ORG_A))
    const local = (offsetMinutes: number) => new Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).format(new Date(Date.now() + offsetMinutes * 60000))
    await preferences(MEMBER, ORG_A, { in_app_enabled: true, quiet_hours_start: local(-60), quiet_hours_end: local(60) })
    const key = randomUUID()
    const deferred = await send({ organizationId: ORG_A, recipientId: MEMBER, type: 'in_app', category: 'claim_update', title: `Case note ${key}`, body: 'A note was added', idempotencyKey: key })
    expect(deferred.status).toBe('pending')
    const [parked] = await rows(`SELECT status, next_retry_at > now() AS waiting FROM notification_queue WHERE id = $1`, [key])
    expect(parked).toEqual({ status: 'pending', waiting: true })
    expect(await events(key)).toEqual(['deferred'])

    // The worker leaves an item that is not yet due.
    await notifications.processPendingNotifications(500)
    expect((await inbox(MEMBER, ORG_A)).filter((n) => n.title === `Case note ${key}`)).toEqual([])

    // The quiet period ends.
    await preferences(MEMBER, ORG_A, { in_app_enabled: true })
    await admin.query(`UPDATE notification_queue SET next_retry_at = now() - interval '1 minute' WHERE id = $1`, [key])
    await notifications.processPendingNotifications(500)
    expect((await inbox(MEMBER, ORG_A)).filter((n) => n.title === `Case note ${key}`)).toHaveLength(1)
    expect(await events(key)).toEqual(['deferred', 'delivered'])
    expect(await rows(`SELECT status FROM notification_queue WHERE id = $1`, [key])).toEqual([{ status: 'completed' }])
  })

  it('combines due digest items into one delivery that lists them, settled once', async () => {
    await preferences(MEMBER, ORG_A, { in_app_enabled: true, digest_frequency: 'daily' })
    const keys = [randomUUID(), randomUUID()]
    for (const [index, key] of keys.entries()) {
      const result = await send({ organizationId: ORG_A, recipientId: MEMBER, type: 'in_app', communicationClass: 'general_activity', title: `Bulletin ${index} ${tag}`, body: 'Local news', idempotencyKey: key })
      expect(result.status).toBe('pending')
    }
    const before = (await inbox(MEMBER, ORG_A)).length
    await admin.query(`UPDATE notification_queue SET next_retry_at = now() - interval '1 minute' WHERE id = ANY($1::uuid[])`, [keys])
    // The ordinary worker never sends a digest item on its own.
    await notifications.processPendingNotifications(500)
    expect((await inbox(MEMBER, ORG_A)).length).toBe(before)

    const run = await notifications.processDueDigests(500)
    expect(run).toMatchObject({ failed: 0 })
    const digests = (await inbox(MEMBER, ORG_A)).slice(before)
    expect(digests).toHaveLength(1)
    expect(digests[0].message).toEqual(expect.stringContaining(`Bulletin 0 ${tag}`))
    expect(digests[0].message).toEqual(expect.stringContaining(`Bulletin 1 ${tag}`))
    for (const key of keys) expect(await events(key)).toEqual(['deferred', 'digested'])
    expect(await rows(`SELECT DISTINCT status FROM notification_queue WHERE id = ANY($1::uuid[])`, [keys])).toEqual([{ status: 'completed' }])

    await notifications.processDueDigests(500)
    expect((await inbox(MEMBER, ORG_A)).length).toBe(before + 1)
  })
})
