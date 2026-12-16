import { z } from 'zod'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { runScheduledInboundExpiry, scheduledInboundExpiryInput } from './scheduled-inbound-expiry'

/** An explicit bounded dispatch manifest, not an authority assertion or a discovery query.
 * The submitting worker must durably retain these exact run IDs across uncertain outcomes.
 * Admission remains in the existing source/policy/hold SQL routine on every actual execution.
 */
export const scheduledDispositionPlanSchema = z.object({
  schema: z.literal('ue.scheduled-disposition-plan.v1'),
  entries: z.array(scheduledInboundExpiryInput).min(1).max(20),
}).strict().superRefine((plan, context) => {
  const ids = plan.entries.map(entry => entry.runId)
  if (new Set(ids).size !== ids.length) context.addIssue({ code: 'custom', path: ['entries'], message: 'Each dispatch requires a distinct immutable run identity.' })
})
export type ScheduledDispositionPlan = z.input<typeof scheduledDispositionPlanSchema>
type Transaction = <T>(work: (tx: RLSTx) => Promise<T>) => Promise<T>
function databaseCode(error: unknown) {
  let current = error as { code?: unknown; cause?: unknown } | null
  const seen = new Set<unknown>()
  for (let depth = 0; current && depth < 8 && !seen.has(current); depth++) {
    seen.add(current)
    if (current.code === '42501' || current.code === '23514') return 'admission_refused' as const
    current = typeof current.cause === 'object' ? current.cause as typeof current : null
  }
  return 'execution_unconfirmed' as const
}

/** Each transaction must commit before resolving and roll back on every callback failure.
 * One failed scope cannot abort another scope's transaction. Successful replay reads the
 * existing immutable receipt; no new nonce is generated after an uncertain commit.
 * This helper installs no schedule and performs no provider transfer or deletion.
 */
export async function processScheduledDispositionPlan(
  transaction: Transaction, supplied: ScheduledDispositionPlan, signal?: AbortSignal,
  run: typeof runScheduledInboundExpiry = runScheduledInboundExpiry,
) {
  const plan = scheduledDispositionPlanSchema.parse(supplied)
  signal?.throwIfAborted()
  const results = []
  for (const input of plan.entries) {
    signal?.throwIfAborted()
    try {
      const settled = await transaction(tx => run(tx, input, signal))
      // The existing primitive returns null for both inadmissible policy and no due rows.
      // Preserve that uncertainty; never label it a successful empty disposition.
      results.push({ ...input, status: settled === null ? 'not_executed' as const : 'recorded' as const, result: settled })
    } catch (error) {
      signal?.throwIfAborted()
      // Driver messages can include source values/credentials. They are never exposed in worker receipts.
      results.push({ ...input, status: databaseCode(error), result: null })
    }
  }
  return { results, attempted: results.length, maximumPrimaryRowsPerEntry: 100,
    incomplete: results.some(result => result.status !== 'recorded'),
    providerDeletionExecuted: false as const, cryptographicErasure: false as const }
}
