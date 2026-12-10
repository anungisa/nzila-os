/** Dual mode is only for an explicitly provisioned registry. An invalid value never falls back to legacy settlement. */
export function decisionProofRegistryEnabled(): boolean {
  const mode = process.env.UE_DECISION_PROOF_REGISTRY_MODE
  if (mode === undefined || mode === 'legacy') return false
  if (mode === 'dual') return true
  throw new Error('UE_DECISION_PROOF_REGISTRY_MODE must be legacy or dual')
}
