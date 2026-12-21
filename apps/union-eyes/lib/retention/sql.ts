/**
 * The retention predicates as SQL fragments, identical to what the storage guards read (platform 0128): the period in force for a
 * data class (the organization's latest approved policy/retention instrument, never below the floor) and whether a live legal hold
 * covers a record. Application queries use these so that what a run selects is exactly what the guards then admit.
 */
import { sql, type SQL } from 'drizzle-orm'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { RETENTION_DECISION_LOCK_PREFIX, RETENTION_READ_COMMITTED_REQUIRED_SQL } from '@/db/auth/retention-decision-fence'

/** Provider effects cannot use a fixed snapshot established before the hold fence. */
export async function requireReadCommittedRetention(tx: Pick<RLSTx, 'execute'>): Promise<void> {
  await tx.execute(sql.raw(`DO $retention_isolation$ BEGIN ${RETENTION_READ_COMMITTED_REQUIRED_SQL} END; $retention_isolation$;`))
}

/** Serialize application holds and expiry so a hold cannot commit between admission and disposition. */
export async function lockRetentionDecision(tx: Pick<RLSTx, 'execute'>, organizationId: string): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${RETENTION_DECISION_LOCK_PREFIX} || ${organizationId}::uuid::text, 0))`)
}

export function retentionDaysSql(organizationColumn: SQL, dataClass: string, floorDays: number): SQL {
  return sql`greatest(${floorDays}::int, coalesce((SELECT CASE WHEN jsonb_typeof(v.content->'classes'->${dataClass}->'retainDays') = 'number'
      THEN (v.content->'classes'->${dataClass}->>'retainDays')::integer END FROM public.ue_governance_instrument_versions v
      WHERE v.organization_id = ${organizationColumn} AND v.instrument_kind = 'policy' AND v.instrument_key = 'retention'
        AND v.approved_at IS NOT NULL AND v.content->>'schema' = 'ue.retention.v1' ORDER BY v.version DESC LIMIT 1), ${floorDays}::int))`
}

export function legalHoldSql(organizationColumn: SQL, dataClass: string, resourceColumn: SQL | null): SQL {
  return sql`EXISTS (SELECT 1 FROM public.ue_legal_holds h WHERE h.organization_id = ${organizationColumn} AND h.released_at IS NULL
      AND ${dataClass} = ANY (h.data_classes) AND (h.resource_ids IS NULL OR ${resourceColumn ?? sql`NULL::uuid`} = ANY (h.resource_ids)))`
}
