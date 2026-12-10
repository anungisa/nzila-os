import type { StorageAuthorityEntry } from './types'

export const DECISION_PROOF_OBLIGATION_TABLE = 'ue_decision_proof_obligations'
export const DECISION_PROOF_OBLIGATION_COLUMNS = {
  runtimeInsert: ['decision_id', 'organization_id', 'claim_id', 'operation', 'actor_id', 'envelope', 'envelope_sha256'],
  systemSelect: [
    'decision_id', 'organization_id', 'claim_id', 'operation', 'actor_id', 'envelope', 'envelope_sha256',
    'status', 'attempts', 'lease_id', 'lease_expires_at', 'next_attempt_at', 'created_at', 'audit_record_id',
  ],
  systemUpdate: ['status', 'attempts', 'lease_id', 'lease_expires_at', 'next_attempt_at', 'finished_at', 'audit_record_id', 'failure_code'],
} as const

export const decisionProofObligationEntry: StorageAuthorityEntry = {
  table: DECISION_PROOF_OBLIGATION_TABLE,
  classification: 'TENANT_RLS_REQUIRED',
  reason: 'CR-19/22 (platform 0130): a verified tenant session may only enroll a proof for its actor, organization and same-transaction case operation. The settlement worker reads the bound proof and updates only its guarded lease lifecycle. No tenant read, whole-table grant, or historical metadata enrollment.',
  supportingCapability: ['lib/audit/decision-proof-registry.ts', 'lib/audit/decision-proof-registry-runtime.ts'],
  // Generic grant producers must never turn a column capability into a whole-table grant.
  requiredRuntimePrivileges: [],
  requiredSystemPrivileges: [],
  invocationAuthority: 'MIXED',
  dbExecutionPrincipal: 'MIXED',
  reviewPriority: 'NONE',
}
