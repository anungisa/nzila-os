/**
 * Ordinary writers of one institution do not refuse each other, and closing or freezing the institution still excludes them.
 *
 * The exit guards take an institution-wide advisory lock on every guarded write. Writers share it; closure preparation and freeze begin
 * take it exclusively. Taken exclusively by writers, two people signing in at the same moment refused one another.
 *
 * Skipped unless UE_AUTHORITY_COMBINED_URL points at an ADMIN connection to a disposable, fully bootstrapped database.
 */
import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedMembership, type Db } from './authority-kernel-harness'

const URL = process.env.UE_AUTHORITY_COMBINED_URL

describe.skipIf(!URL)('institution exit locks under concurrent writers', () => {
  const ORG = randomUUID(), A = `writer-a-${ORG}`, B = `writer-b-${ORG}`
  const clients: pg.Client[] = []
  const connect = async () => { const c = new pg.Client({ connectionString: URL }); await c.connect(); await c.query("SET statement_timeout='5s'"); clients.push(c); return c }
  let first: pg.Client, second: pg.Client, closer: pg.Client
  const touch = (c: pg.Client, user: string) => c.query('UPDATE user_management.organization_users SET role=role WHERE organization_id=$1 AND user_id=$2', [ORG, user])
  const exclusive = async (key: string) => (await closer.query<{ got: boolean }>('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS got', [key + ORG])).rows[0].got

  beforeAll(async () => {
    first = await connect(); second = await connect(); closer = await connect()
    await first.query(
      `INSERT INTO organizations (id, name, slug, organization_type, hierarchy_path, hierarchy_level, sectors, clc_affiliated, member_count, active_member_count, settings, features_enabled, status, created_at, updated_at, remittance_day)
       VALUES ($1,'Exit Concurrency Local',$2,'local','{}',0,'{}',false,0,0,'{}','{}','active',now(),now(),1)`, [ORG, `exit-lock-${ORG.slice(0, 8)}`])
    const seed: Db = { exec: (text) => first.query(text), query: (text, params) => first.query(text, params) }
    await seedMembership(seed, A, ORG, 'steward'); await seedMembership(seed, B, ORG, 'steward')
  }, 60_000)
  afterAll(async () => { await Promise.allSettled(clients.map((c) => c.end())) })

  it('admits a second membership writer while the first is still open', async () => {
    await first.query('BEGIN'); await second.query('BEGIN')
    try {
      expect((await touch(first, A)).rowCount).toBe(1)
      expect((await touch(second, B)).rowCount).toBe(1)
      await second.query('COMMIT'); await first.query('COMMIT')
    } finally { await first.query('ROLLBACK'); await second.query('ROLLBACK') }
  })

  it.each(['ue.exit.org-auth:', 'ue.exit.freeze.org:'])('an open writer excludes the exclusive holder of %s', async (key) => {
    await first.query('BEGIN'); await closer.query('BEGIN')
    try {
      await touch(first, A)
      expect(await exclusive(key)).toBe(false)
      await first.query('COMMIT')
      expect(await exclusive(key)).toBe(true)
    } finally { await first.query('ROLLBACK'); await closer.query('ROLLBACK') }
  })

  it('closure preparation excludes a new writer with a retryable refusal, and freeze begin makes it wait', async () => {
    await closer.query('BEGIN')
    try {
      expect(await exclusive('ue.exit.org-auth:')).toBe(true)
      await expect(touch(first, A)).rejects.toMatchObject({ code: '40001', message: expect.stringContaining('EXIT_ORG_AUTH_GATE_BUSY') })
      await closer.query('ROLLBACK'); await closer.query('BEGIN')
      expect(await exclusive('ue.exit.freeze.org:')).toBe(true)
      let done = false
      const waiting = touch(first, A).then((result) => { done = true; return result })
      await new Promise((resolve) => setTimeout(resolve, 300))
      expect(done).toBe(false)
      await closer.query('COMMIT')
      expect((await waiting).rowCount).toBe(1)
    } finally { await closer.query('ROLLBACK') }
  })
})
