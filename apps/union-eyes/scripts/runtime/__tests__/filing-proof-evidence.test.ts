/** Source/component evidence only; no native PostgreSQL or browser claim. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { createNarRecord } from '@nzila/nar'
import { CANONICAL_FILING_PROOF_QUERY, requireCommittedFilingProof, requireUnchangedFilingProof,
  verifiedCanonicalFilingIdentity, type CanonicalFilingProofRow } from '../filing-proof-evidence'

const org = '11111111-1111-4111-8111-111111111111', claimId = '22222222-2222-4222-8222-222222222222'
const auditId = '33333333-3333-4333-8333-333333333333', decisionId = '44444444-4444-4444-8444-444444444444'
const foreignCase = '55555555-5555-4555-8555-555555555555', actorId = 'actual-runtime-member'
const scope = { organizationId: org, claimId }, secret = 'source-only-runtime-proof-fixture-secret'
beforeEach(() => { vi.stubEnv('NAR_SIGNING_KEY_ID', 'runtime-proof-fixture'); vi.stubEnv('NAR_SIGNING_SECRET', secret) })
afterEach(() => vi.unstubAllEnvs())
async function row(resourceId = claimId): Promise<CanonicalFilingProofRow> {
  return { stage: 'intake', auditRecordId: auditId, actorId, resourceType: 'grievance', proofStorage: 'canonical_append_only_audit_log',
    record: await createNarRecord({ decision: { id: decisionId, organizationId: org, domain: 'labour',
      resourceType: 'grievance', resourceId, actor: { id: actorId, type: 'user' }, input: { correlationText: claimId },
      policy: { id: 'labour.grievance.intake', version: '1.0.0', domain: 'labour' }, outcome: { status: 'approved' }, createdAt: '2026-12-22T00:00:00Z' },
    decisionType: 'union.grievance.intake.submitted', actionType: 'claim:intake', isGenesis: true, keyId: 'runtime-proof-fixture', secret }) }
}
const response = (proof: CanonicalFilingProofRow) => ({ claimId, filing: { state: 'committed' },
  evidence: { state: 'verified', decisionId, resubmissionRequired: false }, decision: { id: decisionId, proof: { auditRecordId: auditId,
    hash: proof.record!.seal.hash, signature: proof.record!.seal.signature, previousHash: proof.record!.seal.previousHash, verified: true } } })

describe('actual canonical filing and restart evidence', () => {
  it('verifies the real sealed record and binds the committed response to the exact actor, audit and seal', async () => {
    const actual = await row(), identity = await verifiedCanonicalFilingIdentity([actual], scope)
    expect(requireCommittedFilingProof(response(actual), identity, { ...scope, actorId })).toMatchObject({ ...scope, actorId, auditRecordId: auditId, decisionId })
    expect(requireUnchangedFilingProof(identity, structuredClone(identity))).toEqual(identity)
    expect(identity).not.toHaveProperty('record'); expect(JSON.stringify(identity)).not.toContain(secret)
  })
  it('refuses a nonempty tampered signature and a separately valid proof for the wrong case even when its payload mentions this case', async () => {
    const altered = await row(); altered.record!.seal.signature = 'nonempty-invented-signature'
    await expect(verifiedCanonicalFilingIdentity([altered], scope)).rejects.toThrow('ACTUAL_CANONICAL_FILING_SEAL_REQUIRED')
    await expect(verifiedCanonicalFilingIdentity([await row(foreignCase)], scope)).rejects.toThrow('ACTUAL_CANONICAL_FILING_SEAL_REQUIRED')
  })
  it('refuses duplicate proofs, wrong storage and a mismatched stored actor', async () => {
    const actual = await row()
    await expect(verifiedCanonicalFilingIdentity([actual, actual], scope)).rejects.toThrow('ONE_EXACT_CANONICAL_INTAKE_PROOF_REQUIRED')
    await expect(verifiedCanonicalFilingIdentity([{ ...actual, proofStorage: 'local_sandbox' }], scope)).rejects.toThrow('CANONICAL_FILING_PROOF_STORAGE_REQUIRED')
    await expect(verifiedCanonicalFilingIdentity([{ ...actual, actorId: 'foreign-actor' }], scope)).rejects.toThrow('ACTUAL_CANONICAL_FILING_SEAL_REQUIRED')
  })
  it('refuses truthy placeholders, pending filing/evidence and response proof substitutions', async () => {
    const actual = await row(), identity = await verifiedCanonicalFilingIdentity([actual], scope), good = response(actual)
    for (const changed of [
      { ...good, decision: { ...good.decision, proof: true } }, { ...good, filing: { state: 'pending' } },
      { ...good, evidence: { state: 'pending', resubmissionRequired: false } },
      { ...good, decision: { ...good.decision, proof: { ...good.decision.proof, auditRecordId: foreignCase } } },
      { ...good, decision: { ...good.decision, proof: { ...good.decision.proof, hash: '0'.repeat(64) } } },
      { ...good, decision: { ...good.decision, proof: { ...good.decision.proof, signature: 'invented' } } },
    ]) expect(() => requireCommittedFilingProof(changed, identity, { ...scope, actorId })).toThrow()
    expect(() => requireCommittedFilingProof({ ...good, decision: { ...good.decision, id: foreignCase } }, identity, { ...scope, actorId }))
      .toThrow('EXACT_RETURNED_CANONICAL_DECISION_ID_REQUIRED')
    expect(() => requireCommittedFilingProof({ ...good, evidence: { ...good.evidence, decisionId: foreignCase } }, identity, { ...scope, actorId }))
      .toThrow('EXACT_RETURNED_CANONICAL_EVIDENCE_DECISION_ID_REQUIRED')
    expect(() => requireCommittedFilingProof(good, identity, { ...scope, actorId: 'other-user' })).toThrow('EXACT_CANONICAL_FILING_AUTHORITY_REQUIRED')
    expect(() => requireCommittedFilingProof(good, null, { ...scope, actorId })).toThrow('ACTUAL_PERSISTED_CANONICAL_FILING_PROOF_REQUIRED')
  })
  it('requires the exact pre-restart audit, actor, seal and full record identity, including a present fresh handoff', async () => {
    const identity = await verifiedCanonicalFilingIdentity([await row()], scope)
    expect(() => requireUnchangedFilingProof(identity, undefined)).toThrow()
    expect(() => requireUnchangedFilingProof(null, identity)).toThrow('EXACT_VERIFIED_FILING_PROOF_MUST_SURVIVE_RESTART')
    for (const mutation of [{ auditRecordId: foreignCase }, { actorId: 'other-user' }, { recordSha256: '0'.repeat(64) },
      { sealSha256: '0'.repeat(64) }, { signatureSha256: '0'.repeat(64) }])
      expect(() => requireUnchangedFilingProof({ ...identity!, ...mutation }, identity)).toThrow('EXACT_VERIFIED_FILING_PROOF_MUST_SURVIVE_RESTART')
  })
  it('executes exact resource correlation and excludes a different real proof whose JSON happens to mention the requested claim', async () => {
    const db = new PGlite(), actual = await row(), foreign = await row(foreignCase)
    try {
      await db.exec('CREATE TABLE audit_logs(id uuid,organization_id uuid,resource_id text,action text,user_id text,resource_type text,details jsonb)')
      for (const [id, resource, proof] of [[auditId, claimId, actual], [foreignCase, foreignCase, foreign]] as const)
        await db.query('INSERT INTO audit_logs VALUES($1,$2,$3,$4,$5,$6,$7)', [id, org, resource, 'nar.decision.proof', actorId, 'grievance', JSON.stringify({ proofStorage: proof.proofStorage, narRecord: proof.record })])
      const rows = (await db.query<CanonicalFilingProofRow>(CANONICAL_FILING_PROOF_QUERY, [org, claimId])).rows
      expect(rows).toHaveLength(1);expect(rows[0].auditRecordId).toBe(auditId)
      expect(await verifiedCanonicalFilingIdentity(rows, scope)).toMatchObject({ auditRecordId: auditId, claimId })
    } finally { await db.close() }
  }, 20000)
})
