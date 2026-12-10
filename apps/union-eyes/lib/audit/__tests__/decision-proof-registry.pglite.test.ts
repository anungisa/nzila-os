import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { sql } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SqlExecutor } from '@/lib/authority/store/executor'
import type { PlatformDecisionEnvelope } from '../platform-decision-obligation'
import { CASE_DOMAIN_ROW_CURRENT_BODY } from '../../../db/auth/case-primary-domain-guards'

vi.mock('@nzila/db/platform', () => ({ platformDb: {} }))
const { authorizePlatformDecision } = await import('../platform-decision-obligation')
const {
  enqueueDecisionProof, processDecisionProofRegistry, readDecisionProofRegistrations, readLegacyDecisionProofInventory, unregisteredDecisionProofMetadata,
} = await import('../decision-proof-registry')

let db: PGlite
const org = randomUUID()
const foreignOrg = randomUUID()
const actorId = 'test-steward'
let depth = 0
const operator = async <T>(work: (tx: SqlExecutor) => Promise<T>) => db.transaction(work)
const inRole = <T>(role: 'runtime' | 'system', activeOrg: string, work: (tx: SqlExecutor) => Promise<T>) =>
  operator(async (tx) => {
    depth++
    try {
      await tx.query(role === 'system' ? 'SET LOCAL ROLE union_eyes_system' : 'SET LOCAL ROLE union_eyes_runtime')
      await tx.query("SELECT set_config('app.current_org_id', $1, true), set_config('app.current_user_id', $2, true)", [activeOrg, actorId])
      return await work(tx)
    } finally {
      depth--
    }
  })
const system = <T>(work: (tx: SqlExecutor) => Promise<T>) => inRole('system', '', work)

function envelope(claimId: string) {
  return authorizePlatformDecision('union.case.escalated', claimId, {
    organizationId: org, resourceId: claimId, actionType: 'case:escalate',
    actor: { id: actorId, type: 'user', authorityScope: ['case:escalate'] }, authorityScope: ['case:escalate'],
    input: { caseId: claimId, reason: 'synthetic escalation' },
    policy: { id: 'labour.case.escalation', version: '1.0.0', domain: 'labour' },
  }, { operation: 'POST /api/cases/[caseId]/escalate' })
}
async function createFixture(activeOrg = org) {
  const claimId = randomUUID()
  await db.query("INSERT INTO public.claims (claim_id, organization_id, created_at) VALUES ($1, $2, now() - interval '500 days')", [claimId, activeOrg])
  return { claimId, organizationId: org, operation: 'escalation' as const, actorId }
}
type CaseFixture = Awaited<ReturnType<typeof createFixture>>
const markEscalated = (tx: SqlExecutor, bound: CaseFixture, value: PlatformDecisionEnvelope) =>
  tx.query(`UPDATE public.claims SET status = 'resolved', resolution_outcome = 'escalated_to_grievance',
    metadata = jsonb_build_object('escalationDecisionProof', $2::jsonb) WHERE claim_id = $1`, [bound.claimId, JSON.stringify(value)])
const enroll = (bound: CaseFixture, value: PlatformDecisionEnvelope) => inRole('runtime', org, async (tx) => {
  await markEscalated(tx, bound, value)
  await enqueueDecisionProof(tx, bound, value)
})
const getRow = async (decisionId: string) => (await db.query<{ status: string; attempts: number; failure_code: string | null; audit_record_id: string | null }>(
  `SELECT status, attempts, failure_code, audit_record_id FROM ue_decision_proof_obligations WHERE decision_id = $1`, [decisionId],
)).rows[0]

beforeEach(async () => {
  db = new PGlite()
  await db.exec(`
    CREATE ROLE union_eyes_runtime NOLOGIN;
    CREATE ROLE union_eyes_system NOLOGIN;
    CREATE TABLE organizations (id uuid PRIMARY KEY);
    CREATE TABLE claims (claim_id uuid PRIMARY KEY, organization_id uuid NOT NULL REFERENCES organizations(id), created_at timestamptz NOT NULL,
      status text NOT NULL DEFAULT 'submitted', resolution_outcome text, metadata jsonb);
    GRANT SELECT, UPDATE ON claims TO union_eyes_runtime;
    GRANT SELECT ON claims TO union_eyes_system;
    CREATE FUNCTION public.ue_case_domain_row_current(row_xmin xid) RETURNS boolean
      LANGUAGE plpgsql VOLATILE AS $guard$${CASE_DOMAIN_ROW_CURRENT_BODY}$guard$;
  `)
  await db.query('INSERT INTO organizations (id) VALUES ($1), ($2)', [org, foreignOrg])
  await db.exec(readFileSync(new URL('../../../db/migrations-platform/0130_decision_proof_obligations.sql', import.meta.url), 'utf8'))
})
afterEach(async () => { await db?.close() })

