/** Dual mode is only for an explicitly provisioned registry. An invalid value never falls back to legacy settlement. */
export function decisionProofRegistryEnabled(): boolean {
  const mode = process.env.UE_DECISION_PROOF_REGISTRY_MODE
  if (mode === undefined || mode === 'legacy') return false
  if (mode === 'dual') return true
  throw new Error('UE_DECISION_PROOF_REGISTRY_MODE must be legacy or dual')
}

/** Explicit provisioning is required. Invalid configuration cannot fall back to a legacy scan. */
export function historicalProofCensusEnabled(): boolean {
  const value = process.env.UE_HISTORICAL_PROOF_CENSUS_ENABLED
  if (value === undefined || value === 'false') return false
  if (value === 'true') return true
  throw new Error('UE_HISTORICAL_PROOF_CENSUS_ENABLED must be true or false')
}

/** Recovery is independently provisioned; source presence never activates settlement. */
export function proofRecoveryEnabled(): boolean {
  const value = process.env.UE_DECISION_PROOF_RECOVERY_ENABLED
  if (value === undefined || value === 'false') return false
  if (value === 'true') return true
  throw new Error('UE_DECISION_PROOF_RECOVERY_ENABLED must be true or false')
}

/** Durable V2 settlement requires separately applied platform custody storage and governed credentials. */
export function preparedNarSettlementEnabled(): boolean {
  const value = process.env.UE_NAR_PREPARED_SETTLEMENT_ENABLED
  if (value === undefined || value === 'false') return false
  if (value === 'true') return true
  throw new Error('UE_NAR_PREPARED_SETTLEMENT_ENABLED must be true or false')
}
