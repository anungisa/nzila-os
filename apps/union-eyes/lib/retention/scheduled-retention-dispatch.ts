import { sql } from 'drizzle-orm'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { databaseResultRows } from '@/lib/db/result-rows'
import { withSystemContext } from '@/lib/db/system-transaction-scope'
import { SCHEDULED_INBOUND_DUE_FUNCTION } from '@/db/auth/scheduled-inbound-expiry-routine'
import type { ScheduledDispositionPlan } from './scheduled-disposition-batch'
import { runScheduledDispositionPlan } from './scheduled-disposition-runtime'

type DueRow = { organization_id: string; source_id: string | null; policy_version_id: string | null; run_id: string | null; lapsed: boolean }
type Entries = ScheduledDispositionPlan['entries']

/**
 * The scheduled caller for retention plans that organizations have adopted (AFP-10).
 *
 * It finds work and decides nothing. The system role cannot read a plan; the database returns only the approved run
 * identities that are due, and the run routine re-reads plan, independent approval, content hash, window, policy version
 * and legal holds under the organization fence for every entry. A repeated tick returns the first receipt and disposes of
 * nothing new. An organization that has adopted no plan has no scheduled disposition.
 */
export async function dueRetentionRuns(tx: Pick<RLSTx, 'execute'>) {
  // The plan that lapses first goes first, so a short tick never starves the most urgent one.
  const rows = databaseResultRows<DueRow>(await tx.execute(sql`
    SELECT organization_id::text, source_id::text, policy_version_id::text, run_id::text, lapsed
    FROM public.${sql.identifier(SCHEDULED_INBOUND_DUE_FUNCTION)}() ORDER BY expires_at NULLS LAST, organization_id, run_id`))
  const due = new Map<string, Entries>(), unreadable: string[] = [], lapsed: { organizationId: string; runId: string }[] = []
  for (const { organization_id: organizationId, source_id: sourceId, policy_version_id: policyVersionId, run_id: runId, lapsed: missed } of rows) {
    if (!sourceId || !policyVersionId || !runId) unreadable.push(organizationId)
    else if (missed) lapsed.push({ organizationId, runId })
    else due.set(organizationId, [...due.get(organizationId) ?? [], { organizationId, sourceId, policyVersionId, runId }])
  }
  return { due, unreadable, lapsed }
}

/**
 * Success means every approved run was reached inside its window and left nothing behind that it was free to dispose of.
 * Anything else is a failure the operator sees: a window that lapses with work left over must not leave a row of green
 * ticks behind it. Records under a legal hold are kept on purpose, so they are listed and are not a failure.
 */
export async function dispatchAdoptedRetentionPlans(deadline = Date.now() + 240_000) {
  const { due, unreadable, lapsed } = await withSystemContext(tx => dueRetentionRuns(tx))
  const report = { plans: due.size, attempted: 0, recorded: 0, replayed: 0, disposed: 0, held: 0, deferred: 0, onHold: [] as string[],
    failures: [...unreadable.map(id => ({ scope: `organization:${id}`, reason: 'adopted retention plan cannot be read' })),
      ...lapsed.map(run => ({ scope: `organization:${run.organizationId}/run:${run.runId}`, reason: 'its window closed with due records left; a new plan must be adopted' }))] }
  for (const [organizationId, entries] of due) {
    // A run disposes of one bounded page, once, and says whether anything it found due is still there. The newest one decides.
    const latest = new Map<string, { runAt: number; remaining: boolean; onHold: boolean }>()
    for (const entry of entries) {
      const scope = `organization:${organizationId}/run:${entry.runId}`
      if (Date.now() >= deadline) {
        report.deferred++
        report.failures.push({ scope, reason: 'not reached before the time limit' })
        continue
      }
      report.attempted++
      // One run per call: a plan the dispatcher refuses cannot stop the organizations after it.
      const settled = await runScheduledDispositionPlan({ schema: 'ue.scheduled-disposition-plan.v1', entries: [entry] })
        .then(({ results }) => results[0], () => null)
      if (!settled?.result) {
        report.failures.push({ scope, reason: settled?.status ?? 'plan_refused' })
        continue
      }
      const { replayed, receipt, dueRemaining, onHold } = settled.result
      report.recorded++
      if (replayed) report.replayed++
      else { report.disposed += receipt.disposed; report.held += receipt.held }
      const runAt = Date.parse(receipt.runAt)
      if (runAt >= (latest.get(entry.sourceId)?.runAt ?? -Infinity)) latest.set(entry.sourceId, { runAt, remaining: dueRemaining, onHold })
    }
    for (const [sourceId, { remaining, onHold }] of latest) if (remaining) {
      const scope = `organization:${organizationId}/source:${sourceId}`
      if (onHold) report.onHold.push(scope)
      else report.failures.push({ scope, reason: 'the approved runs left due records behind' })
    }
  }
  return report
}
