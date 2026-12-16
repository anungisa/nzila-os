import type { StorageAuthorityEntry } from './types'

export const decisionProofRecoveryEntries: StorageAuthorityEntry[] = [
  'ue_decision_proof_recovery_requests','ue_decision_proof_recovery_attempts','ue_decision_proof_attempt_events',
].map(table => ({
  table, classification: 'TENANT_RLS_REQUIRED',
  reason: 'CR-25 prospective0133: verified organization session plus accepted exact-obligation recover_proof authority reads bounded metadata and proposes an immutable kernel-reviewed recovery. Each admitted generation has its own finite guarded lease budget; original producer/terminal row and all history remain unchanged. Exact column grants/policies come from the source-owned recovery programme, not generic table grants; system has no kernel mutation or tenant enrollment authority.',
  supportingCapability: ['lib/audit/decision-proof-recovery.ts','lib/audit/decision-proof-recovery-worker.ts'],
  requiredRuntimePrivileges: [], requiredSystemPrivileges: [], invocationAuthority: 'MIXED', dbExecutionPrincipal: 'MIXED', reviewPriority: 'NONE',
}))
