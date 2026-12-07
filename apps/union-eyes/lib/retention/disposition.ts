/**
 * One retention run for an organization (AFP-10): for each data class with a disposition, the records past the period in force
 * (the adopted policy, never below the product floor) are disposed unless a legal hold covers them, and the run is recorded as a
 * receipt (policy applied, eligible, disposed, held) with its atomic audit. The storage guards refuse any disposal a hold covers
 * or that is not yet due, whoever writes, so this is a convenience over the rule rather than the rule itself.
 * Expiry is not deletion or cryptographic erasure (see data-classes.ts).
 */
import { sql } from 'drizzle-orm'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { persistAtomicAudit } from '@/lib/audit/atomic-audit'
import { resolveRetention, type ResolvedRetention } from './policy'
import { legalHoldSql } from './sql'

const rows = <T>(value: unknown): T[] => (Array.isArray(value) ? value : (value as { rows: T[] }).rows) as T[]

export const EXPIRED_HELD_SOURCE = 'expired:retention-v1'

/** Due and held counts per class, without disposing of anything. */
export async function retentionDue(tx: RLSTx, organizationId: string): Promise<Array<ResolvedRetention & { eligible: number; held: number }>> {
  const resolved = await resolveRetention(tx, organizationId)
  const out = []
  for (const r of resolved) {
    const [count] = rows<{ eligible: number; held: number }>(await tx.execute(r.dataClass === 'import_held_source'
      ? sql`SELECT count(*)::int AS eligible, count(*) FILTER (WHERE ${legalHoldSql(sql`organization_id`, 'import_held_source', sql`batch_id`)})::int AS held
          FROM public.ue_ingestion_reconciliation_items WHERE organization_id = ${organizationId}::uuid AND state = 'resolved' AND source_expired_at IS NULL
            AND resolved_at <= clock_timestamp() - make_interval(days => ${r.retainDays})`
      : sql`SELECT count(*)::int AS eligible, count(*) FILTER (WHERE ${legalHoldSql(sql`organization_id`, 'inbound_payload', sql`source_id`)})::int AS held
          FROM public.ue_integration_inbound_deliveries WHERE organization_id = ${organizationId}::uuid AND status = 'executed' AND payload_expired_at IS NULL
            AND executed_at <= clock_timestamp() - make_interval(days => ${r.retainDays})`))
    out.push({ ...r, eligible: count?.eligible ?? 0, held: count?.held ?? 0 })
  }
  return out
}

export async function runRetention(tx: RLSTx, actor: { organizationId: string; userId: string }) {
  const due = await retentionDue(tx, actor.organizationId)
  const receipts = []
  for (const d of due) {
    const disposed = rows<{ id: string }>(await tx.execute(d.dataClass === 'import_held_source'
      ? sql`UPDATE public.ue_ingestion_reconciliation_items
          SET source_ciphertext = ${EXPIRED_HELD_SOURCE}, source_expired_at = clock_timestamp(), source_expired_by = ${actor.userId}
          WHERE organization_id = ${actor.organizationId}::uuid AND state = 'resolved' AND source_expired_at IS NULL
            AND resolved_at <= clock_timestamp() - make_interval(days => ${d.retainDays})
            AND NOT ${legalHoldSql(sql`organization_id`, 'import_held_source', sql`batch_id`)}
          RETURNING id::text`
      : sql`UPDATE public.ue_integration_inbound_deliveries
          SET payload = '{}'::jsonb, payload_expired_at = clock_timestamp(), payload_expired_by = ${actor.userId}
          WHERE organization_id = ${actor.organizationId}::uuid AND status = 'executed' AND payload_expired_at IS NULL
            AND executed_at <= clock_timestamp() - make_interval(days => ${d.retainDays})
            AND NOT ${legalHoldSql(sql`organization_id`, 'inbound_payload', sql`source_id`)}
          RETURNING id::text`)).length
    const [receipt] = rows<{ id: string }>(await tx.execute(sql`
      INSERT INTO public.ue_retention_dispositions (organization_id, data_class, policy_source, retain_days, eligible, disposed, held, run_by)
      VALUES (${actor.organizationId}::uuid, ${d.dataClass}, ${d.source}, ${d.retainDays}, ${d.eligible}, ${disposed}, ${d.held}, ${actor.userId})
      RETURNING id::text`))
    receipts.push({ id: receipt.id, dataClass: d.dataClass, policySource: d.source, retainDays: d.retainDays, eligible: d.eligible, disposed, held: d.held })
  }
  await persistAtomicAudit(tx, {
    organizationId: actor.organizationId, userId: actor.userId, action: 'retention.run', resourceType: 'ue_retention_dispositions',
    resourceId: receipts[0]?.id ?? null, details: { receipts: receipts.map(({ id: _id, ...r }) => r) },
  })
  return { receipts, disposition: 'expire', cryptographicErasure: false }
}
