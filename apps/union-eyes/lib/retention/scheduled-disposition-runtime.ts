import { currentStateContextEnabled } from '@/lib/auth/canonical-bootstrap'
import { getActiveSystemDb } from '@/db/system-context-storage'
import { withSystemContext } from '@/lib/db/system-transaction-scope'
import { processScheduledDispositionPlan, type ScheduledDispositionPlan } from './scheduled-disposition-batch'

/** Explicit worker entry only. No scheduler is registered or activated here. */
export function runScheduledDispositionPlan(plan: ScheduledDispositionPlan, signal?: AbortSignal) {
  if (!currentStateContextEnabled()) throw new Error('UE_SCHEDULED_DISPOSITION_CANONICAL_REQUIRED')
  if (getActiveSystemDb()) throw new Error('UE_SCHEDULED_DISPOSITION_OWN_TRANSACTIONS_REQUIRED')
  return processScheduledDispositionPlan(work => withSystemContext(tx => work(tx)), plan, signal)
}
