import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SqlExecutor } from '@/lib/authority/store/executor'

vi.mock('@nzila/db/platform', () => ({ platformDb: {} }))
const { processHistoricalProofCensus } = await import('../historical-proof-census')
const { authorizePlatformDecision } = await import('../platform-decision-obligation')
const { historicalProofCensusEnabled } = await import('../decision-proof-registry-mode')
type Source = Parameters<NonNullable<Parameters<typeof processHistoricalProofCensus>[2]>>[0]
type Observation = Awaited<ReturnType<NonNullable<Parameters<typeof processHistoricalProofCensus>[2]>>>
let db: PGlite
let transactionDepth = 0
const org = randomUUID()
const system = <T>(work: (tx: SqlExecutor) => Promise<T>) => db.transaction(async tx => {
  transactionDepth++
  try { await tx.exec('SET LOCAL ROLE union_eyes_system'); return await work(tx) }
  finally { transactionDepth-- }
})
const ids = [1, 2, 3, 4].map(n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`)
const fixture = async (claimId: string, metadata: unknown = { decision_proof: null }) => {
  await db.query(`INSERT INTO claims VALUES ($1,$2,now()-interval '500 days',$3::jsonb)`, [claimId, org, JSON.stringify(metadata)])
}
const state = async () => (await db.query<{ cycle: number; after_claim_id: string | null; completed_pages: number; lease_id: string | null; unresolved_observations: number }>(
  'SELECT cycle, after_claim_id, completed_pages, lease_id, unresolved_observations FROM ue_historical_proof_census_state')).rows[0]
const observations = async () => (await db.query<{ claim_id: string; input_sha256: string; outcome: string; audit_record_id: string | null; reason: string }>(
  'SELECT claim_id, input_sha256, outcome, audit_record_id, reason FROM ue_historical_proof_observations ORDER BY cycle, claim_id, operation')).rows
const unavailable = (row: Source): Observation => {
  expect(transactionDepth).toBe(0)
  const { committed: _committed, ...source } = row
  return { ...source, outcome: 'provider_verification_unresolved', reason: 'PROVIDER_OBJECT_UNAVAILABLE',
    decisionId: randomUUID(), auditRecordId: null, admitsEnrollment: false }
}
const verified = (row: Source): Observation => ({ ...unavailable(row), outcome: 'verified_existing_settlement', reason: 'LEDGER_AND_PROVIDER_MATCH', auditRecordId: randomUUID() })

beforeEach(async () => {
  db = new PGlite()
  await db.exec(`CREATE ROLE union_eyes_system NOLOGIN; CREATE ROLE union_eyes_runtime NOLOGIN;
    CREATE TABLE claims (claim_id uuid PRIMARY KEY, organization_id uuid, created_at timestamptz, metadata jsonb);
    CREATE TABLE ue_decision_proof_obligations (organization_id uuid, claim_id uuid, operation text);
    GRANT SELECT ON claims, ue_decision_proof_obligations TO union_eyes_system;`)
  await db.exec(readFileSync(new URL('../../../db/migrations-platform/0132_historical_proof_census.sql', import.meta.url), 'utf8'))
})
afterEach(async () => { vi.unstubAllEnvs(); await db?.close() })

it('persists age-independent progress across invocations and charges verified receipts against the page budget', async () => {
  for (const id of ids) await fixture(id)
  const inspect = vi.fn(async (row: Source) => verified(row))
  expect(await processHistoricalProofCensus(system, 2, inspect)).toMatchObject({ inspected: 2, persisted: 2, verified: 2, unresolved: 0, cycleCompleted: false })
  expect(await state()).toMatchObject({ after_claim_id: ids[1], completed_pages: 1, cycle: 0, lease_id: null })
  expect(await processHistoricalProofCensus(system, 2, inspect)).toMatchObject({ inspected: 2, persisted: 2, verified: 2, cycleCompleted: true })
  expect(await state()).toMatchObject({ after_claim_id: null, completed_pages: 2, cycle: 1 })
  expect((await observations()).map(row => row.claim_id)).toEqual(ids)
  expect(inspect).toHaveBeenCalledTimes(4)
})

it('advances past failed provider reads and retains attention on subsequent clean pages and cycles', async () => {
  await fixture(ids[0]); await fixture(ids[1])
  expect(await processHistoricalProofCensus(system, 1, async row => unavailable(row))).toMatchObject({ unresolved: 1, retainedUnresolvedObservations: '1' })
  expect(await processHistoricalProofCensus(system, 1, async row => verified(row))).toMatchObject({ verified: 1, retainedUnresolvedObservations: '1', cycleCompleted: true })
  expect(await processHistoricalProofCensus(system, 2, async row => verified(row))).toMatchObject({ verified: 2, retainedUnresolvedObservations: '1', cycleCompleted: true })
  expect((await observations()).filter(row => row.outcome === 'provider_verification_unresolved')).toHaveLength(1)
})

it('redacts unexpected verifier errors and still progresses to later sources', async () => {
  await fixture(ids[0]); await fixture(ids[1])
  const report = await processHistoricalProofCensus(system, 2, async () => { throw new Error('SYNTHETIC_PROVIDER_SECRET must not persist') })
  expect(report).toMatchObject({ inspected: 2, unresolved: 2, cycleCompleted: true })
  expect(await observations()).toMatchObject([{ outcome: 'verification_execution_unavailable' }, { outcome: 'verification_execution_unavailable' }])
  expect(JSON.stringify(await observations())).not.toContain('SYNTHETIC_PROVIDER_SECRET')
})

it('downgrades verified results when metadata changes, disappears or becomes registered during verification', async () => {
  for (const id of ids.slice(0, 3)) await fixture(id)
  const report = await processHistoricalProofCensus(system, 3, async row => {
    const result = verified(row)
    if (row.claimId === ids[0]) await db.query(`UPDATE claims SET metadata='{"decision_proof":{"changed":true}}' WHERE claim_id=$1`, [row.claimId])
    if (row.claimId === ids[1]) await db.query('DELETE FROM claims WHERE claim_id=$1', [row.claimId])
    if (row.claimId === ids[2]) await db.query('INSERT INTO ue_decision_proof_obligations VALUES ($1,$2,$3)', [org, row.claimId, row.operation])
    return result
  })
  expect(report).toMatchObject({ verified: 0, unresolved: 3, sourceChanged: 3, cycleCompleted: true })
  expect((await observations()).every(row => row.outcome === 'source_changed' && row.audit_record_id === null)).toBe(true)
})

it('discovers a newly inserted earlier UUID on the next bounded cycle', async () => {
  await fixture(ids[1]); await fixture(ids[2])
  await processHistoricalProofCensus(system, 1)
  await fixture(ids[0])
  expect(await processHistoricalProofCensus(system, 1)).toMatchObject({ cycleCompleted: true })
  await processHistoricalProofCensus(system, 1)
  expect((await observations()).map(row => row.claim_id)).toEqual([ids[1], ids[2], ids[0]])
})

it('keeps the lease exclusive while leaving the database free during provider I/O', async () => {
  await fixture(ids[0])
  const entered = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>()
  const first = processHistoricalProofCensus(system, 1, async row => {
    expect(transactionDepth).toBe(0); entered.resolve(); await resume.promise; return verified(row)
  })
  try {
    await Promise.race([entered.promise, first.then(() => { throw new Error('lease not acquired') })])
    expect(await processHistoricalProofCensus(system, 1)).toMatchObject({ skipped: true, inspected: 0 })
  } finally { resume.resolve() }
  expect(await first).toMatchObject({ verified: 1, leaseLost: false })
  expect(await observations()).toHaveLength(1)
})

it('rolls observations and cursor advance back together on persistence failure', async () => {
  await fixture(ids[0])
  let transactions = 0
  const failing = <T>(work: (tx: SqlExecutor) => Promise<T>) => system(async tx => {
    const result = await work(tx)
    if (++transactions === 2) throw new Error('SYNTHETIC_COMMIT_FAILURE')
    return result
  })
  await expect(processHistoricalProofCensus(failing, 1)).rejects.toThrow('SYNTHETIC_COMMIT_FAILURE')
  expect(await observations()).toEqual([])
  expect(await state()).toMatchObject({ after_claim_id: null, completed_pages: 0, cycle: 0, lease_id: expect.any(String) })
})

it('takes over an expired lease without skipping its uncommitted page', async () => {
  await fixture(ids[0])
  await system(tx => tx.query("INSERT INTO ue_historical_proof_census_state (id) VALUES ('historical-v1')"))
  await system(tx => tx.query(`UPDATE ue_historical_proof_census_state SET lease_id=$1, lease_expires_at=clock_timestamp()+interval '20 milliseconds'`, [randomUUID()]))
  await db.query('SELECT pg_sleep(0.04)')
  expect(await processHistoricalProofCensus(system, 1)).toMatchObject({ skipped: false, persisted: 1, unresolved: 1, cycleCompleted: true })
  expect(await state()).toMatchObject({ completed_pages: 1, lease_id: null })
})

it('prevents a late worker from appending observations or advancing a replacement lease', async () => {
  await fixture(ids[0])
  const shortLease = <T>(work: (tx: SqlExecutor) => Promise<T>) => system(tx => work({
    query: (query, values) => tx.query(query.replace("interval '5 minutes'", "interval '20 milliseconds'"), values),
  }))
  const entered = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>()
  const late = processHistoricalProofCensus(shortLease, 1, async row => {
    entered.resolve(); await resume.promise; return verified(row)
  })
  try {
    await Promise.race([entered.promise, late.then(() => { throw new Error('expected in-flight lease') })])
    await db.query('SELECT pg_sleep(0.04)')
    expect(await processHistoricalProofCensus(system, 1, async row => verified(row))).toMatchObject({ verified: 1, cycleCompleted: true })
  } finally { resume.resolve() }
  expect(await late).toMatchObject({ inspected: 1, persisted: 0, verified: 0, leaseLost: true, cycleCompleted: false })
  expect(await observations()).toHaveLength(1)
  expect(await state()).toMatchObject({ completed_pages: 1, cycle: 1 })
})

it('denies tenant access, unleased observations, evidence replacement, progress erasure and destructive rollback', async () => {
  await fixture(ids[0])
  await expect(db.transaction(async tx => { await tx.exec('SET LOCAL ROLE union_eyes_runtime'); await tx.query('SELECT * FROM ue_historical_proof_observations') })).rejects.toThrow('permission denied')
  await expect(system(tx => tx.query(`INSERT INTO ue_historical_proof_observations
    (id,lease_id,cycle,claim_id,operation,input_sha256,outcome,reason) VALUES ($1,$2,0,$3,'intake',$4,'invalid_envelope','TEST')`,
  [randomUUID(), randomUUID(), ids[0], 'a'.repeat(64)]))).rejects.toThrow('UE_HISTORICAL_OBSERVATION_LEASE_INVALID')
  await processHistoricalProofCensus(system, 1)
  await expect(system(tx => tx.query("UPDATE ue_historical_proof_observations SET outcome='verified_existing_settlement'"))).rejects.toThrow('permission denied')
  await expect(db.query('DELETE FROM ue_historical_proof_observations')).rejects.toThrow('UE_HISTORICAL_OBSERVATION_RETAINED')
  await expect(db.query('TRUNCATE ue_historical_proof_observations')).rejects.toThrow('UE_HISTORICAL_OBSERVATION_RETAINED')
  await expect(system(tx => tx.query('UPDATE ue_historical_proof_census_state SET unresolved_observations=0'))).rejects.toThrow('UE_HISTORICAL_CENSUS_TRANSITION_REFUSED')
  await expect(db.exec(readFileSync(new URL('../../../db/migrations-platform/0132_historical_proof_census.rollback.sql', import.meta.url), 'utf8'))).rejects.toThrow('UE_HISTORICAL_CENSUS_ROLLBACK_REFUSES_RETAINED_PROGRESS')
})

it('classifies actual malformed historical metadata without enrollment or new signatures', async () => {
  const decision = authorizePlatformDecision('union.case.escalated', ids[0], {
    organizationId: org, resourceId: ids[0], actionType: 'case:escalate',
    actor: { id: 'synthetic', type: 'user', authorityScope: ['case:escalate'] }, authorityScope: ['case:escalate'],
    input: { caseId: ids[0], reason: 'synthetic escalation' }, policy: { id: 'labour.case.escalation', version: '1.0.0', domain: 'labour' },
  }, { operation: 'synthetic-intake' })
  await fixture(ids[0], { decision_proof: { ...decision, inputDigest: 'f'.repeat(64) }, escalationDecisionProof: null })
  expect(await processHistoricalProofCensus(system, 2)).toMatchObject({ inspected: 2, unresolved: 2, verified: 0 })
  expect((await db.query('SELECT * FROM ue_decision_proof_obligations')).rows).toEqual([])
  expect((await observations()).map(row => row.reason)).toEqual(['OBLIGATION_NOT_RECOGNIZED', 'INPUT_DIGEST_MISMATCH'])
})

it('validates bounds and requires explicit enablement without changing the environment', async () => {
  vi.stubEnv('UE_HISTORICAL_PROOF_CENSUS_ENABLED', undefined); expect(historicalProofCensusEnabled()).toBe(false)
  vi.stubEnv('UE_HISTORICAL_PROOF_CENSUS_ENABLED', 'false'); expect(historicalProofCensusEnabled()).toBe(false)
  vi.stubEnv('UE_HISTORICAL_PROOF_CENSUS_ENABLED', 'true'); expect(historicalProofCensusEnabled()).toBe(true)
  vi.stubEnv('UE_HISTORICAL_PROOF_CENSUS_ENABLED', 'yes'); expect(historicalProofCensusEnabled).toThrow('must be true or false')
  await expect(processHistoricalProofCensus(system, 201)).rejects.toThrow()
  expect(await state()).toBeUndefined()
})
