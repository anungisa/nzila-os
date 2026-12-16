import { sql } from 'drizzle-orm'
import { drizzleExecutor } from '@/lib/authority/store/route-adapter'
import { databaseResultRows } from '@/lib/db/result-rows'
import { withSystemContext, type RLSTx } from '@/lib/db/with-rls-context'
import { getActiveSystemDb } from '@/db/system-context-storage'
import type { SqlExecutor } from '@/lib/authority/store/executor'
import {
  inspectDecisionProofRegistration, inspectLegacyDecisionProofEvidence, processDecisionProofRegistry, readDecisionProofRegistrations,
  readLegacyDecisionProofInventory, readLegacyDecisionProofPage, readOrganizationDecisionProofExitInventory, type PlatformProofOperation,
} from './decision-proof-registry'
import type { PlatformDecisionSettlement } from './platform-decision-obligation'
import { processHistoricalProofCensus } from './historical-proof-census'
import { historicalProofCensusEnabled, proofRecoveryEnabled } from './decision-proof-registry-mode'
import { processDecisionProofRecovery } from './decision-proof-recovery-worker'

const withWorkerTransaction = <T>(work: (executor: SqlExecutor) => Promise<T>): Promise<T> =>
  withSystemContext((tx) => work(drizzleExecutor(tx)))

export async function runGovernedDecisionProofRecovery() {
  if (!proofRecoveryEnabled()) throw new Error('PROOF_RECOVERY_NOT_ENABLED')
  if (getActiveSystemDb()) throw new Error('PROOF_RECOVERY_REQUIRES_OWN_TRANSACTIONS')
  const raw = process.env.UE_DECISION_PROOF_RECOVERY_BATCH ?? '25'
  if (!/^[1-9]\d*$/.test(raw) || Number(raw)>100) throw new Error('UE_DECISION_PROOF_RECOVERY_BATCH must be an integer from 1 to 100')
  const present = await withWorkerTransaction(async tx => (await tx.query<{ present: boolean }>(`SELECT
    to_regclass('public.ue_decision_proof_recovery_inventory') IS NOT NULL
    AND to_regclass('public.ue_decision_proof_recovery_attempts') IS NOT NULL
    AND to_regprocedure('public.ue_decision_proof_recovery_live(uuid)') IS NOT NULL AS present`)).rows[0]?.present)
  if (present !== true) throw new Error('PROOF_RECOVERY_STORAGE_UNAVAILABLE')
  return processDecisionProofRecovery(withWorkerTransaction, Number(raw))
}

export function runRegisteredDecisionProofSettlement(dual: boolean) {
  if (getActiveSystemDb()) throw new Error('UE_DECISION_PROOF_WORKER_REQUIRES_OWN_TRANSACTIONS')
  const raw = process.env.UE_DECISION_PROOF_SETTLEMENT_BATCH ?? '200'
  const max = dual ? 200 : 5000
  if (!/^[1-9]\d*$/.test(raw) || Number(raw) > max) {
    throw new Error(`UE_DECISION_PROOF_SETTLEMENT_BATCH must be an integer from 1 to ${max}`)
  }
  return processDecisionProofRegistry(withWorkerTransaction, Math.min(Number(raw), 200))
}

export function inventoryLegacyDecisionProofs() {
  return withWorkerTransaction(readLegacyDecisionProofInventory)
}

/** No implicit installation, scheduler activation, historical enrollment or signing authority. */
export async function runDurableHistoricalDecisionProofCensus() {
  if (!historicalProofCensusEnabled()) throw new Error('UE_HISTORICAL_PROOF_CENSUS_NOT_ENABLED')
  if (getActiveSystemDb()) throw new Error('UE_HISTORICAL_PROOF_CENSUS_REQUIRES_OWN_TRANSACTIONS')
  const raw = process.env.UE_HISTORICAL_PROOF_CENSUS_BATCH ?? '100'
  if (!/^[1-9]\d*$/.test(raw) || Number(raw) > 200) throw new Error('UE_HISTORICAL_PROOF_CENSUS_BATCH must be an integer from 1 to 200')
  const present = await withWorkerTransaction(async (tx) => (await tx.query<{ present: boolean }>(`SELECT
    to_regclass('public.ue_historical_proof_census_state') IS NOT NULL
    AND to_regclass('public.ue_historical_proof_observations') IS NOT NULL
    AND to_regclass('public.ue_decision_proof_obligations') IS NOT NULL AS present`)).rows[0]?.present)
  if (present !== true) throw new Error('UE_HISTORICAL_PROOF_CENSUS_NOT_INSTALLED')
  return processHistoricalProofCensus(withWorkerTransaction, Number(raw))
}

/** Operator-side readback only. Never expose the source envelopes or hold the application transaction during provider I/O. */
export async function inspectHistoricalDecisionProofPage(
  after: Parameters<typeof readLegacyDecisionProofPage>[1], limit: number,
) {
  if (getActiveSystemDb()) throw new Error('UE_DECISION_PROOF_CENSUS_REQUIRES_OWN_TRANSACTION')
  const page = await withWorkerTransaction((tx) => readLegacyDecisionProofPage(tx, after, limit))
  const observations = []
  for (const row of page.rows) observations.push(await inspectLegacyDecisionProofEvidence(row))
  return { observations, next: page.next }
}

/** Test presence only; actual reads still require the worker's grants and RLS. */
export async function decisionProofRegistryPresentIn(tx: Pick<RLSTx, 'execute'>): Promise<boolean> {
  const [row] = databaseResultRows<{ present: boolean }>(await tx.execute(sql`
    SELECT pg_catalog.to_regclass('public.ue_decision_proof_obligations') IS NOT NULL AS present
  `))
  if (typeof row?.present !== 'boolean') throw new Error('UE_DECISION_PROOF_REGISTRY_PRESENCE_UNKNOWN')
  return row.present
}

export function decisionProofRegistryPresentForWorker() {
  return withSystemContext(decisionProofRegistryPresentIn)
}

/** The caller must first authorize the exit programme in the tenant transaction. This never admits revocation. */
export async function inspectDecisionProofExitInventory(organizationId: string) {
  return withSystemContext(async (tx) => {
    if (!await decisionProofRegistryPresentIn(tx)) return { state: 'registry_unavailable' as const }
    return { state: 'observed' as const,
      ...await readOrganizationDecisionProofExitInventory(drizzleExecutor(tx), organizationId) }
  })
}

/** The caller supplies the canonical organization and the case ID after its own live case admission. */
export async function inspectRegisteredCaseProofs(organizationId: string, claimId: string, operation?: PlatformProofOperation) {
  const rows = await withWorkerTransaction((tx) => readDecisionProofRegistrations(tx, organizationId, claimId, operation))
  const results = new Map<PlatformProofOperation, PlatformDecisionSettlement>()
  for (const row of rows) {
    if (row.organizationId !== organizationId || row.claimId !== claimId || (operation && row.operation !== operation) || results.has(row.operation)) {
      throw new Error('UE_DECISION_PROOF_REGISTRY_SCOPE_MISMATCH')
    }
    results.set(row.operation, await inspectDecisionProofRegistration(row))
  }
  return results
}
