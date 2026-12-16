import type { StorageAuthorityEntry } from './types'

/** Worker observations have no enrollment/signing or tenant-facing read authority. */
const stores: Pick<StorageAuthorityEntry, 'table' | 'requiredSystemPrivileges'>[] = [
  { table: 'ue_historical_proof_census_state', requiredSystemPrivileges: ['SELECT', 'INSERT', 'UPDATE'] },
  { table: 'ue_historical_proof_observations', requiredSystemPrivileges: ['SELECT', 'INSERT'] },
]
export const historicalProofCensusEntries: StorageAuthorityEntry[] = stores.map(({ table, requiredSystemPrivileges }) => ({
  table,
  classification: 'SYSTEM_ONLY',
  reason: 'CR-24 prospective platform 0132: guarded age-independent census progress and append-only redacted observations. Worker-only; no source envelopes, tenant grant, original authorization, signing admission, historical enrollment or terminal recovery authority. Requires canonical source regeneration and native qualification before explicit activation.',
  supportingCapability: ['lib/audit/historical-proof-census.ts', 'lib/audit/decision-proof-registry-runtime.ts'],
  requiredRuntimePrivileges: [],
  requiredSystemPrivileges,
  invocationAuthority: 'WORKER', dbExecutionPrincipal: 'SYSTEM_RUNTIME', reviewPriority: 'NONE',
}))
