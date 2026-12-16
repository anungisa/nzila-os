import { sql } from 'drizzle-orm'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { databaseResultRows } from '@/lib/db/result-rows'
import { drizzleExecutor } from '@/lib/authority/store/route-adapter'
import { instrumentContentHash, readInstrumentHistory } from '@/lib/authority/store/governance-instruments'
import { loadIssuanceApproval } from '@/lib/authority/store/facts'
import { requireOperationalAdministrator } from '@/lib/operations/control-authority'
import type { OperationalActor } from '@/lib/operations/control-contract'
import { processScheduledDispositionPlan } from './scheduled-disposition-batch'
import { RETENTION_EXECUTION_PLAN_KEY, retentionExecutionPlanSchema, retentionExecutionIdentitySchema, type RetentionExecutionIdentity } from './retention-execution-plan-contract'

export async function readRetentionExecutionPlan(tx: RLSTx, actor: OperationalActor) {
  await requireOperationalAdministrator(tx, actor)
  const exec = drizzleExecutor(tx)
  const history = await readInstrumentHistory(exec, { organizationId: actor.organizationId, kind: 'policy', key: RETENTION_EXECUTION_PLAN_KEY })
  const version = history.current
  const unavailable = { state: 'adoption_required' as const, plan: null }
  if (!version?.approvalRequestId || !version.approvedBy || version.approvedBy === version.authoredBy) return unavailable
  const parsed = retentionExecutionPlanSchema.safeParse(version.content)
  if (!parsed.success || parsed.data.organizationId !== actor.organizationId || instrumentContentHash(version.content) !== version.contentSha256) return unavailable
  const approval = await loadIssuanceApproval(exec, actor.organizationId, version.approvalRequestId)
  if (!approval || approval.status !== 'satisfied' || approval.subjectType !== 'instrument_version' || approval.subjectId !== version.id ||
    !approval.approvingLines.includes(version.approvedBy) || approval.approvingLines.includes(version.authoredBy)) return unavailable
  const [clock] = databaseResultRows<{ now: string }>(await tx.execute(sql`SELECT clock_timestamp()::text AS now`))
  const now = Date.parse(clock?.now ?? '')
  if (!Number.isFinite(now)) throw new Error('UE_RETENTION_PLAN_CLOCK_UNAVAILABLE')
  const window = now < Date.parse(parsed.data.notBefore) ? 'not_yet_effective' as const
    : now >= Date.parse(parsed.data.expiresAt) ? 'expired' as const : 'effective' as const
  return { state: 'adopted' as const, plan: parsed.data, version: { id: version.id, number: version.version, digest: version.contentSha256 }, window }
}

type Transaction = <T>(work: (tx: RLSTx) => Promise<T>) => Promise<T>
/** Tenant-scoped execution component, not a cross-organization scheduler or an activation path.
 * Run IDs originate solely in the adopted immutable instrument. Every entry re-reads the exact
 * current plan, independent approval, actor authority and database time; retries use the same
 * stored identities and the existing SQL disposition receipts. A superseding plan requires a
 * new caller-bound version/digest; no fallback or fresh run ID is manufactured.
 *
 * The separate transaction ports expose the remaining native admission boundary explicitly:
 * a production adapter requires a qualified database fence covering plan/authority changes
 * between tenant admission and SYSTEM execution. This module installs/enables no such adapter.
 */
export async function executeGovernedRetentionPlan(
  tenantTransaction: Transaction, systemTransaction: Transaction, actor: OperationalActor,
  supplied: RetentionExecutionIdentity, signal?: AbortSignal,
  dispatch: typeof processScheduledDispositionPlan = processScheduledDispositionPlan,
) {
  const expected = retentionExecutionIdentitySchema.parse(supplied)
  const load = () => tenantTransaction(tx => readRetentionExecutionPlan(tx, actor))
  const assertCurrent = (value: Awaited<ReturnType<typeof readRetentionExecutionPlan>>) => {
    if (value.state !== 'adopted' || value.version.id !== expected.versionId || value.version.digest !== expected.contentDigest || value.window !== 'effective')
      throw new Error('UE_RETENTION_EXECUTION_PLAN_NOT_CURRENT')
    return value
  }
  signal?.throwIfAborted()
  const admitted = assertCurrent(await load())
  const results = []
  for (const entry of admitted.plan.entries) {
    signal?.throwIfAborted()
    const current = assertCurrent(await load())
    if (current.plan.entries.findIndex(item => item.runId === entry.runId && item.organizationId === entry.organizationId && item.sourceId === entry.sourceId && item.policyVersionId === entry.policyVersionId) < 0)
      throw new Error('UE_RETENTION_EXECUTION_PLAN_SCOPE_CHANGED')
    const dispatched = await dispatch(systemTransaction, { schema: 'ue.scheduled-disposition-plan.v1', entries: [entry] }, signal)
    results.push(...dispatched.results)
  }
  return { planVersionId: expected.versionId, planDigest: expected.contentDigest, results,
    incomplete: results.some(result => result.status !== 'recorded'), automaticScheduleActivated: false as const }
}
