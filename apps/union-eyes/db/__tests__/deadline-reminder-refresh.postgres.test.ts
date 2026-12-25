/**
 * Reminder refresh without a caller transaction, on real PostgreSQL as the tenant runtime role.
 *
 * assignment-sync refreshes each deadline with no transaction of its own, so the scheduler opens one. The institution exit guard on
 * deadline_reminders refuses every isolation level but READ COMMITTED; a serializable default would refuse every such refresh.
 *
 * Skipped unless UE_AUTHORITY_COMBINED_URL points at an ADMIN connection to a disposable, fully bootstrapped database.
 */
import { randomUUID } from 'node:crypto'
import pg from 'pg'
import postgres from 'postgres'
import { drizzle } from 'drizzle-orm/postgres-js'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { serializeRawDates } from '@/db/driver-dates'
import { nativeActionUrl, installNativeBusinessContext, withNativeCanonicalActor } from '../../scripts/runtime/native-canonical-fixture'
import { seedMembership, type Db } from './authority-kernel-harness'

const URL = process.env.UE_AUTHORITY_COMBINED_URL
type Tx = { execute: (query: unknown) => Promise<unknown> }
const state = vi.hoisted(() => ({ db: null as unknown, organization: '', actor: '', member: '', email: '', isolation: [] as string[], refuse: null as string | null }))

// The scheduler's own connection: the requested isolation level is passed through to PostgreSQL unchanged and then read back.
vi.mock('@/db', () => ({
  db: {
    transaction: (work: (tx: unknown) => Promise<unknown>, options?: Record<string, unknown>) =>
      withNativeCanonicalActor(state.actor, state.organization, (binding) =>
        (state.db as { transaction: (fn: (tx: Tx) => Promise<unknown>, o?: unknown) => Promise<unknown> }).transaction(async (tx) => {
          await tx.execute(sql.raw('SET LOCAL ROLE union_eyes_runtime'))
          await installNativeBusinessContext((statement) => tx.execute(statement), binding)
          const [row] = (await tx.execute(sql`SELECT current_setting('transaction_isolation') AS level`)) as Array<{ level: string }>
          state.isolation.push(row.level)
          return work(tx)
        }, state.refuse ? { isolationLevel: state.refuse } : options)),
  },
}))

// Contact lookup needs the separate auth connection and has its own tests. The capability issuer in the database still checks this recipient.
vi.mock('@/lib/deadline-engine/recipient-resolver', () => ({
  resolveGrievanceDeadlineRecipients: async () => ({ organizationId: state.organization, skipped: [], recipients: [
    { userId: state.member, role: 'grievor', email: state.email, locale: 'en' }] }),
}))

const scheduler = URL ? await import('@/lib/deadline-engine/reminder-scheduler') : null

describe.skipIf(!URL)('reminder refresh with no caller transaction, as the real runtime role', () => {
  const ORG = randomUUID(), MEMBER = `reminder-member-${ORG}`, STEWARD = `reminder-steward-${ORG}`, claimId = randomUUID()
  let admin: pg.Client, client: ReturnType<typeof postgres>, deadlineId: string
  const pending = async () => (await admin.query(
    `SELECT id::text,recipient_user_id,status FROM deadline_reminders WHERE organization_id=$1 AND source_deadline_id=$2 ORDER BY created_at,id`, [ORG, deadlineId])).rows

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: URL }); await admin.connect()
    client = postgres(nativeActionUrl('union_eyes_runtime', URL), { max: 3, onnotice: () => undefined })
    state.db = drizzle(client); serializeRawDates(client); state.organization = ORG; state.actor = STEWARD
    await admin.query(
      `INSERT INTO organizations (id, name, slug, organization_type, hierarchy_path, hierarchy_level, sectors, clc_affiliated, member_count, active_member_count, settings, features_enabled, status, created_at, updated_at, remittance_day)
       VALUES ($1,'Reminder Fixture Local',$2,'local','{}',0,'{}',false,0,0,'{}','{}','active',now(),now(),1)`, [ORG, `reminder-${ORG.slice(0, 8)}`])
    const seed: Db = { exec: (text) => admin.query(text), query: (text, params) => admin.query(text, params) }
    await seedMembership(seed, MEMBER, ORG, 'member'); await seedMembership(seed, STEWARD, ORG, 'steward')
    state.member = MEMBER
    state.email = (await admin.query('SELECT lower(email) AS email FROM user_management.users WHERE user_id=$1', [MEMBER])).rows[0].email
    await admin.query(`INSERT INTO organization_members (user_id, organization_id, role, name, email) VALUES ($1,$2,'member','Synthetic Member',$3)`, [MEMBER, ORG, state.email])
    await admin.query('INSERT INTO claims (claim_id, organization_id, member_id) VALUES ($1,$2,$3)', [claimId, ORG, MEMBER])
    // The subject here is the reminder write. The deadline is seeded without its calculation evidence; its own guard is proven elsewhere.
    await admin.query('BEGIN'); await admin.query('SET LOCAL session_replication_role=replica')
    deadlineId = (await admin.query(
      `INSERT INTO claim_deadlines (claim_id, organization_id, deadline_name, deadline_type, due_date, event_date, original_deadline, status, priority, is_overdue, confirmation_status, calculation_provenance, confirmed_at, confirmed_by)
       VALUES ($1,$2,'Step 1 reply','filing',now()+interval '20 days',now()-interval '1 day',now()+interval '20 days','pending','medium',false,'HUMAN_CONFIRMED','{}'::jsonb,now(),$3) RETURNING id::text`, [claimId, ORG, STEWARD])).rows[0].id
    await admin.query('COMMIT')
  }, 120_000)
  afterAll(async () => { await client?.end({ timeout: 5 }).catch(() => undefined); await admin?.end().catch(() => undefined) })

  const refresh = () => scheduler!.scheduleGrievanceDeadlineReminders({
    sourceDeadlineId: deadlineId, grievanceId: claimId, sourceTable: 'claim_deadlines', organizationId: ORG,
    dueDate: new Date(Date.now() + 20 * 86_400_000), reminderOffsetsInDays: [3], timezone: 'America/Toronto', actor: { type: 'user', id: STEWARD },
  })

  it('writes in a READ COMMITTED transaction', async () => {
    state.isolation.length = 0
    await expect(refresh()).resolves.toMatchObject({ organizationId: ORG })
    expect(state.isolation).toEqual(['read committed'])
  })

  it('two concurrent refreshes both write, and a recipient the database refuses is cancelled, never left live', async () => {
    const before = (await pending()).length
    const outcomes = await Promise.allSettled([refresh(), refresh()])
    for (const outcome of outcomes) expect(outcome.status, outcome.status === 'rejected' ? String(outcome.reason?.cause ?? outcome.reason) : '').toBe('fulfilled')
    // The member has no relationship to the case that admits a reminder, so the capability issuer refuses each written row.
    const written = await pending()
    expect(written).toHaveLength(before + 2)
    expect(written.every((row) => row.recipient_user_id === MEMBER && row.status === 'cancelled')).toBe(true)
  })

  it('a serializable refresh is refused by the exit guard and changes nothing', async () => {
    const before = await pending()
    state.refuse = 'serializable'
    try {
      const error = await refresh().then(() => null, (e: { message?: string; cause?: { message?: string } }) => e)
      expect(`${error?.message} ${error?.cause?.message ?? ''}`).toContain('EXIT_FREEZE_READ_COMMITTED_REQUIRED')
    } finally { state.refuse = null }
    expect(await pending()).toEqual(before)
  })
})
