import { z } from 'zod'

export const PROOF_RECOVERY_POLICY_KEY = 'proof-recovery'
export const PROOF_RECOVERY_SUBJECT = 'decision_proof_recovery'
export const PROOF_RECOVERY_FAILURE_CLASSES = ['transient_provider', 'signing_key_unavailable', 'transient_ledger', 'unknown_exhausted'] as const
export const PROOF_RECOVERY_PURPOSES = ['provider_restored', 'signing_material_restored', 'ledger_restored', 'existing_receipt_reconciliation'] as const
export const proofFailureCode = z.string().regex(/^[A-Z0-9_]{1,96}$/)
const unique = <T>(values: T[]) => new Set(values).size === values.length
const principal = z.string().min(1).max(255).regex(/^[^\s\u0000-\u001f\u007f]+$/)
export const proofRecoveryPolicySchema = z.strictObject({
  schema: z.literal('ue.proof-recovery-policy.v1'),
  organizationId: z.guid(),
  allowedFailureClasses: z.array(z.enum(PROOF_RECOVERY_FAILURE_CLASSES)).min(1).max(4).refine(unique),
  maxRecoveryGenerations: z.number().int().min(1).max(3),
  maxAttemptsPerRecovery: z.number().int().min(1).max(12),
  authorizationMinutes: z.number().int().min(1).max(1440),
  approverIds: z.array(principal).min(2).max(10).refine(unique),
})
export type ProofRecoveryPolicy = z.infer<typeof proofRecoveryPolicySchema>

export const proofRecoveryRequestBody = z.strictObject({
  operationId: z.guid(),
  envelopeDigest: z.string().regex(/^[a-f0-9]{64}$/),
  baseGeneration: z.number().int().min(0).max(3),
  expectedFailureCode: proofFailureCode,
  policyVersionId: z.guid(),
  purpose: z.enum(PROOF_RECOVERY_PURPOSES),
  // An opaque evidence reference. No provider query strings, bearer values or raw error/payload text.
  evidenceReference: z.string().min(3).max(500).regex(/^[A-Za-z0-9][A-Za-z0-9._:/#=-]*$/),
})
export type ProofRecoveryInput = z.infer<typeof proofRecoveryRequestBody>
export type ProofRecoveryMode = 'resettle' | 'verify_existing'
export type ProofFailureClassification = {
  classification: typeof PROOF_RECOVERY_FAILURE_CLASSES[number] | 'authentication_authority_failure' | 'immutable_envelope_conflict'
    | 'provider_object_mismatch' | 'historical_authenticity_failure' | 'permanent_or_prohibited'
  eligible: boolean
  mode: ProofRecoveryMode | null
  requiredPurpose: typeof PROOF_RECOVERY_PURPOSES[number] | null
}

/** A generic exhausted budget is not evidence of a transient failure. It may admit
 * verification of an already existing receipt, never another signature/provider write.
 */
export function classifyProofFailure(code: string | null): ProofFailureClassification {
  const parsed = proofFailureCode.safeParse(code)
  const failure = parsed.success ? parsed.data : ''
  const core = failure.replace(/_RETRY_EXHAUSTED$/, '')
  if (core === 'PROVIDER_OBJECT_UNAVAILABLE') return { classification: 'transient_provider', eligible: true, mode: 'resettle', requiredPurpose: 'provider_restored' }
  if (['LEDGER_SIGNING_KEY_UNAVAILABLE', 'HISTORICAL_SIGNING_KEY_UNAVAILABLE'].includes(core)) {
    return { classification: 'signing_key_unavailable', eligible: true, mode: 'resettle', requiredPurpose: 'signing_material_restored' }
  }
  if (core === 'LEDGER_READ_UNAVAILABLE') return { classification: 'transient_ledger', eligible: true, mode: 'resettle', requiredPurpose: 'ledger_restored' }
  if (['PROOF_RETRY_EXHAUSTED', 'PROOF_PENDING_RETRY_EXHAUSTED', 'LEASE_RETRY_EXHAUSTED'].includes(failure)) {
    return { classification: 'unknown_exhausted', eligible: true, mode: 'verify_existing', requiredPurpose: 'existing_receipt_reconciliation' }
  }
  const classification = /LEGACY_OBLIGATION|UNAUTHENTICATED_METADATA|HISTORICAL_AUTHENTICITY/.test(failure) ? 'historical_authenticity_failure'
    : /AUTHENTICAT|SIGNING_LEASE|SIGNING_BINDING|AUTHORITY|COMMITTED_LEASE/.test(failure) ? 'authentication_authority_failure'
      : /PROVIDER_OBJECT_|NAR_IMMUTABLE_STORAGE_/.test(failure) ? 'provider_object_mismatch'
        : /ENVELOPE_|OBLIGATION_BINDING|LEDGER_RECORD_CONFLICT|NAR_CHAIN|RECEIPT_INVALID/.test(failure) ? 'immutable_envelope_conflict'
          : 'permanent_or_prohibited'
  return { classification, eligible: false, mode: null, requiredPurpose: null }
}
