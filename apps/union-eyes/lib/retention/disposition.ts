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
import { legalHoldSql, lockRetentionDecision } from './sql'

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
    if (!count || !Number.isSafeInteger(count.eligible) || !Number.isSafeInteger(count.held)
      || count.eligible < 0 || count.held < 0 || count.held > count.eligible) throw new Error('UE_RETENTION_DUE_COUNT_UNAVAILABLE')
    out.push({ ...r, eligible: count.eligible, held: count.held })
  }
  return out
}

export async function runRetention(tx: RLSTx, actor: { organizationId: string; userId: string }) {
  await lockRetentionDecision(tx, actor.organizationId)
  const due = await resolveRetention(tx, actor.organizationId)
  const receipts = []
  for (const d of due) {
    const [count] = rows<{ eligible: number; held: number; disposed: number }>(await tx.execute(sql`
      WITH eligible AS MATERIALIZED (${d.dataClass === 'import_held_source'
        ? sql`SELECT id, ${legalHoldSql(sql`organization_id`, 'import_held_source', sql`batch_id`)} AS held
            FROM public.ue_ingestion_reconciliation_items
            WHERE organization_id = ${actor.organizationId}::uuid AND state = 'resolved' AND source_expired_at IS NULL
              AND resolved_at <= statement_timestamp() - make_interval(days => ${d.retainDays}) ORDER BY id FOR UPDATE`
        : sql`SELECT id, ${legalHoldSql(sql`organization_id`, 'inbound_payload', sql`source_id`)} AS held
            FROM public.ue_integration_inbound_deliveries
            WHERE organization_id = ${actor.organizationId}::uuid AND status = 'executed' AND payload_expired_at IS NULL
              AND executed_at <= statement_timestamp() - make_interval(days => ${d.retainDays}) ORDER BY id FOR UPDATE`}),
      disposed AS (${d.dataClass === 'import_held_source'
        ? sql`UPDATE public.ue_ingestion_reconciliation_items AS source
            SET source_ciphertext = ${EXPIRED_HELD_SOURCE}, source_expired_at = statement_timestamp(), source_expired_by = ${actor.userId}
            FROM eligible WHERE source.id = eligible.id AND NOT eligible.held AND source.organization_id = ${actor.organizationId}::uuid
            RETURNING source.id`
        : sql`UPDATE public.ue_integration_inbound_deliveries AS source
            SET payload = '{}'::jsonb, payload_expired_at = statement_timestamp(), payload_expired_by = ${actor.userId}
            FROM eligible WHERE source.id = eligible.id AND NOT eligible.held AND source.organization_id = ${actor.organizationId}::uuid
            RETURNING source.id`})
      SELECT count(*)::int AS eligible, count(*) FILTER (WHERE held)::int AS held,
        (SELECT count(*)::int FROM disposed) AS disposed FROM eligible`))
    if (!count || count.eligible !== count.held + count.disposed) throw new Error('UE_RETENTION_RECEIPT_COUNT_MISMATCH')
    const [receipt] = rows<{ id: string }>(await tx.execute(sql`
      INSERT INTO public.ue_retention_dispositions (organization_id, data_class, policy_source, retain_days, eligible, disposed, held, run_by)
      VALUES (${actor.organizationId}::uuid, ${d.dataClass}, ${d.source}, ${d.retainDays}, ${count.eligible}, ${count.disposed}, ${count.held}, ${actor.userId})
      RETURNING id::text`))
    receipts.push({ id: receipt.id, dataClass: d.dataClass, policySource: d.source, retainDays: d.retainDays, ...count })
  }
  await persistAtomicAudit(tx, {
    organizationId: actor.organizationId, userId: actor.userId, action: 'retention.run', resourceType: 'ue_retention_dispositions',
    resourceId: receipts[0]?.id ?? null, details: { receipts: receipts.map(({ id: _id, ...r }) => r) },
  })
  return { receipts, disposition: 'expire', cryptographicErasure: false }
}
