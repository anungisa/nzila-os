/**
 * CR-13 native proof: the platform NAR chain is linear per organization under concurrent writers, whichever code path inserts.
 * Runs the real platform migrations (20260501, 20260502, 20261210) in a disposable PostgreSQL container this suite owns.
 *
 * Opt-in with UE_NAR_CHAIN_NATIVE_PROOF=1 (needs Docker). A skipped run is not evidence.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { narChainLockKey } from '../../lib/audit/platform-nar-proof'

const native = process.env.UE_NAR_CHAIN_NATIVE_PROOF === '1' ? describe : describe.skip
const root = path.resolve(__dirname, '../../../..')

native('platform NAR chain linearity on disposable PostgreSQL', () => {
  const image = 'pgvector/pgvector:0.8.1-pg16@sha256:33198da2828a14c30348d2ccb4750833d5ed9a44c88d840a0e523d7417120337'
  const name = `ue-nar-chain-${process.pid}-${Date.now()}`
  let created = false
  let pool: pg.Pool
  let seq = 0

  const record = (org: string, hash: string, previous: string | null) => {
    seq += 1
    return [`rec-${seq}`, `dec-${seq}`, org, 'union.case.escalated', 'escalate', 'actor-1', 'user', 'case', `case-${seq}`,
      'policy', '1', 'in', 'out', JSON.stringify({ seq }), hash, 'sig', previous, 'key-1',
      'azure_blob', `https://example.invalid/nar/${hash}`, true, '2099-01-01T00:00:00Z']
  }
  const insertSql = `INSERT INTO audit_records (id, decision_record_id, organization_id, decision_type, action_type, actor_id, actor_type,
    resource_type, resource_id, policy_id, policy_version, input_hash, outcome_hash, payload, nar_hash, nar_signature, previous_hash,
    key_id, storage_type, storage_uri, immutable, retention_until)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)`
  const insert = (client: pg.Pool | pg.PoolClient, org: string, hash: string, previous: string | null) =>
    client.query(insertSql, record(org, hash, previous))

  /** Each writer holds its transaction open until both have attempted the insert, so the trigger lock is what decides. */
  async function concurrently(writes: Array<[string, string, string | null]>) {
    const clients = await Promise.all(writes.map(() => pool.connect()))
    try {
      await Promise.all(clients.map((c) => c.query('BEGIN')))
      const results = await Promise.allSettled(clients.map(async (c, i) => {
        await insert(c, ...writes[i])
        await c.query('COMMIT')
      }))
      await Promise.all(clients.map((c, i) => results[i].status === 'rejected' ? c.query('ROLLBACK') : null))
      return results
    } finally {
      clients.forEach((c) => c.release())
    }
  }
  const successors = async (org: string, previous: string) =>
    (await pool.query('SELECT nar_hash FROM audit_records WHERE organization_id=$1 AND previous_hash=$2', [org, previous])).rows

  beforeAll(async () => {
    execFileSync('docker', ['run', '--detach', '--name', name, '-e', 'POSTGRES_PASSWORD=synthetic-only', '-p', '127.0.0.1::5432', image], { stdio: 'pipe' })
    created = true
    const ports = JSON.parse(execFileSync('docker', ['inspect', '--format', '{{json .NetworkSettings.Ports}}', name], { encoding: 'utf8' }))
    pool = new pg.Pool({ host: '127.0.0.1', port: Number(ports['5432/tcp'][0].HostPort), user: 'postgres', password: 'synthetic-only', database: 'postgres', max: 8 })
    for (let attempt = 0; ; attempt += 1) {
      try { await pool.query('SELECT 1'); break } catch (error) {
        if (attempt > 60) throw error
        await new Promise((resolve) => setTimeout(resolve, 250))
      }
    }
    for (const file of ['20260501_nar_audit_records.sql', '20260502_nar_phase3_hardening.sql', '20261210_nar_chain_linearity.sql'])
      await pool.query(readFileSync(path.join(root, 'migrations/platform', file), 'utf8'))
  }, 120_000)

  afterAll(async () => {
    await pool?.end()
    if (created) execFileSync('docker', ['rm', '--force', name], { stdio: 'pipe' })
  })

  it('applies a lock-first linearity trigger ahead of the storage guards', async () => {
    // PostgreSQL fires same-timing row triggers in name order; the append-only update/delete guards stay in place.
    const { rows } = await pool.query(`SELECT tgname FROM pg_trigger WHERE tgrelid='audit_records'::regclass AND NOT tgisinternal
      AND tgtype & 2 = 2 AND tgtype & 4 = 4 ORDER BY tgname`)
    expect(rows.map((r) => r.tgname)).toEqual(['trg_audit_records_chain_linearity', 'trg_audit_records_insert_guards'])
  })

  it('admits exactly one of two concurrent genesis records', async () => {
    const results = await concurrently([['org-g', 'g-a', null], ['org-g', 'g-b', null]])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(String((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason)).toMatch(/genesis already exists/)
    expect((await pool.query(`SELECT count(*)::int AS n FROM audit_records WHERE organization_id='org-g'`)).rows[0].n).toBe(1)
  })

  it('refuses a fork when different decisions extend the same predecessor concurrently', async () => {
    await insert(pool, 'org-a', 'a0', null)
    let tip = 'a0'
    for (let round = 0; round < 5; round += 1) {
      const results = await concurrently([['org-a', `a${round + 1}-x`, tip], ['org-a', `a${round + 1}-y`, tip], ['org-a', `a${round + 1}-z`, tip]])
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
      for (const r of results.filter((r) => r.status === 'rejected')) expect(String((r as PromiseRejectedResult).reason)).toMatch(/fork refused/)
      const winners = await successors('org-a', tip)
      expect(winners).toHaveLength(1)
      tip = winners[0].nar_hash
    }
    const { rows } = await pool.query(`SELECT previous_hash, count(*)::int AS n FROM audit_records WHERE organization_id='org-a' GROUP BY previous_hash HAVING count(*) > 1`)
    expect(rows).toEqual([])
  })

  it('does not serialize or refuse independent organizations', async () => {
    await insert(pool, 'org-b', 'b0', null)
    await insert(pool, 'org-c', 'c0', null)
    const results = await concurrently([['org-b', 'b1', 'b0'], ['org-c', 'c1', 'c0']])
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled'])
  })

  it("refuses another organization's record or an unknown hash as predecessor", async () => {
    await expect(insert(pool, 'org-b', 'b-cross', 'c1')).rejects.toThrow(/predecessor is not a record of this organization/)
    await expect(insert(pool, 'org-b', 'b-ghost', 'never-written')).rejects.toThrow(/predecessor is not a record of this organization/)
  })

  it('serializes with the application adapter through the same advisory key', async () => {
    await insert(pool, 'org-d', 'd0', null)
    const holder = await pool.connect()
    try {
      await holder.query('BEGIN')
      await holder.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [narChainLockKey('org-d')])
      let settled = false
      const blocked = insert(pool, 'org-d', 'd1', 'd0').then(() => { settled = true })
      await new Promise((resolve) => setTimeout(resolve, 500))
      expect(settled).toBe(false)
      await holder.query('COMMIT')
      await blocked
      expect(settled).toBe(true)
    } finally {
      holder.release()
    }
  })

  it('preserves a historical fork as recorded evidence and only lets an unextended tip grow', async () => {
    await insert(pool, 'org-h', 'h0', null)
    await pool.query('ALTER TABLE audit_records DISABLE TRIGGER trg_audit_records_chain_linearity')
    await insert(pool, 'org-h', 'h1-a', 'h0')
    await insert(pool, 'org-h', 'h1-b', 'h0')
    await pool.query('ALTER TABLE audit_records ENABLE TRIGGER trg_audit_records_chain_linearity')
    expect(await successors('org-h', 'h0')).toHaveLength(2)
    await expect(insert(pool, 'org-h', 'h1-c', 'h0')).rejects.toThrow(/fork refused/)
    await insert(pool, 'org-h', 'h2', 'h1-a')
    await expect(insert(pool, 'org-h', 'h2-b', 'h1-a')).rejects.toThrow(/fork refused/)
  })
})
