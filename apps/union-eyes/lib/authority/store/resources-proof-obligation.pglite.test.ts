/** Source projection only. Canonical runtime RLS/grant admission is qualified separately. */
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { loadProofObligation } from './resources'
import type { SqlExecutor } from './executor'
import { ORG, ORG_B, REVIEW_ID, CASE_ID, U, ref, request } from '../__tests__/fixtures'

let db: PGlite
const queries: string[] = []
const exec: SqlExecutor = { query: async <Row>(text: string, params?: unknown[]) => {
  queries.push(text); const result = await db.query(text, params); return { rows: result.rows as Row[] }
} }
const req = request(U.reviewer, 'proof:inspect', ref('proof_obligation', REVIEW_ID))
beforeEach(async () => {
  queries.length = 0; db = new PGlite()
  await db.exec(`CREATE TABLE ue_decision_proof_obligations(decision_id uuid,organization_id uuid,claim_id uuid,status text,
    envelope_sha256 text,failure_code text,attempts integer,recovery_generation integer,lifetime_attempts integer,
    generation_budget integer,active_recovery_id uuid,envelope jsonb);
    INSERT INTO ue_decision_proof_obligations VALUES ('${REVIEW_ID}','${ORG}','${CASE_ID}','quarantined','${'a'.repeat(64)}',
      'PROVIDER_OBJECT_UNAVAILABLE_RETRY_EXHAUSTED',12,0,12,12,NULL,'{"sensitive":"synthetic protected payload"}');
    CREATE VIEW ue_decision_proof_recovery_inventory WITH (security_invoker=true) AS SELECT
      decision_id,organization_id,claim_id,status,envelope_sha256,failure_code,attempts,recovery_generation,lifetime_attempts,
      generation_budget,active_recovery_id FROM ue_decision_proof_obligations;`)
})
afterEach(async () => { await db?.close() })

it('selects only bounded redacted metadata for the exact organization and original decision identity', async () => {
  expect(await loadProofObligation(exec, req)).toMatchObject({ resource: { kind: 'proof_obligation', id: REVIEW_ID,
    organizationId: ORG, claimId: CASE_ID, status: 'quarantined', attempts: 12, recoveryGeneration: 0, lifetimeAttempts: 12 } })
  expect(queries).toHaveLength(1); expect(queries[0]).not.toMatch(/SELECT\s+\*|[\s,]envelope[\s,]/)
  expect(JSON.stringify(await loadProofObligation(exec, req))).not.toContain('sensitive')
})
it('returns no metadata for another tenant or an invalid identifier', async () => {
  expect(await loadProofObligation(exec, { ...req, resource: ref('proof_obligation', REVIEW_ID, ORG_B) })).toBeNull()
  queries.length = 0
  expect(await loadProofObligation(exec, { ...req, resource: ref('proof_obligation', 'not-a-uuid') })).toBeNull()
  expect(queries).toHaveLength(0)
})
it.each([
  'attempts=NULL', 'recovery_generation=-1', 'generation_budget=0', 'lifetime_attempts=0',
  "envelope_sha256='unverified'", "status='pretend-complete'", "failure_code='unsafe raw error'",
])('refuses malformed source metadata without manufacturing defaults: %s', async amendment => {
  await db.exec(`UPDATE ue_decision_proof_obligations SET ${amendment}`)
  expect(await loadProofObligation(exec, req)).toBeNull()
})
