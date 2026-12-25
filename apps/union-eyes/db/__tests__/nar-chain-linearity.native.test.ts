/**
 * CR-13/CR-20 native proof: concurrent inserts cannot fork a healthy organization chain, and the
 * Union Eyes adapter refuses ambiguous historical partitions before signing or storage.
 * Runs the real platform migrations in a disposable PostgreSQL container this suite owns.
 *
 * Opt-in with UE_NAR_CHAIN_NATIVE_PROOF=1 (needs Docker). A skipped run is not evidence.
 */
import { createHash, randomUUID } from 'node:crypto'
import { authorizePlatformDecision } from '../../lib/audit/platform-decision-obligation'
import { getDecisionType } from '@nzila/decision-core'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { DecisionProofAdapterRequest } from '@nzila/decision-core'
import type { NarProofAdapterOptions } from '@nzila/nar'
import { drizzle } from 'drizzle-orm/postgres-js'
import pg from 'pg'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createPlatformNarProofAdapter, NarChainReconciliationRequiredError, narChainLockKey } from '../../lib/audit/platform-nar-proof'

const adapter = vi.hoisted(() => ({
  db: undefined as ReturnType<typeof drizzle> | undefined,
  workerDb: undefined as ReturnType<typeof drizzle> | undefined,
  signingSecret: vi.fn(async () => 'synthetic-native-nar-signing-secret'),
  storage: vi.fn(async () => ({
    type: 'azure_blob' as const, uri: 'https://example.invalid/synthetic-nar-storage',
    immutable: true, retentionUntil: '2099-01-01T00:00:00.000Z',
  })),
}))

vi.mock('@nzila/db/platform', () => ({
  platformDb: {
    transaction: (...args: Parameters<ReturnType<typeof drizzle>['transaction']>) => adapter.db!.transaction(...args),
  },
}))
// Dedicated owned native worker transport; the signing admission implementation and SQL remain real.
vi.mock('@/db/system-context-storage', () => ({ getActiveSystemDb: () => undefined }))
vi.mock('@/lib/db/system-transaction-scope', () => ({
 withSystemContext: (work: (tx: unknown) => Promise<unknown>) => adapter.workerDb!.transaction(work),
}))
vi.mock('@nzila/nar', async (original) => {
  const actual = await original<typeof import('@nzila/nar')>()
  return {
    ...actual,
    getNarSigningSecret: adapter.signingSecret,
    createNarProofAdapter: (options: NarProofAdapterOptions) => actual.createNarProofAdapter({
      ...options, persistImmutableStorage: adapter.storage,
    }),
  }
})

const native = process.env.UE_NAR_CHAIN_NATIVE_PROOF === '1' ? describe : describe.skip
const root = path.resolve(__dirname, '../../../..')

const fixtureUuid = (value: string) => {
 const hash=createHash('sha256').update(value).digest('hex');return `${hash.slice(0,8)}-${hash.slice(8,12)}-4${hash.slice(13,16)}-8${hash.slice(17,20)}-${hash.slice(20,32)}`
}
const historicalPartitions = [
  { org: 'org-h', issue: 'fork', links: [['h0', null], ['h1-a', 'h0'], ['h1-b', 'h0']] },
  { org: 'org-missing', issue: 'missing_predecessor', links: [['orphan', 'foreign-tip']] },
  { org: 'org-duplicate', issue: 'duplicate_hash', links: [['duplicate', null], ['duplicate', 'duplicate']] },
  { org: 'org-multiple-roots', issue: 'invalid_genesis_count', links: [['first-root', null], ['second-root', null]] },
  { org: 'org-detached', issue: 'disconnected', links: [
    ['detached-root', null], ['apparent-tip', 'detached-root'], ['cycle-a', 'cycle-b'], ['cycle-b', 'cycle-a'],
  ] },
] satisfies { org: string; issue: string; links: [string, string | null][] }[]

const context = { decisionType: 'union.case.escalated', actionType: 'case:escalate', entry: getDecisionType('union.case.escalated')! } satisfies DecisionProofAdapterRequest

