import { drizzleExecutor } from '@/lib/authority/store/route-adapter'
import { withSystemContext } from '@/lib/db/with-rls-context'
import { getActiveSystemDb } from '@/db/system-context-storage'
import type { SqlExecutor } from '@/lib/authority/store/executor'
import {
  inspectDecisionProofRegistration, processDecisionProofRegistry, readDecisionProofRegistrations, readLegacyDecisionProofInventory, type PlatformProofOperation,
} from './decision-proof-registry'
import type { PlatformDecisionSettlement } from './platform-decision-obligation'

const withWorkerTransaction = <T>(work: (executor: SqlExecutor) => Promise<T>): Promise<T> =>
  withSystemContext((tx) => work(drizzleExecutor(tx)))

export function runRegisteredDecisionProofSettlement() {
  if (getActiveSystemDb()) throw new Error('UE_DECISION_PROOF_WORKER_REQUIRES_OWN_TRANSACTIONS')
  const raw = process.env.UE_DECISION_PROOF_SETTLEMENT_BATCH ?? '200'
  if (!/^[1-9]\d*$/.test(raw) || Number(raw) > 200) {
    throw new Error('UE_DECISION_PROOF_SETTLEMENT_BATCH must be an integer from 1 to 200 in dual registry mode')
  }
  return processDecisionProofRegistry(withWorkerTransaction, Number(raw))
}

export function inventoryLegacyDecisionProofs() {
  return withWorkerTransaction(readLegacyDecisionProofInventory)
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