it('rolls back enrollment with the business transaction and admits neither foreign nor writable proof content', async () => {
  const bound = await createFixture()
  const original = envelope(bound.claimId)
  await expect(inRole('runtime', org, async (tx) => {
    await markEscalated(tx, bound, original)
    await enqueueDecisionProof(tx, bound, original)
    throw new Error('synthetic mandatory audit failure')
  })).rejects.toThrow('synthetic mandatory audit failure')
  expect(await getRow(original.decisionId)).toBeUndefined()
  await expect(inRole('runtime', foreignOrg, (tx) => enqueueDecisionProof(tx, bound, original))).rejects.toThrow(/row-level security/)
  const wrong = await createFixture(foreignOrg)
  await expect(enroll(wrong, envelope(wrong.claimId))).rejects.toThrow(/row-level security/)
  await inRole('runtime', org, (tx) => markEscalated(tx, bound, original))
  await expect(inRole('runtime', org, (tx) => enqueueDecisionProof(tx, bound, original))).rejects.toThrow(/row-level security/)
  await enroll(bound, original)
  await expect(inRole('runtime', org, (tx) => tx.query('SELECT envelope FROM ue_decision_proof_obligations'))).rejects.toThrow('permission denied')
  await expect(system((tx) => tx.query("UPDATE ue_decision_proof_obligations SET envelope = '{}'"))).rejects.toThrow('permission denied')
  await expect(db.query("UPDATE ue_decision_proof_obligations SET envelope = '{}'")).rejects.toThrow('UE_DECISION_PROOF_OBLIGATION_IMMUTABLE')
})

it('processes new obligations behind failing ones, including an escalation on a 500-day-old claim, without holding a transaction during proof I/O', async () => {
  const old = await createFixture()
  const newer = await createFixture()
  const oldProof = envelope(old.claimId)
  const newProof = envelope(newer.claimId)
  await enroll(old, oldProof)
  await enroll(newer, newProof)

  const auditRecordId = randomUUID()
  const verified = (e: PlatformDecisionEnvelope) => ({
    status: 'already_recorded' as const, decisionId: e.decisionId,
    auditRecordId, decision: e.decision, sealVerification: 'current_key' as const,
  })
  const inspect = vi.fn(async (value: unknown) => {
    expect(depth).toBe(0)
    const e = value as PlatformDecisionEnvelope
    return e.decisionId === oldProof.decisionId ? { status: 'pending' as const, decisionId: e.decisionId } : verified(e)
  })
  const settle = vi.fn(async () => ({ status: 'pending' as const, decisionId: oldProof.decisionId }))

  const report = await processDecisionProofRegistry(system, 10, { inspect, settle })
  expect(report).toMatchObject({ pending: 1, settled: 1, quarantined: 0, leaseLost: 0,
    backlog: { pending: 1, processing: 0, quarantined: 0, oldestUnresolvedAt: expect.any(String) } })
  expect(await getRow(oldProof.decisionId)).toMatchObject({ status: 'pending', attempts: 1, failure_code: 'PROOF_PENDING' })
  expect(await getRow(newProof.decisionId)).toMatchObject({ status: 'settled', audit_record_id: auditRecordId })
  expect(await processDecisionProofRegistry(system, 1, { inspect, settle })).toMatchObject({ attempted: 0 })
  expect(settle).toHaveBeenCalledExactlyOnceWith(oldProof)
})

it('persists quarantine, and distinguishes an earlier seal from a newly acknowledged ledger receipt', async () => {
  const conflict = await createFixture()
  const recovered = await createFixture()
  const bad = envelope(conflict.claimId)
  const good = envelope(recovered.claimId)
  await enroll(conflict, bad)
  await enroll(recovered, good)
  const auditRecordId = randomUUID()
  let lookup = 0
  const inspect = vi.fn(async (value: unknown) => {
    const e = value as PlatformDecisionEnvelope
    if (e.decisionId === bad.decisionId) return { status: 'reconciliation_required' as const, decisionId: e.decisionId, reason: 'LEDGER_RECORD_CONFLICT' }
    if (++lookup === 1) return { status: 'pending' as const, decisionId: e.decisionId }
    return { status: 'already_recorded' as const, decisionId: e.decisionId, auditRecordId, decision: e.decision, sealVerification: 'current_key' as const }
  })
  const settle = vi.fn(async () => ({ status: 'recorded' as const, decisionId: good.decisionId, result: { decision: good.decision } }))
  const outcome = await processDecisionProofRegistry(system, 2, { inspect, settle })
  expect(outcome).toMatchObject({ quarantined: 1, settled: 1 })
  expect(await getRow(bad.decisionId)).toMatchObject({ status: 'quarantined', failure_code: 'LEDGER_RECORD_CONFLICT' })
  expect(await getRow(good.decisionId)).toMatchObject({ status: 'settled', audit_record_id: auditRecordId })
  expect(settle).toHaveBeenCalledExactlyOnceWith(good)
  await expect(db.query("DELETE FROM ue_decision_proof_obligations WHERE decision_id = $1", [bad.decisionId])).rejects.toThrow('UE_DECISION_PROOF_OBLIGATION_RETAINED')
  await expect(db.exec(readFileSync(new URL('../../../db/migrations-platform/0130_decision_proof_obligations.rollback.sql', import.meta.url), 'utf8')))
    .rejects.toThrow('UE_DECISION_PROOF_OBLIGATION_ROLLBACK_REFUSES_RETAINED_ROWS')
})