native('platform NAR chain linearity on disposable PostgreSQL', () => {
  const image = 'pgvector/pgvector:0.8.1-pg16@sha256:33198da2828a14c30348d2ccb4750833d5ed9a44c88d840a0e523d7417120337'
  const name = `ue-nar-chain-${process.pid}-${Date.now()}`
  let created = false
  let pool: pg.Pool
  let adapterSql: ReturnType<typeof postgres>
  let workerSql: ReturnType<typeof postgres>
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
  const insertHistorical = (org: string, hash: string, previous: string | null) =>
    pool.query(`INSERT INTO audit_records (id, decision_record_id, organization_id, decision_type, action_type,
      actor_id, actor_type, resource_type, resource_id, policy_id, policy_version, input_hash, outcome_hash,
      payload, nar_hash, nar_signature, previous_hash, key_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
      record(org, hash, previous).slice(0, 18))
  const partition = async (org: string) =>
    (await pool.query('SELECT * FROM audit_records WHERE organization_id=$1 ORDER BY id', [org])).rows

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

  async function admitted(orgLabel: string, identity: string) {
    const organizationId=fixtureUuid(orgLabel), claimId=fixtureUuid(identity)
    const envelope=authorizePlatformDecision('union.case.escalated',identity,{
      organizationId, resourceId:claimId, actionType:context.actionType,
      actor:{id:'synthetic-actor',type:'user',authorityScope:['case:escalate']},authorityScope:['case:escalate'],
      input:{caseId:claimId,reason:'synthetic-native-escalation'},
      policy:{id:'labour.case.escalation',version:'1.0.0',domain:'labour'},
    },{operation:'POST /native-fixture'})
    const client=await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query('INSERT INTO organizations VALUES($1) ON CONFLICT DO NOTHING',[organizationId])
      await client.query("INSERT INTO claims VALUES($1,$2,'resolved','escalated_to_grievance',$3)",
        [claimId,organizationId,JSON.stringify({escalationDecisionProof:envelope})])
      await client.query('SET LOCAL ROLE union_eyes_runtime')
      await client.query("SELECT set_config('app.current_org_id',$1,true),set_config('app.current_user_id','synthetic-actor',true)",[organizationId])
      await client.query(`INSERT INTO ue_decision_proof_obligations(decision_id,organization_id,claim_id,operation,actor_id,envelope,envelope_sha256)
        VALUES($1,$2,$3,'escalation','synthetic-actor',$4,$5)`,[envelope.decisionId,organizationId,claimId,envelope,envelope.envelopeDigest])
      await client.query('COMMIT')
    } finally {await client.query('ROLLBACK');client.release()}
    const lease={decisionId:envelope.decisionId,leaseId:randomUUID()}
    await pool.query(`UPDATE ue_decision_proof_obligations SET status='processing',attempts=1,lease_id=$2,
      lease_expires_at=statement_timestamp()+interval '5 minutes' WHERE decision_id=$1`,[lease.decisionId,lease.leaseId])
    return {envelope,lease,proof:createPlatformNarProofAdapter(lease)}
  }

  beforeAll(async () => {
    vi.stubEnv('NAR_SIGNING_KEY_ID', 'nar-default')
    vi.stubEnv('NAR_SIGNING_SECRET', 'synthetic-native-nar-signing-secret')
    execFileSync('docker', ['run', '--detach', '--name', name, '-e', 'POSTGRES_PASSWORD=synthetic-only', '-p', '127.0.0.1::5432', image], { stdio: 'pipe' })
    created = true
    const ports = JSON.parse(execFileSync('docker', ['inspect', '--format', '{{json .NetworkSettings.Ports}}', name], { encoding: 'utf8' }))
    const connection = { host: '127.0.0.1', port: Number(ports['5432/tcp'][0].HostPort), password: 'synthetic-only', database: 'postgres' }
    pool = new pg.Pool({ ...connection, user: 'postgres', max: 8 })
    for (let attempt = 0; ; attempt += 1) {
      try { await pool.query('SELECT 1'); break } catch (error) {
        if (attempt > 60) throw error
        await new Promise((resolve) => setTimeout(resolve, 250))
      }
    }
    const migrate = (file: string) => pool.query(readFileSync(path.join(root, 'migrations/platform', file), 'utf8'))
    await migrate('20260501_nar_audit_records.sql')
    for (const { org, links } of historicalPartitions)
      for (const [hash, previous] of links) { await insertHistorical(org, hash, previous); await insertHistorical(fixtureUuid(org), `${org}-${hash}`, previous ? `${org}-${previous}` : null) }
    await insertHistorical('org-foreign', 'foreign-tip', null)
    await insertHistorical(fixtureUuid('org-foreign'), 'foreign-admission-tip', null)
    await migrate('20260502_nar_phase3_hardening.sql')
    await migrate('20261210_nar_chain_linearity.sql')
    await migrate('20261211_nar_chain_slots.sql')
    await migrate('20261216_nar_prepared_settlement.sql')
    await pool.query('CREATE ROLE test_nar_insert_only NOLOGIN; GRANT SELECT, INSERT ON audit_records TO test_nar_insert_only')
    adapterSql = postgres({ ...connection, username: 'postgres', max: 3 })
    adapter.db = drizzle(adapterSql)
    // Minimal source-parent fixture, not canonical bootstrap qualification. Real0130 guards, RLS and role grants apply.
    await pool.query(`CREATE ROLE union_eyes_runtime NOLOGIN; CREATE ROLE union_eyes_system LOGIN PASSWORD 'synthetic-only';
      CREATE TABLE public.organizations(id uuid PRIMARY KEY);
      CREATE TABLE public.claims(claim_id uuid PRIMARY KEY, organization_id uuid NOT NULL REFERENCES organizations,
        status text NOT NULL, resolution_outcome text, metadata jsonb NOT NULL);
      CREATE FUNCTION public.ue_case_domain_row_current(xid) RETURNS boolean LANGUAGE SQL
        AS 'SELECT $1::text = pg_current_xact_id()::text';
      GRANT SELECT ON public.claims TO union_eyes_runtime`)
    await pool.query(readFileSync(path.join(root, 'apps/union-eyes/db/migrations-platform/0130_decision_proof_obligations.sql'), 'utf8'))
    workerSql=postgres({ ...connection, username:'union_eyes_system', max:3 })
    adapter.workerDb=drizzle(workerSql)
  }, 120_000)

  afterAll(async () => {
    try {
      await Promise.all([adapterSql?.end({ timeout: 5 }), workerSql?.end({ timeout: 5 }), pool?.end()])
    } finally {
      try {
        if (created) execFileSync('docker', ['rm', '--force', name], { stdio: 'pipe' })
      } finally {
        vi.unstubAllEnvs()
      }
    }
  })

  it('applies a lock-first linearity trigger ahead of the storage guards', async () => {
    // PostgreSQL fires same-timing row triggers in name order; the append-only update/delete guards stay in place.
    const { rows } = await pool.query(`SELECT tgname FROM pg_trigger WHERE tgrelid='audit_records'::regclass AND NOT tgisinternal
      AND tgtype & 2 = 2 AND tgtype & 4 = 4 ORDER BY tgname`)
    expect(rows.map((r) => r.tgname)).toEqual(['audit_nar_prepared_ledger_guard', 'trg_audit_records_chain_linearity', 'trg_audit_records_chain_slots', 'trg_audit_records_insert_guards'])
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

  it('conserves one successor when a second non-owner writer holds an older repeatable-read snapshot', async () => {
    const org = 'org-isolation'
    await insert(pool, org, 'base', null)
    const left = await pool.connect()
    const right = await pool.connect()
    try {
      for (const client of [left, right]) {
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ')
        await client.query('SET LOCAL ROLE test_nar_insert_only')
        expect((await client.query('SELECT count(*)::int AS n FROM audit_records WHERE organization_id = $1', [org])).rows[0].n).toBe(1)
      }
      await insert(left, org, 'left', 'base')
      await left.query('COMMIT')
      await expect(insert(right, org, 'right', 'base')).rejects.toMatchObject({ code: '23505', constraint: 'audit_nar_chain_slots_key' })
    } finally {
      await Promise.all([left.query('ROLLBACK'), right.query('ROLLBACK')])
      left.release()
      right.release()
    }
    expect(await successors(org, 'base')).toEqual([{ nar_hash: 'left' }])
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

  it('preserves a historical fork as recorded evidence without continuing either branch', async () => {
    const before = await partition('org-h')
    expect(await successors('org-h', 'h0')).toHaveLength(2)
    await expect(insert(pool, 'org-h', 'h1-c', 'h0')).rejects.toThrow(/fork refused/)
    await expect(insert(pool, 'org-h', 'h2-a', 'h1-a')).rejects.toThrow('NAR_CHAIN_PARTITION_QUARANTINED')
    await expect(insert(pool, 'org-h', 'h2-b', 'h1-b')).rejects.toThrow('NAR_CHAIN_PARTITION_QUARANTINED')
    expect(await partition('org-h')).toEqual(before)
  })

  it.each(historicalPartitions)('requires reconciliation for $issue in $org before signing or storage', async ({ org, issue }) => {
    adapter.signingSecret.mockClear()
    adapter.storage.mockClear()
    const before = await partition(fixtureUuid(org))
    const fixture=await admitted(org, `refused-${org}`)
    const result = fixture.proof.createProof(fixture.envelope.decision, context)
    await expect(result).rejects.toBeInstanceOf(NarChainReconciliationRequiredError)
    await expect(result).rejects.toMatchObject({ code: 'NAR_CHAIN_RECONCILIATION_REQUIRED', issue })
    expect(adapter.signingSecret).not.toHaveBeenCalled()
    expect(adapter.storage).not.toHaveBeenCalled()
    expect(await partition(fixtureUuid(org))).toEqual(before)
  })

  it('refuses a forged lease or changed decision through the actual restricted worker connection',async()=>{
    const fixture=await admitted('org-admission-negative','native-admission-negative')
    adapter.signingSecret.mockClear();adapter.storage.mockClear()
    await expect(createPlatformNarProofAdapter({...fixture.lease,leaseId:randomUUID()})
      .createProof(fixture.envelope.decision,context)).rejects.toThrow('LEASE_NOT_CURRENT')
    await expect(fixture.proof.createProof({...fixture.envelope.decision,input:{caseId:'manufactured-history'}},context))
      .rejects.toThrow('BINDING_INVALID')
    expect(adapter.signingSecret).not.toHaveBeenCalled();expect(adapter.storage).not.toHaveBeenCalled()
    expect(await partition(fixtureUuid('org-admission-negative'))).toHaveLength(0)
  })

  it('refuses an unsupported historical tip and serializes healthy authenticated appends', async () => {
    const historical = await partition(fixtureUuid('org-foreign'))
    const foreign=await admitted('org-foreign','foreign-extension')
    await expect(foreign.proof.createProof(foreign.envelope.decision, context))
      .rejects.toMatchObject({ code: 'NAR_CHAIN_RECONCILIATION_REQUIRED', issue: 'tip_unverified' })
    expect(await partition(fixtureUuid('org-foreign'))).toEqual(historical)
    const admittedGenesis=await admitted('org-adapter','native-genesis')
    const genesis=await admittedGenesis.proof.createProof(admittedGenesis.envelope.decision,context)
    expect(genesis.previousHash ?? null).toBeNull()
    const [a,b]=await Promise.all([admitted('org-adapter','native-left'),admitted('org-adapter','native-right')])
    const [left,right]=await Promise.all([a.proof.createProof(a.envelope.decision,context),b.proof.createProof(b.envelope.decision,context)])
    const [next, tip] = left.previousHash === genesis.hash ? [left, right] : [right, left]
    expect(next.previousHash).toBe(genesis.hash)
    expect(tip.previousHash).toBe(next.hash)
    expect(await partition(fixtureUuid('org-adapter'))).toHaveLength(3)
  })
})
