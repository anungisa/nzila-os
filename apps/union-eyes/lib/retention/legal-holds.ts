/**
 * Legal holds and preservation orders (AFP-10; platform 0128). A hold names the data classes it preserves (optionally only some
 * resources), its legal authority and reason. It is placed by an organization administrator and released only by a different
 * one, with a reason; it is never edited or deleted. While it holds, the storage guards refuse every disposal it covers.
 */
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { persistAtomicAudit } from '@/lib/audit/atomic-audit'
import { ApiError } from '@/lib/api/errors'
import { DATA_CLASS_IDS, DATA_CLASSES } from './data-classes'
import { legalHoldSql, lockRetentionDecision } from './sql'

export class LegalHoldError extends Error {
  constructor(readonly code: 'not_found' | 'already_released' | 'same_person') {
    super(`Legal hold refused: ${code}`)
  }
}

export const placeHoldInput = z.object({
  dataClasses: z.array(z.enum(DATA_CLASS_IDS as [string, ...string[]])).min(1).max(20),
  resourceIds: z.array(z.guid()).min(1).max(500).optional(),
  reason: z.string().trim().min(10).max(2000),
  legalAuthority: z.string().trim().min(3).max(500),
}).strict()
export const releaseHoldInput = z.object({ reason: z.string().trim().min(10).max(2000) }).strict()

interface HoldRow {
  id: string; data_classes: string[]; resource_ids: string[] | null; reason: string; legal_authority: string; placed_by: string
  placed_at: string; released_by: string | null; released_at: string | null; release_reason: string | null
}
const rows = <T>(value: unknown): T[] => (Array.isArray(value) ? value : (value as { rows: T[] }).rows) as T[]
const COLUMNS = sql`id::text, data_classes, resource_ids::text[], reason, legal_authority, placed_by, placed_at::text, released_by, released_at::text, release_reason`

export async function listLegalHolds(tx: RLSTx, organizationId: string) {
  return rows<HoldRow>(await tx.execute(sql`SELECT ${COLUMNS} FROM public.ue_legal_holds WHERE organization_id = ${organizationId}::uuid ORDER BY placed_at DESC LIMIT 500`))
}

export async function placeLegalHold(tx: RLSTx, actor: { organizationId: string; userId: string }, supplied: z.infer<typeof placeHoldInput>) {
  const input = placeHoldInput.parse(supplied)
  await lockRetentionDecision(tx, actor.organizationId)
  const [hold] = rows<HoldRow>(await tx.execute(sql`
    INSERT INTO public.ue_legal_holds (organization_id, data_classes, resource_ids, reason, legal_authority, placed_by)
    VALUES (${actor.organizationId}::uuid, ${`{${input.dataClasses.join(',')}}`}::text[], ${input.resourceIds ? `{${input.resourceIds.join(',')}}` : null}::uuid[],
      ${input.reason}, ${input.legalAuthority}, ${actor.userId})
    RETURNING ${COLUMNS}`))
  await persistAtomicAudit(tx, {
    organizationId: actor.organizationId, userId: actor.userId, action: 'retention.legal_hold.placed', resourceType: 'ue_legal_holds', resourceId: hold.id,
    details: { dataClasses: input.dataClasses, resources: input.resourceIds?.length ?? null, legalAuthority: input.legalAuthority },
  })
  return hold
}

export async function releaseLegalHold(tx: RLSTx, actor: { organizationId: string; userId: string }, holdId: string, supplied: z.infer<typeof releaseHoldInput>) {
  const input = releaseHoldInput.parse(supplied)
  await lockRetentionDecision(tx, actor.organizationId)
  const [current] = rows<HoldRow>(await tx.execute(sql`SELECT ${COLUMNS} FROM public.ue_legal_holds
    WHERE organization_id = ${actor.organizationId}::uuid AND id = ${holdId}::uuid FOR UPDATE`))
  if (!current) throw new LegalHoldError('not_found')
  if (current.released_at) throw new LegalHoldError('already_released')
  if (current.placed_by === actor.userId) throw new LegalHoldError('same_person')
  const [released] = rows<HoldRow>(await tx.execute(sql`UPDATE public.ue_legal_holds
    SET released_by = ${actor.userId}, released_at = clock_timestamp(), release_reason = ${input.reason}
    WHERE organization_id = ${actor.organizationId}::uuid AND id = ${holdId}::uuid RETURNING ${COLUMNS}`))
  await persistAtomicAudit(tx, {
    organizationId: actor.organizationId, userId: actor.userId, action: 'retention.legal_hold.released', resourceType: 'ue_legal_holds', resourceId: holdId,
    details: { dataClasses: current.data_classes, placedBy: current.placed_by },
  })
  return released
}

/** The data class a table's rows belong to, as the classification names its locations; null for a table no class names. */
export const dataClassOfTable = (table: string): string | null =>
  DATA_CLASSES.find((entry) => entry.locations.includes(`public.${table}`))?.id ?? null

/**
 * Refuses a deletion that a live hold covers. Every handler that deletes a row or a stored object of a classified record asks here, in the
 * transaction that deletes it: the lock is the one holds are placed under, so a hold cannot land between the answer and the deletion.
 * A record without an identifier of its own in the class (`resourceId: null`) is covered by the holds on the whole class.
 */
export async function refuseWhileHeld(tx: RLSTx, organizationId: string, records: ReadonlyArray<{ dataClass: string; resourceId: string | null }>): Promise<void> {
  await lockRetentionDecision(tx, organizationId)
  for (const { dataClass, resourceId } of records)
    if (await legalHoldActive(tx, organizationId, dataClass, resourceId)) throw ApiError.conflict('This record is under a legal hold and cannot be deleted')
}

/** Whether a live hold covers the class (and resource): the predicate the storage guards apply. */
export async function legalHoldActive(tx: RLSTx, organizationId: string, dataClass: string, resourceId: string | null): Promise<boolean> {
  const [row] = rows<{ held: boolean }>(await tx.execute(sql`SELECT ${legalHoldSql(sql`${organizationId}::uuid`, dataClass, resourceId ? sql`${resourceId}::uuid` : null)} AS held`))
  return row?.held === true
}
