/**
 * The whole-organization export of a governed tenant exit (OPS-07; platform 0129). It reads, in the exiting organization's own
 * tenant transaction, every relation the catalog shows carrying a direct organization key, and every relation one foreign key away
 * from one; it reads the stored bytes of the organization's live documents through the attachment reader; it seals the result into
 * parts with the tenant-exit envelope and binds a manifest to the programme.
 *
 * What the manifest claims, and what it does not:
 *   - lists relations with captured rows (key and row count) and recorded gaps: unreadable, failed, or unattributed
 *     (no direct or one-hop organization key). Zero visible rows do not establish that a relation is empty;
 *   - credential-like columns (secrets, tokens, hashes, ciphertext) are withheld by name and listed per relation;
 *   - the tenant transaction cannot prove visibility beyond its own RLS scope, so v1 always reports
 *     `row_visibility_bounded_by_tenant_rls` and never claims `organizationComplete`.
 */
import { createHash, randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { sealExitArtifact, openExitArtifact } from './artifact-envelope'

export const ORGANIZATION_EXPORT_PURPOSE = 'ue_tenant_exit_organization_v1' as const
export const PART_MAX_BYTES = 1024 * 1024
export const ATTACHMENT_MAX_BYTES = 100 * 1024 * 1024
export const EXPORT_MAX_BYTES = 512 * 1024 * 1024
const WITHHELD = /(secret|password|token|hash|ciphertext|private_key|api_key|refresh|salt|nonce)/i
const EXCLUDED = new Set(['public.ue_tenant_exit_export_parts', 'public.ue_tenant_exit_programmes'])
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export type AttachmentReader = (container: string | null, path: string, maxBytes: number) => Promise<Buffer>

interface CatalogRelation { relation: string; key: string; parent: string | null; parentKey: string | null; parentColumn: string | null; readable: boolean }
export interface ExportedRelation { relation: string; key: string; rows: number; withheldColumns: string[] }
export interface ManifestPart { sequence: number; relation: string; rows: number; bytes: number; sha256: string }
export interface OrganizationExportManifest {
  version: typeof ORGANIZATION_EXPORT_PURPOSE
  programmeId: string
  organizationId: string
  parts: ManifestPart[]
  relations: { exported: ExportedRelation[]; unreadable: string[]; failed: { relation: string; code: string }[]; unattributed: string[] }
  attachments: { documents: number; read: number; bytes: number; failures: { documentId: string; reason: string }[] }
  gaps: string[]
  organizationComplete: boolean
}
export interface SealedPart { id: string; sequence: number; relation: string; rows: number; plaintext: Buffer }

const rowsOf = <T>(value: unknown): T[] => (Array.isArray(value) ? value : (value as { rows: T[] }).rows) as T[]
const ident = (name: string) => name.split('.').map((part) => `"${part.replaceAll('"', '""')}"`).join('.')

export class OrganizationExportError extends Error {
  constructor(readonly code: 'export_too_large' | 'export_key_unavailable') { super(`Organization export refused: ${code}`) }
}

async function catalog(tx: RLSTx): Promise<{ relations: CatalogRelation[]; unattributed: string[] }> {
  const direct = rowsOf<{ relation: string; key: string; readable: boolean }>(await tx.execute(sql`
    SELECT DISTINCT ON (c.oid) n.nspname || '.' || c.relname AS relation, a.attname::text AS key,
      has_table_privilege(c.oid, 'SELECT') AS readable
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname IN ('organization_id', 'org_id') AND a.atttypid = 'uuid'::regtype AND NOT a.attisdropped
    WHERE c.relkind IN ('r', 'p') AND NOT c.relispartition AND n.nspname IN ('public', 'user_management')
    ORDER BY c.oid, (a.attname = 'organization_id') DESC`))
  const directSet = new Set(direct.map((r) => r.relation))
  const children = rowsOf<{ relation: string; parent: string; parent_key: string; child_column: string; parent_column: string; readable: boolean }>(await tx.execute(sql`
    SELECT DISTINCT ON (c.oid) n.nspname || '.' || c.relname AS relation, pn.nspname || '.' || p.relname AS parent,
      (SELECT pa.attname::text FROM pg_attribute pa WHERE pa.attrelid = p.oid AND pa.attname IN ('organization_id', 'org_id') AND pa.atttypid = 'uuid'::regtype
        ORDER BY (pa.attname = 'organization_id') DESC LIMIT 1) AS parent_key,
      (SELECT ca.attname::text FROM pg_attribute ca WHERE ca.attrelid = c.oid AND ca.attnum = k.conkey[1]) AS child_column,
      (SELECT ra.attname::text FROM pg_attribute ra WHERE ra.attrelid = p.oid AND ra.attnum = k.confkey[1]) AS parent_column,
      has_table_privilege(c.oid, 'SELECT') AND has_table_privilege(p.oid, 'SELECT') AS readable
    FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_class p ON p.oid = k.confrelid JOIN pg_namespace pn ON pn.oid = p.relnamespace
    WHERE k.contype = 'f' AND cardinality(k.conkey) = 1 AND c.relkind IN ('r', 'p') AND NOT c.relispartition AND n.nspname IN ('public', 'user_management')
      AND EXISTS (SELECT 1 FROM pg_attribute pa WHERE pa.attrelid = p.oid AND pa.attname IN ('organization_id', 'org_id') AND pa.atttypid = 'uuid'::regtype)
    ORDER BY c.oid, k.conname`)).filter((r) => !directSet.has(r.relation))
  const attributed = new Set([...directSet, ...children.map((r) => r.relation)])
  const all = rowsOf<{ relation: string }>(await tx.execute(sql`
    SELECT n.nspname || '.' || c.relname AS relation FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p') AND NOT c.relispartition AND n.nspname IN ('public', 'user_management') ORDER BY 1`))
  const relations: CatalogRelation[] = [
    ...direct.map((r) => ({ relation: r.relation, key: r.key, parent: null, parentKey: null, parentColumn: null, readable: r.readable })),
    ...children.map((r) => ({ relation: r.relation, key: r.child_column, parent: r.parent, parentKey: r.parent_key, parentColumn: r.parent_column, readable: r.readable })),
  ].filter((r) => !EXCLUDED.has(r.relation)).sort((a, b) => a.relation.localeCompare(b.relation))
  return { relations, unattributed: all.map((r) => r.relation).filter((r) => !attributed.has(r) && !EXCLUDED.has(r)) }
}

function withhold(row: Record<string, unknown>, withheld: Set<string>) {
  for (const column of Object.keys(row)) if (WITHHELD.test(column) && row[column] !== null) { row[column] = '[withheld]'; withheld.add(column) }
  return row
}

/** Splits one relation's byte stream into parts; a part never mixes relations. */
function chunk(relation: string, rows: number, bytes: Buffer, into: Omit<SealedPart, 'id' | 'sequence'>[]) {
  for (let offset = 0; offset < bytes.length; offset += PART_MAX_BYTES)
    into.push({ relation, rows: offset === 0 ? rows : 0, plaintext: bytes.subarray(offset, offset + PART_MAX_BYTES) })
}

/** Reads the organization's content and returns the parts and manifest; writes nothing. */
export async function buildOrganizationExport(
  tx: RLSTx,
  organizationId: string,
  programmeId: string,
  readAttachment: AttachmentReader | null,
): Promise<{ parts: SealedPart[]; manifest: OrganizationExportManifest }> {
  if (!UUID.test(organizationId)) throw new TypeError('Organization id required')
  const { relations, unattributed } = await catalog(tx)
  const exported: ExportedRelation[] = []
  const unreadable: string[] = []
  const failed: { relation: string; code: string }[] = []
  const pending: Omit<SealedPart, 'id' | 'sequence'>[] = []
  const documents: { id: string; container: string | null; path: string }[] = []
  let total = 0
  for (const entry of relations) {
    if (!entry.readable) { unreadable.push(entry.relation); continue }
    const statement = entry.parent
      ? sql.raw(`SELECT to_jsonb(t) AS row FROM ${ident(entry.relation)} t JOIN ${ident(entry.parent)} p ON p.${ident(entry.parentColumn!)} = t.${ident(entry.key)}
          WHERE p.${ident(entry.parentKey!)} = '${organizationId}'::uuid ORDER BY to_jsonb(t)::text`)
      : sql.raw(`SELECT to_jsonb(t) AS row FROM ${ident(entry.relation)} t WHERE t.${ident(entry.key)} = '${organizationId}'::uuid ORDER BY to_jsonb(t)::text`)
    await tx.execute(sql`SAVEPOINT ue_tenant_exit_relation`)
    let found: { row: Record<string, unknown> }[]
    try {
      found = rowsOf<{ row: Record<string, unknown> }>(await tx.execute(statement))
      await tx.execute(sql`RELEASE SAVEPOINT ue_tenant_exit_relation`)
    } catch (error) {
      await tx.execute(sql`ROLLBACK TO SAVEPOINT ue_tenant_exit_relation`)
      const failure = error as { code?: string; cause?: { code?: string } }
      failed.push({ relation: entry.relation, code: failure.cause?.code ?? failure.code ?? 'read_refused' })
      continue
    }
    if (!found.length) continue
    const withheld = new Set<string>()
    const bytes = Buffer.from(found.map(({ row }) => JSON.stringify({ relation: entry.relation, row: withhold(row, withheld) })).join('\n') + '\n', 'utf8')
    total += bytes.length
    if (total > EXPORT_MAX_BYTES) throw new OrganizationExportError('export_too_large')
    chunk(entry.relation, found.length, bytes, pending)
    exported.push({ relation: entry.relation, key: entry.parent ? `${entry.key}->${entry.parent}` : entry.key, rows: found.length, withheldColumns: [...withheld].sort() })
    if (entry.relation === 'public.documents')
      for (const { row } of found)
        if (typeof row.blob_path === 'string' && row.blob_path && row.deleted_at === null)
          documents.push({ id: String(row.id), container: typeof row.blob_container === 'string' ? row.blob_container : null, path: row.blob_path })
  }
  const failures: { documentId: string; reason: string }[] = []
  let attachmentBytes = 0
  for (const document of documents.sort((a, b) => a.id.localeCompare(b.id))) {
    if (!readAttachment) { failures.push({ documentId: document.id, reason: 'attachment_reader_unavailable' }); continue }
    let bytes: Buffer
    try {
      bytes = await readAttachment(document.container, document.path, ATTACHMENT_MAX_BYTES)
    } catch (error) {
      failures.push({ documentId: document.id, reason: error instanceof Error && error.name === 'BlobTooLargeError' ? 'attachment_too_large' : 'attachment_unreadable' })
      continue
    }
    if (!bytes.length) { failures.push({ documentId: document.id, reason: 'attachment_empty' }); continue }
    if (bytes.length > ATTACHMENT_MAX_BYTES) { failures.push({ documentId: document.id, reason: 'attachment_too_large' }); continue }
    total += bytes.length
    if (total > EXPORT_MAX_BYTES) throw new OrganizationExportError('export_too_large')
    attachmentBytes += bytes.length
    chunk(`attachment:${document.id}`, 1, bytes, pending)
  }
  const parts = pending.map((part, index) => ({ ...part, id: randomUUID(), sequence: index + 1 }))
  const gaps = [
    'row_visibility_bounded_by_tenant_rls',
    ...(unreadable.length ? ['unreadable_relations'] : []),
    ...(failed.length ? ['failed_relations'] : []),
    ...(unattributed.length ? ['unattributed_relations'] : []),
    ...(failures.length ? ['attachment_failures'] : []),
  ]
  return {
    parts,
    manifest: {
      version: ORGANIZATION_EXPORT_PURPOSE,
      programmeId,
      organizationId,
      parts: parts.map((p) => ({ sequence: p.sequence, relation: p.relation, rows: p.rows, bytes: p.plaintext.length, sha256: createHash('sha256').update(p.plaintext).digest('hex') })),
      relations: { exported, unreadable, failed, unattributed },
      attachments: { documents: documents.length, read: documents.length - failures.length, bytes: attachmentBytes, failures },
      gaps,
      organizationComplete: gaps.length === 0,
    },
  }
}

const partBinding = (organizationId: string, programmeId: string, partId: string) =>
  ({ organizationId, requestId: programmeId, artifactId: partId, userId: 'organization' })

export function sealPart(organizationId: string, programmeId: string, part: SealedPart, secret = process.env.EVIDENCE_SEAL_KEY) {
  try {
    return sealExitArtifact(part.plaintext, partBinding(organizationId, programmeId, part.id), secret, ORGANIZATION_EXPORT_PURPOSE)
  } catch (error) {
    if (error instanceof Error && error.message === 'TENANT_EXIT_ARTIFACT_KEY_UNAVAILABLE') throw new OrganizationExportError('export_key_unavailable')
    throw error
  }
}

export interface StoredPart { id: string; sequence: number; relation: string; row_count: number; nonce: string; tag: string; ciphertext: Buffer | Uint8Array; plaintext_sha256: string; plaintext_bytes: number }

export function openPart(organizationId: string, programmeId: string, row: StoredPart, secret = process.env.EVIDENCE_SEAL_KEY) {
  return openExitArtifact(
    { version: 1, nonce: row.nonce, tag: row.tag, ciphertext: Buffer.isBuffer(row.ciphertext) ? row.ciphertext : Buffer.from(row.ciphertext), sha256: row.plaintext_sha256, bytes: row.plaintext_bytes },
    partBinding(organizationId, programmeId, row.id),
    secret,
    ORGANIZATION_EXPORT_PURPOSE,
  )
}

/** The digest of the decrypted content in sequence order: only a recipient holding every part can compute it. */
export function contentDigest(plaintexts: readonly Buffer[]) {
  const hash = createHash('sha256')
  for (const plaintext of plaintexts) hash.update(plaintext)
  return hash.digest('hex')
}
