/**
 * What an import kept beside a case: the source's own timeline, and its historical deadlines, decisions, consents, signatures and
 * authority instruments (lib/ingestion/historical-accounting.ts). It is documentary: none of it is a current deadline, consent,
 * signature or authority, and every reader must present it as the source's record.
 *
 * The rows are append-only, so an import that was reversed leaves what it had added to a case it did not create. Such an entry
 * carries the time of the reversal, and is never presented as part of the case's history.
 *
 * It is the union's internal case file: the caller has already decided `case:read_internal` for this case.
 */
import { sql } from 'drizzle-orm'
import type { RLSTx } from '@/lib/db/with-rls-context'

export const IMPORTED_HISTORY_KINDS = ['event', 'deadline', 'decision', 'consent', 'signature', 'authority_instrument', 'confidentiality_label', 'source_field'] as const
export type ImportedHistoryKind = (typeof IMPORTED_HISTORY_KINDS)[number]

export interface ImportedHistoryEntry {
  id: string
  kind: ImportedHistoryKind
  /** The source's own date. A confidentiality label and an accepted source field have none. */
  occurredAt: string | null
  /** The element as the source recorded it. */
  value: Record<string, unknown>
  sourceSystem: string | null
  importedAt: string
  /** When the import that added this entry was reversed for this case; null while it stands. */
  importReversedAt: string | null
}

const instant = (value: unknown): string | null => (value ? new Date(value as string | Date).toISOString() : null)

export async function readImportedHistory(tx: Pick<RLSTx, 'execute'>, organizationId: string, grievanceId: string): Promise<ImportedHistoryEntry[]> {
  const result = (await tx.execute(sql`
    SELECT h.*, (
      SELECT max(r.processed_at) FROM ue_ingestion_batch_manifests m JOIN ingestion_records r ON r.batch_id = m.batch_id
      WHERE m.organization_id = ${organizationId}::uuid AND m.subject_batch_id = h.batch_id AND m.kind = 'reversal'
        AND r.entity_id = ${grievanceId}::uuid AND r.status = 'succeeded') AS reversed_at
    FROM (
      SELECT e.id::text AS id, 'event' AS kind, e.event_date AS occurred_at, e.source_system, e.created_at AS imported_at, e.import_batch_id AS batch_id, e.sequence_number,
        jsonb_strip_nulls(jsonb_build_object('action', e.event_type, 'actor', e.actor, 'notes', e.description)) AS value
      FROM grievance_timeline_events e WHERE e.organization_id = ${organizationId}::uuid AND e.grievance_id = ${grievanceId}::uuid
      UNION ALL
      SELECT a.id::text, a.family, a.source_occurred_at, b.source_system, a.recorded_at, a.batch_id, 0, a.source_value
      FROM ue_ingestion_historical_artefacts a LEFT JOIN ue_ingestion_batch_manifests b ON b.organization_id = a.organization_id AND b.batch_id = a.batch_id
      WHERE a.organization_id = ${organizationId}::uuid AND a.grievance_id = ${grievanceId}::uuid
    ) h
    ORDER BY h.occurred_at NULLS LAST, h.sequence_number, h.id
  `)) as unknown as Array<Record<string, unknown>> | { rows: Array<Record<string, unknown>> }
  const rows = Array.isArray(result) ? result : result.rows
  return rows.map((row) => ({
    id: String(row.id),
    kind: row.kind as ImportedHistoryKind,
    occurredAt: instant(row.occurred_at),
    value: row.value as Record<string, unknown>,
    sourceSystem: (row.source_system as string | null) ?? null,
    importedAt: instant(row.imported_at)!,
    importReversedAt: instant(row.reversed_at),
  }))
}
