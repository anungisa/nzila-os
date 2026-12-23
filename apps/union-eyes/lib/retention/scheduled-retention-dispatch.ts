import { sql } from 'drizzle-orm'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { databaseResultRows } from '@/lib/db/result-rows'
import { withSystemContext } from '@/lib/db/system-transaction-scope'
import { SCHEDULED_INBOUND_DUE_FUNCTION } from '@/db/auth/scheduled-inbound-expiry-routine'
import type { ScheduledDispositionPlan } from './scheduled-disposition-batch'
import { runScheduledDispositionPlan } from './scheduled-disposition-runtime'

type DueRow = { organization_id: string; source_id: string | null; policy_version_id: string | null; run_id: string | null }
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
    SELECT organization_id::text, source_id::text, policy_version_id::text, run_id::text
    FROM public.${sql.identifier(SCHEDULED_INBOUND_DUE_FUNCTION)}() ORDER BY expires_at NULLS LAST, organization_id, run_id`))
  const due = new Map<string, Entries>(), unreadable: string[] = []
  for (const { organization_id: organizationId, source_id: sourceId, policy_version_id: policyVersionId, run_id: runId } of rows) {
    if (!sourceId || !policyVersionId || !runId) unreadable.push(organizationId)
    else due.set(organizationId, [...due.get(organizationId) ?? [], { organizationId, sourceId, policyVersionId, runId }])
  }
  return { due, unreadable }
}

export async function dispatchAdoptedRetentionPlans(deadline = Date.now() + 240_000) {
  const { due, unreadable } = await withSystemContext(tx => dueRetentionRuns(tx))
  const report = { plans: due.size, attempted: 0, recorded: 0, replayed: 0, disposed: 0, held: 0, deferred: 0,
    failures: unreadable.map(id => ({ scope: `organization:${id}`, reason: 'adopted retention plan cannot be read' })) }
  for (const [organizationId, entries] of due) {
    if (Date.now() >= deadline) { report.deferred++; continue }
    const { results } = await runScheduledDispositionPlan({ schema: 'ue.scheduled-disposition-plan.v1', entries })
    for (const entry of results) {
      report.attempted++
      if (!entry.result) {
        report.failures.push({ scope: `organization:${organizationId}/run:${entry.runId}`, reason: entry.status })
        continue
      }
      report.recorded++
      if (entry.result.replayed) report.replayed++
      else { report.disposed += entry.result.receipt.disposed; report.held += entry.result.receipt.held }
    }
  }
  return report
}