it('keeps an in-flight lease exclusive to its worker while the database is available to other work', async () => {
  const bound = await createFixture()
  const original = envelope(bound.claimId)
  await enroll(bound, original)
  const start = Promise.withResolvers<void>()
  const proceed = Promise.withResolvers<void>()
  const inspect = vi.fn(async () => {
    expect(depth).toBe(0)
    start.resolve()
    await proceed.promise
    return {
      status: 'already_recorded' as const, decisionId: original.decisionId,
      auditRecordId: randomUUID(), decision: original.decision, sealVerification: 'current_key' as const,
    }
  })
  const settle = vi.fn()
  const first = processDecisionProofRegistry(system, 1, { inspect, settle })
  try {
    await Promise.race([start.promise, first.then(() => { throw new Error('worker did not acquire the expected lease') })])
    expect(await processDecisionProofRegistry(system, 1, { inspect, settle }))
      .toMatchObject({ attempted: 0, backlog: { processing: 1 } })
  } finally {
    proceed.resolve()
  }
  expect(await first).toMatchObject({ attempted: 1, settled: 1, backlog: { processing: 0, oldestUnresolvedAt: null } })
  expect(inspect).toHaveBeenCalledOnce()
  expect(settle).not.toHaveBeenCalled()
})

it('recovers an expired worker lease by reading the existing verified ledger receipt without resealing', async () => {
  const bound = await createFixture()
  const original = envelope(bound.claimId)
  await enroll(bound, original)
  await system((tx) => tx.query(`UPDATE ue_decision_proof_obligations SET status = 'processing', attempts = 1,
    lease_id = $2, lease_expires_at = statement_timestamp() + interval '10 milliseconds' WHERE decision_id = $1`,
  [original.decisionId, randomUUID()]))
  await db.query('SELECT pg_sleep(0.03)')

  const auditRecordId = randomUUID()
  const inspect = vi.fn(async () => ({
    status: 'already_recorded' as const, decisionId: original.decisionId,
    auditRecordId, decision: original.decision, sealVerification: 'current_key' as const,
  }))
  const settle = vi.fn()
  expect(await processDecisionProofRegistry(system, 1, { inspect, settle })).toMatchObject({ settled: 1 })
  expect(await getRow(original.decisionId)).toMatchObject({ status: 'settled', audit_record_id: auditRecordId, attempts: 2 })
  expect(settle).not.toHaveBeenCalled()
})

it('excludes only enrolled stages from the legacy lane and inventories older unregistered operations across the window', async () => {
  const bound = await createFixture()
  const historical = await createFixture()
  const original = envelope(bound.claimId)
  await enroll(bound, original)
  await db.query(`UPDATE public.claims SET metadata = coalesce(metadata, '{}'::jsonb) || '{"decision_proof":{"historical":true}}'::jsonb
    WHERE claim_id IN ($1, $2)`, [bound.claimId, historical.claimId])
  const query = new PgDialect().sqlToQuery(sql`SELECT ${unregisteredDecisionProofMetadata()} AS metadata
    FROM public.claims WHERE claim_id = ${bound.claimId}::uuid`)
  expect((await system((tx) => tx.query(query.sql, query.params))).rows)
    .toEqual([{ metadata: { decision_proof: { historical: true } } }])
  expect(await system(readLegacyDecisionProofInventory)).toMatchObject({ operations: 2, oldestClaimCreatedAt: expect.any(String) })
  expect(await system((tx) => readDecisionProofRegistrations(tx, org, bound.claimId, 'escalation')))
    .toMatchObject([{ decisionId: original.decisionId, organizationId: org, claimId: bound.claimId, status: 'pending' }])
  expect(await system((tx) => readDecisionProofRegistrations(tx, org, bound.claimId, 'intake'))).toEqual([])
  expect(await system((tx) => readDecisionProofRegistrations(tx, foreignOrg, bound.claimId))).toEqual([])
})
