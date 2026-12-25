/** Actual canonical intake proof verification and nonsecret restart identity.
 * Query rows come from the owned PostgreSQL inspector; no response placeholder,
 * substring correlation or nonempty signature establishes a sealed filing. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { canonicalStringify, type NarRecord } from '@nzila/nar'
import { z } from 'zod'
import { inspectCanonicalCaseProof } from '../../lib/audit/canonical-case-proof-status'

const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const sha = z.string().regex(/^[a-f0-9]{64}$/)
export const canonicalFilingProofIdentityShape = z.strictObject({
  schema: z.literal('ue.runtime-canonical-filing-proof.v1'),
  organizationId: z.uuid(), claimId: z.uuid(), actorId: z.string().min(1),
  auditRecordId: z.uuid(), decisionId: z.uuid(),
  recordSha256: sha, sealSha256: sha, sealHash: sha, signatureSha256: sha,
  previousHash: sha.nullable(),
})
export type CanonicalFilingProofIdentity = z.infer<typeof canonicalFilingProofIdentityShape>
export interface CanonicalFilingProofRow {
  stage: 'intake'; auditRecordId: string; actorId: string | null; resourceType: string;
  proofStorage: string | null; record: NarRecord | null
}
export const CANONICAL_FILING_PROOF_QUERY = `SELECT 'intake' AS stage,id::text AS "auditRecordId",
 user_id AS "actorId",resource_type AS "resourceType",details->>'proofStorage' AS "proofStorage",details->'narRecord' AS record
 FROM public.audit_logs WHERE organization_id=$1 AND resource_id=$2 AND action='nar.decision.proof'
 AND(details->'narRecord'->>'decisionType'='union.grievance.intake.submitted'
 OR details->'narRecord'->>'actionType'='claim:intake') ORDER BY id`

export async function verifiedCanonicalFilingIdentity(rows: CanonicalFilingProofRow[], scope: { organizationId: string; claimId: string }) {
  if (!rows.length) return null
  assert.equal(rows.length, 1, 'ONE_EXACT_CANONICAL_INTAKE_PROOF_REQUIRED')
  const row = rows[0]
  assert.equal(row.proofStorage, 'canonical_append_only_audit_log', 'CANONICAL_FILING_PROOF_STORAGE_REQUIRED')
  const proof = await inspectCanonicalCaseProof(rows, 'intake', scope)
  assert.ok(proof?.state === 'verified' && row.record && row.actorId, 'ACTUAL_CANONICAL_FILING_SEAL_REQUIRED')
  return canonicalFilingProofIdentityShape.parse({
    schema: 'ue.runtime-canonical-filing-proof.v1', ...scope, actorId: row.actorId,
    auditRecordId: proof.auditRecordId, decisionId: proof.decisionId,
    recordSha256: hash(canonicalStringify(row.record)), sealSha256: hash(canonicalStringify(row.record.seal)),
    sealHash: row.record.seal.hash, signatureSha256: hash(row.record.seal.signature), previousHash: row.record.seal.previousHash ?? null,
  })
}

/** Compare the HTTP proof to the actual stored verified record before a fresh
 * restart handoff is written. No raw case payload or signing secret is retained. */
export function requireCommittedFilingProof(raw: unknown, observed: CanonicalFilingProofIdentity | null,
  expected: { organizationId: string; claimId: string; actorId: string }) {
  const body = z.object({ claimId: z.uuid(), filing: z.object({ state: z.literal('committed') }),
    evidence: z.object({ state: z.literal('verified'), decisionId: z.uuid(), resubmissionRequired: z.literal(false) }),
    decision: z.object({ id: z.uuid(), proof: z.object({ auditRecordId: z.uuid(), verified: z.literal(true), hash: sha,
      signature: z.string().min(1), previousHash: sha.optional() }) }),
  }).parse(raw)
  assert.ok(observed, 'ACTUAL_PERSISTED_CANONICAL_FILING_PROOF_REQUIRED')
  const identity = canonicalFilingProofIdentityShape.parse(observed)
  assert.equal(body.claimId, expected.claimId)
  for (const key of ['organizationId', 'claimId', 'actorId'] as const)
    assert.equal(identity[key], expected[key], 'EXACT_CANONICAL_FILING_AUTHORITY_REQUIRED')
  assert.equal(body.decision.id, identity.decisionId, 'EXACT_RETURNED_CANONICAL_DECISION_ID_REQUIRED')
  assert.equal(body.evidence.decisionId, identity.decisionId, 'EXACT_RETURNED_CANONICAL_EVIDENCE_DECISION_ID_REQUIRED')
  assert.equal(body.decision.proof.auditRecordId, identity.auditRecordId, 'EXACT_RETURNED_CANONICAL_AUDIT_ID_REQUIRED')
  assert.equal(body.decision.proof.hash, identity.sealHash, 'EXACT_RETURNED_CANONICAL_SEAL_REQUIRED')
  assert.equal(hash(body.decision.proof.signature), identity.signatureSha256, 'EXACT_RETURNED_CANONICAL_SIGNATURE_REQUIRED')
  assert.equal(body.decision.proof.previousHash ?? null, identity.previousHash, 'EXACT_RETURNED_CANONICAL_PREDECESSOR_REQUIRED')
  return identity
}

export function requireUnchangedFilingProof(observed: CanonicalFilingProofIdentity | null, prior: unknown) {
  const original = canonicalFilingProofIdentityShape.parse(prior)
  assert.deepEqual(observed, original, 'EXACT_VERIFIED_FILING_PROOF_MUST_SURVIVE_RESTART')
  return original
}
