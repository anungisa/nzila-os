import { createHash, randomUUID } from 'node:crypto'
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
      ? sql`SELECT count(*)::int AS eligible, count(*) FILTER (WHERE ${legalHoldSql(sql`${organizationId}::uuid`, 'import_held_source', sql`batch_id`)})::int AS held
          FROM public.ue_ingestion_reconciliation_items WHERE organization_id = ${organizationId}::uuid AND state = 'resolved' AND source_expired_at IS NULL
            AND resolved_at <= clock_timestamp() - make_interval(days => ${r.retainDays})`
      : sql`SELECT count(*)::int AS eligible, count(*) FILTER (WHERE ${legalHoldSql(sql`${organizationId}::uuid`, 'inbound_payload', sql`source_id`)})::int AS held
          FROM public.ue_integration_inbound_deliveries WHERE organization_id = ${organizationId}::uuid AND status = 'executed' AND payload_expired_at IS NULL
            AND executed_at <= clock_timestamp() - make_interval(days => ${r.retainDays})`))
    if (!count || !Number.isSafeInteger(count.eligible) || !Number.isSafeInteger(count.held)
      || count.eligible < 0 || count.held < 0 || count.held > count.eligible) throw new Error('UE_RETENTION_DUE_COUNT_UNAVAILABLE')
    out.push({ ...r, eligible: count.eligible, held: count.held })
  }
  return out
}

export async function runRetention(tx: RLSTx, actor: { organizationId: string; userId: string }, input: { operationId?: string } = {}) {
  const operationId = input.operationId ?? randomUUID()
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(operationId)) throw new Error('UE_RETENTION_OPERATION_ID_REQUIRED')
  const receiptId = (dataClass: string) => { const value = createHash('sha256').update(JSON.stringify(['ue.retention.batch.v1', actor.organizationId, operationId.toLowerCase(), dataClass])).digest('hex'); return `${value.slice(0,8)}-${value.slice(8,12)}-8${value.slice(13,16)}-8${value.slice(17,20)}-${value.slice(20,32)}` }
  await lockRetentionDecision(tx, actor.organizationId)
  const due = await resolveRetention(tx, actor.organizationId)
  const receipts = []
  const recorded = rows<{ id: string; data_class: string; policy_source: string; retain_days: number; eligible: number; disposed: number; held: number; run_by: string }>(await tx.execute(sql`
    SELECT id::text,data_class,policy_source,retain_days,eligible,disposed,held,run_by FROM public.ue_retention_dispositions
    WHERE organization_id=${actor.organizationId}::uuid AND id IN (${sql.join(due.map(d=>sql`${receiptId(d.dataClass)}::uuid`),sql`,`)})`))
  if (recorded.length) {
    if (recorded.length !== due.length || recorded.some(row=>row.run_by!==actor.userId || receiptId(row.data_class)!==row.id)) throw new Error('UE_RETENTION_BATCH_IDENTITY_CONFLICT')
    return { operationId, receipts: due.map(d=>recorded.find(row=>row.data_class===d.dataClass)!).map(row=>({id:row.id,dataClass:row.data_class,policySource:row.policy_source,retainDays:row.retain_days,eligible:row.eligible,disposed:row.disposed,held:row.held})),
      disposition:'expire' as const, cryptographicErasure:false as const,maximumPrimaryRowsPerClass:100,fullPopulationReconciled:false as const,requiresNextBatch:recorded.some(row=>row.eligible===100 && row.disposed>0),replayed:true }
  }
  for (const d of due) {
    const [count] = rows<{ eligible: number; held: number; disposed: number }>(await tx.execute(sql`
      WITH eligible AS MATERIALIZED (${d.dataClass === 'import_held_source'
        ? sql`SELECT id, ${legalHoldSql(sql`${actor.organizationId}::uuid`, 'import_held_source', sql`batch_id`)} AS held
            FROM public.ue_ingestion_reconciliation_items
            WHERE organization_id = ${actor.organizationId}::uuid AND state = 'resolved' AND source_expired_at IS NULL
              AND resolved_at <= statement_timestamp() - make_interval(days => ${d.retainDays}) ORDER BY held,id LIMIT 100 FOR UPDATE`
        : sql`SELECT id, ${legalHoldSql(sql`${actor.organizationId}::uuid`, 'inbound_payload', sql`source_id`)} AS held
            FROM public.ue_integration_inbound_deliveries
            WHERE organization_id = ${actor.organizationId}::uuid AND status = 'executed' AND payload_expired_at IS NULL
              AND executed_at <= statement_timestamp() - make_interval(days => ${d.retainDays}) ORDER BY held,id LIMIT 100 FOR UPDATE`}),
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
      INSERT INTO public.ue_retention_dispositions (id, organization_id, data_class, policy_source, retain_days, eligible, disposed, held, run_by)
      VALUES (${receiptId(d.dataClass)}::uuid, ${actor.organizationId}::uuid, ${d.dataClass}, ${d.source}, ${d.retainDays}, ${count.eligible}, ${count.disposed}, ${count.held}, ${actor.userId})
      RETURNING id::text`))
    receipts.push({ id: receipt.id, dataClass: d.dataClass, policySource: d.source, retainDays: d.retainDays, ...count })
  }
  await persistAtomicAudit(tx, {
    organizationId: actor.organizationId, userId: actor.userId, action: 'retention.run', resourceType: 'ue_retention_dispositions',
    resourceId: receipts[0]?.id ?? null, details: { operationId, maximumPrimaryRowsPerClass:100, receipts: receipts.map(({ id: _id, ...r }) => r) },
  })
  return { operationId, replayed:false, receipts, disposition: 'expire', cryptographicErasure: false, maximumPrimaryRowsPerClass: 100,
    fullPopulationReconciled: false as const, requiresNextBatch: receipts.some(receipt => receipt.eligible === 100 && receipt.disposed > 0) }
}
