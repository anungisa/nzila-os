/** Organization export evidence primitives (OPS-07).
 * Legacy encrypted parts remain inspectable for integrity. Whole-organization capture,
 * plaintext release and receipt progression are unavailable pending authoritative
 * portability classification and per-row/document/purpose admission. Selected-case
 * exports use their separate canonical service and remain unaffected.
 */
import { createHash } from 'node:crypto'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { sealExitArtifact, openExitArtifact } from './artifact-envelope'
import type {InstitutionDocumentRule} from './institution-document-custody-contract'

export const ORGANIZATION_EXPORT_PURPOSE = 'ue_tenant_exit_organization_v1' as const
export const EXPORT_MAX_PARTS = 1024
export const PART_MAX_BYTES = 1024 * 1024
export const ATTACHMENT_MAX_BYTES = 100 * 1024 * 1024
export const EXPORT_MAX_BYTES = 512 * 1024 * 1024

export type AttachmentReader = (container: string | null, path: string, maxBytes: number) => Promise<Buffer>

export interface ExportedRelation { relation: string; key: string; rows: number; withheldColumns: string[] }
export interface ManifestPart { sequence: number; relation: string; rows: number; bytes: number; sha256: string }
export interface ExportedDocumentGeneration {documentId:string;versionId:string;bytes:number;contentSha256:string;custodySha256:string;sourceSha256:string;informationClass:InstitutionDocumentRule['informationClass'];chunkCount:number}
export interface RetainedDocumentGeneration {documentId:string;versionId:string;informationClass:InstitutionDocumentRule['informationClass']}
export interface OrganizationExportManifest {
  version: typeof ORGANIZATION_EXPORT_PURPOSE
  programmeId: string
  organizationId: string
  parts: ManifestPart[]
  relations: { exported: ExportedRelation[]; unreadable: string[]; failed: { relation: string; code: string }[]; unattributed: string[] }
  attachments: { documents: number; read: number; bytes: number; failures: { documentId: string; reason: string }[];generations?:ExportedDocumentGeneration[];retained?:RetainedDocumentGeneration[];excluded?:RetainedDocumentGeneration[] }
  gaps: string[]
  organizationComplete: boolean
}
export interface SealedPart { id: string; sequence: number; relation: string; rows: number; plaintext: Buffer }

export class OrganizationExportError extends Error {
  constructor(readonly code: 'export_too_large' | 'export_key_unavailable' | 'export_classification_unavailable') { super(`Organization export refused: ${code}`) }
}

/** The retired catalog/column-name heuristic cannot authorize content portability.
 * An adopted information inventory is descriptive, not per-row/document authority.
 * Until the canonical programme supplies both, refuse before any catalog/row/blob IO.
 * No caller-supplied flags or test-only bypass can enable capture or release.
 */
export function requireOrganizationExportAdmission(): never {
  throw new OrganizationExportError('export_classification_unavailable')
}

export async function buildOrganizationExport(
  _tx: RLSTx, _organizationId: string, _programmeId: string, _readAttachment: AttachmentReader | null,
): Promise<{ parts: SealedPart[]; manifest: OrganizationExportManifest }> {
  return requireOrganizationExportAdmission()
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
