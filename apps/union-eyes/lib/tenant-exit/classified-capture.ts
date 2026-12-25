/** Durable capture of the existing exact, independently adopted portability scope.
 * Replays reopen the real source admission and compare every retained immutable part.
 * A batch is not a whole-institution export or a delivery receipt.
 */
import { createHash } from 'node:crypto'
import { sql } from 'drizzle-orm'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { persistAtomicAudit } from '@/lib/audit/atomic-audit'
import { drizzleExecutor } from '@/lib/authority/store/route-adapter'
import { requireOperationalAdministrator } from '@/lib/operations/control-authority'
import { TENANT_EXIT_AUTHORITY_AUTHORITY_CATALOG_QUERY, tenantExitAuthorityViolations } from '@/db/auth/tenant-exit-runtime-authority'
import { admitPortabilityCaptureIn, captureAdmittedPortabilityIn } from './portability-admission'
import { sealPart, openPart, ORGANIZATION_EXPORT_PURPOSE, type StoredPart, type OrganizationExportManifest } from './organization-export'
import type { TenantExitActor } from './contract'

export class ClassifiedCaptureError extends Error {
  constructor(readonly code: 'capture_bounds_invalid' | 'capture_authority_unavailable' | 'capture_prefix_conflict' | 'capture_phase_invalid') { super(code) }
}
const rows = <T>(r: unknown): T[] => (Array.isArray(r) ? r : (r as { rows: T[] }).rows) as T[]
const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex')
export async function requireCurrentExitAuthority(tx: RLSTx, actor: TenantExitActor, programmeId: string) {
  await requireOperationalAdministrator(tx, actor)
  const exec = drizzleExecutor(tx)
  if (tenantExitAuthorityViolations((await exec.query(TENANT_EXIT_AUTHORITY_AUTHORITY_CATALOG_QUERY)).rows).length ||
      (await exec.query<{ allowed: boolean }>('SELECT public.ue_tenant_exit_current_authority($1,$2,NULL) allowed', [actor.organizationId, programmeId])).rows[0]?.allowed !== true)
    throw new ClassifiedCaptureError('capture_authority_unavailable')
}
/** Call once per owning verified transaction. Committing a returned pending result is the durable checkpoint. */
export async function captureTenantExitBatch(tx: RLSTx, actor: TenantExitActor, programmeId: string,
  input: { maxParts?: number; secret?: string } = {}) {
  const max = input.maxParts ?? 1
  if (!Number.isSafeInteger(max) || max < 1 || max > 10) throw new ClassifiedCaptureError('capture_bounds_invalid')
  await requireCurrentExitAuthority(tx, actor, programmeId)
  // The source reader has already acquired the complete principal/resource fence.
  const [programme] = rows<{ phase: string }>(await tx.execute(sql`SELECT phase FROM ue_tenant_exit_programmes
    WHERE organization_id=${actor.organizationId}::uuid AND id=${programmeId}::uuid FOR UPDATE`))
  if (!programme || programme.phase !== 'authorized') throw new ClassifiedCaptureError('capture_phase_invalid')
  const admission = await admitPortabilityCaptureIn(tx, actor, programmeId)
  const existing = rows<StoredPart>(await tx.execute(sql`SELECT id::text,sequence,relation,row_count,nonce,tag,ciphertext,plaintext_sha256,plaintext_bytes
    FROM ue_tenant_exit_export_parts WHERE organization_id=${actor.organizationId}::uuid AND programme_id=${programmeId}::uuid ORDER BY sequence LIMIT 1025`))
  if (existing.length > admission.contentCount || existing.some((r, i) => r.sequence !== i + 1)) throw new ClassifiedCaptureError('capture_prefix_conflict')
  const descriptors: OrganizationExportManifest['parts'] = [], exported: OrganizationExportManifest['relations']['exported'] = []
  let added = 0, all = 0
  const stream = captureAdmittedPortabilityIn(tx, actor, admission)
  let end: Awaited<ReturnType<typeof stream.next>>
  while (!(end = await stream.next()).done) {
    const p = end.value, digest = hash(p.plaintext), retained = existing[p.sequence - 1]
    all++
    if (retained) {
      if (retained.plaintext_sha256 !== digest || retained.plaintext_bytes !== p.plaintext.length || retained.relation !== p.relation ||
          !openPart(actor.organizationId, programmeId, retained, input.secret).equals(p.plaintext)) throw new ClassifiedCaptureError('capture_prefix_conflict')
    } else if (added < max) {
      const sealed = sealPart(actor.organizationId, programmeId, p, input.secret)
      await tx.execute(sql`INSERT INTO ue_tenant_exit_export_parts(id,organization_id,programme_id,sequence,relation,row_count,plaintext_sha256,plaintext_bytes,nonce,tag,ciphertext)
        VALUES(${p.id}::uuid,${actor.organizationId}::uuid,${programmeId}::uuid,${p.sequence},${p.relation},${p.rows},${sealed.sha256},${sealed.bytes},${sealed.nonce},${sealed.tag},${sealed.ciphertext})`)
      added++
    }
    descriptors.push({ sequence: p.sequence, relation: p.relation, rows: p.rows, bytes: p.plaintext.length, sha256: digest })
    exported.push({ relation: p.relation, key: 'exact_source_commitment', rows: p.rows, withheldColumns: [] })
  }
  if (all !== admission.contentCount || end.value.contentCount !== all) throw new ClassifiedCaptureError('capture_prefix_conflict')
  await requireCurrentExitAuthority(tx, actor, programmeId)
  const persisted = existing.length + added, finished = persisted === admission.contentCount
  if (finished) {
    const manifest: OrganizationExportManifest = { version: ORGANIZATION_EXPORT_PURPOSE, programmeId, organizationId: actor.organizationId,
      parts: descriptors, relations: { exported, unreadable: [], failed: [], unattributed: [] },
      attachments: { documents: 0, read: 0, bytes: 0, failures: [] },
      gaps: ['row_visibility_bounded_by_tenant_rls','explicit_classified_contents_only'], organizationComplete: false }
    const json = JSON.stringify(manifest)
    await tx.execute(sql`UPDATE ue_tenant_exit_programmes SET phase='exported',exported_by=${actor.userId},exported_at=clock_timestamp(),
      manifest=${json}::jsonb,manifest_sha256=encode(sha256(convert_to(${json}::jsonb::text,'UTF8')),'hex'),content_sha256=${end.value.contentSha256},export_parts=${persisted}
      WHERE organization_id=${actor.organizationId}::uuid AND id=${programmeId}::uuid AND phase='authorized'`)
  }
  await persistAtomicAudit(tx, { organizationId: actor.organizationId, userId: actor.userId, action: 'tenant_exit.capture_checkpoint',
    resourceType: 'ue_tenant_exit_programmes', resourceId: programmeId,
    details: { classificationVersionId: admission.classificationVersionId, classificationSha256: admission.classificationSha256,
      partsPersisted: persisted, added, expectedParts: admission.contentCount, finished, organizationComplete: false } })
  return { programmeId, phase: finished ? 'exported' as const : 'authorized' as const, partsPersisted: persisted,
    expectedParts: admission.contentCount, finished, organizationComplete: false as const, institutionalTransferAuthorized: false as const }
}
