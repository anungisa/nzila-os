import { createHash } from 'node:crypto'
import { z } from 'zod'
import {
  EXPORT_MAX_BYTES, EXPORT_MAX_PARTS, ORGANIZATION_EXPORT_PURPOSE, PART_MAX_BYTES, openPart,
  type ManifestPart, type OrganizationExportManifest, type StoredPart,
} from './organization-export'

const sha256 = z.string().regex(/^[0-9a-f]{64}$/)
const count = z.int().nonnegative()
const name = z.string().min(1)
const manifestSchema = z.strictObject({
  version: z.literal(ORGANIZATION_EXPORT_PURPOSE),
  programmeId: z.string(),
  organizationId: z.string(),
  parts: z.array(z.strictObject({
    sequence: z.int().positive(), relation: name, rows: count, bytes: z.int().min(1).max(PART_MAX_BYTES), sha256,
  })).min(1).max(EXPORT_MAX_PARTS),
  relations: z.strictObject({
    exported: z.array(z.strictObject({ relation: name, key: name, rows: z.int().positive(), withheldColumns: z.array(name) })),
    unreadable: z.array(name),
    failed: z.array(z.strictObject({ relation: name, code: name })),
    unattributed: z.array(name),
  }),
  attachments: z.strictObject({
    documents: count, read: count, bytes: count,
    failures: z.array(z.strictObject({ documentId: name, reason: name })),
  }),
  gaps: z.array(name),
  organizationComplete: z.boolean(),
})

export interface ExportBinding {
  organizationId: string
  programmeId: string
  partCount: number | null
}

/** Checks inventory, accounting and tuple binding separately from the database's JSONB digest check. */
export function readOrganizationManifest(value: unknown, binding: ExportBinding): OrganizationExportManifest | null {
  const parsed = manifestSchema.safeParse(value)
  if (!parsed.success) return null
  const manifest = parsed.data
  const { parts, relations, attachments, gaps } = manifest
  if (manifest.organizationId !== binding.organizationId || manifest.programmeId !== binding.programmeId
      || parts.length !== binding.partCount || gaps.length !== new Set(gaps).size || manifest.organizationComplete) return null
  // The v1 exporter reads with tenant RLS; even structurally valid v1 metadata cannot prove complete coverage.
  const requiredGaps = [
    'row_visibility_bounded_by_tenant_rls',
    ...(relations.unreadable.length ? ['unreadable_relations'] : []),
    ...(relations.failed.length ? ['failed_relations'] : []),
    ...(relations.unattributed.length ? ['unattributed_relations'] : []),
    ...(attachments.failures.length ? ['attachment_failures'] : []),
  ]
  if (requiredGaps.some((gap) => !gaps.includes(gap))) return null

  const inventory = [
    ...relations.exported.map(({ relation }) => relation),
    ...relations.unreadable, ...relations.failed.map(({ relation }) => relation), ...relations.unattributed,
  ]
  if (new Set(inventory).size !== inventory.length) return null
  const expectedRows = new Map(relations.exported.map(({ relation, rows }) => [relation, rows]))
  const failures = new Set(attachments.failures.map(({ documentId }) => documentId))
  if (failures.size !== attachments.failures.length || attachments.read + failures.size !== attachments.documents) return null

  const seen = new Set<string>()
  let totalBytes = 0
  let attachmentBytes = 0
  let attachmentsRead = 0
  for (const [index, part] of parts.entries()) {
    if (part.sequence !== index + 1) return null
    totalBytes += part.bytes
    if (totalBytes > EXPORT_MAX_BYTES) return null
    const first = !seen.has(part.relation)
    if (!first && parts[index - 1].relation !== part.relation) return null
    seen.add(part.relation)
    if (part.relation.startsWith('attachment:')) {
      const documentId = part.relation.slice('attachment:'.length)
      if (!documentId || failures.has(documentId) || part.rows !== (first ? 1 : 0)) return null
      if (first) attachmentsRead++
      attachmentBytes += part.bytes
    } else {
      const expected = expectedRows.get(part.relation)
      if (expected === undefined || part.rows !== (first ? expected : 0)) return null
    }
  }
  if ([...expectedRows.keys()].some((relation) => !seen.has(relation))
      || attachmentsRead !== attachments.read || attachmentBytes !== attachments.bytes) return null
  return manifest
}

export function partMatchesManifest(part: StoredPart, descriptor: ManifestPart) {
  return part.sequence === descriptor.sequence && part.relation === descriptor.relation
    && part.row_count === descriptor.rows && part.plaintext_bytes === descriptor.bytes
    && part.plaintext_sha256 === descriptor.sha256
}

/** The digest is computed from the exact matching, successfully opened parts in manifest order. */
export function verifyOrganizationExport(
  binding: ExportBinding, manifest: OrganizationExportManifest | null, stored: StoredPart[],
  contentSha256: string | null, secret?: string,
) {
  const content = createHash('sha256')
  let partsVerified = 0
  let manifestMatchesParts = manifest !== null && manifest.parts.length === stored.length
  for (const [index, part] of stored.entries()) {
    const expected = manifest?.parts[index]
    if (!expected || !partMatchesManifest(part, expected)) {
      manifestMatchesParts = false
      continue
    }
    try {
      const bytes = openPart(binding.organizationId, binding.programmeId, part, secret)
      content.update(bytes)
      partsVerified++
    } catch {
      // Unavailable keys and unreadable ciphertext both prevent progression.
    }
  }
  return {
    parts: stored.length, partsVerified, manifestBound: manifest !== null, manifestMatchesParts,
    contentBound: manifestMatchesParts && partsVerified === stored.length && content.digest('hex') === contentSha256,
  }
}

/** Verify existing immutable parts one at a time. The loader must enforce a byte bound
 * before materializing database/provider content. No plaintext or ciphertext array is retained;
 * the caller holds the existing programme read fence for the complete verification.
 * This is export integrity, never portability authority or a complete-coverage assertion.
 */
export async function verifyOrganizationExportIncrementally(
  binding: ExportBinding, manifest: OrganizationExportManifest | null, storedCount: number,
  loadPart: (sequence: number) => Promise<StoredPart | null>, contentSha256: string | null, secret?: string,
) {
  const content = createHash('sha256')
  let partsVerified = 0
  const boundedManifest = manifest && readOrganizationManifest(manifest, binding)
  let manifestMatchesParts = Boolean(boundedManifest && boundedManifest.parts.length === storedCount)
  if (!Number.isSafeInteger(storedCount) || storedCount < 0 || storedCount > EXPORT_MAX_PARTS || !manifestMatchesParts) {
    return { parts: storedCount, partsVerified, manifestBound: Boolean(boundedManifest), manifestMatchesParts: false, contentBound: false }
  }
  for (const descriptor of boundedManifest!.parts) {
    const part = await loadPart(descriptor.sequence)
    if (!part || !partMatchesManifest(part, descriptor)) {
      manifestMatchesParts = false
      continue
    }
    if (!(part.ciphertext instanceof Uint8Array) || part.ciphertext.byteLength !== descriptor.bytes || descriptor.bytes > PART_MAX_BYTES) continue
    try {
      const bytes = openPart(binding.organizationId, binding.programmeId, part, secret)
      content.update(bytes)
      partsVerified++
    } catch {
      // Missing keys or any authentication/content mismatch keep the complete export unverified.
    }
  }
  return { parts: storedCount, partsVerified, manifestBound: true, manifestMatchesParts,
    contentBound: manifestMatchesParts && partsVerified === storedCount && content.digest('hex') === contentSha256 }
}
