/** Exact source-byte verification through the existing document authority and storage primitives. */
import { createHash } from 'node:crypto'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { locateDocumentDownload } from '@/lib/documents/download-issuance'
import { readBlobBounded } from '@/lib/blob-client'
import { blobIntakeStorage } from '@/lib/documents/intake-storage'
import { persistAtomicAudit } from '@/lib/audit/atomic-audit'
import { drizzleExecutor } from '@/lib/authority/store/route-adapter'
import { lockAuthorityReadSet } from '@/lib/authority/store/read-lock'
import { AuthorityStoreError, type SqlExecutor } from '@/lib/authority/store/executor'
import { instrumentContentHash, readInstrumentHistory } from '@/lib/authority/store/governance-instruments'
import { interventionRelatedPrincipals } from './intervention-read-set'
import { institutionalInterventionSchema, interventionInstrumentKey } from './institutional-intervention-contract'

declare const brand: unique symbol
export type InterventionEvidenceProof = Readonly<{ [brand]: true }>
type Binding = { organizationId: string; userId: string; policyVersionId: string; policyContentSha256: string }
const proofs = new WeakMap<object, Binding & { transaction: string }>()
const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')
const refuse = (reason: string): never => { throw new AuthorityStoreError('PRECONDITION', reason) }
const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024, MAX_TOTAL_BYTES = 20 * 1024 * 1024

/** The proof is unforgeable by JSON and belongs only to this actor, policy and open transaction. */
export async function assertInterventionEvidenceProof(exec: SqlExecutor, proof: InterventionEvidenceProof, expected: Binding) {
  const binding = proof && typeof proof === 'object' ? proofs.get(proof) : undefined
  if (!binding || Object.entries(expected).some(([key, value]) => binding[key as keyof Binding] !== value)) return refuse('INTERVENTION_SOURCE_PROOF_REQUIRED')
  const { rows: [row] } = await exec.query<{ transaction: string }>('SELECT txid_current()::text AS transaction')
  if (row?.transaction !== binding.transaction) return refuse('INTERVENTION_SOURCE_PROOF_TRANSACTION_MISMATCH')
}

export async function verifyInterventionEvidenceIn(tx: RLSTx, input: Binding & { namedApproverIds?: string[] }): Promise<InterventionEvidenceProof> {
  const exec = drizzleExecutor(tx)
  const history = await readInstrumentHistory(exec, { organizationId: input.organizationId, kind: 'policy', key: interventionInstrumentKey(input.organizationId) })
  const version = history.versions.filter(row => row.approvedAt !== null).sort((a,b) => b.version-a.version)[0]
  if (!version || version.id !== input.policyVersionId || version.contentSha256 !== input.policyContentSha256 ||
    instrumentContentHash(version.content) !== version.contentSha256) return refuse('INTERVENTION_SOURCE_POLICY_STALE')
  const parsed = institutionalInterventionSchema.safeParse(version.content)
  if (!parsed.success || parsed.data.constituentOrganizationId !== input.organizationId) return refuse('INTERVENTION_SOURCE_POLICY_INVALID')
  const documentIds = parsed.data.evidenceReferences.map(reference => reference.documentId).sort()
  const { rows: links } = await exec.query<{ id: string }>(`SELECT DISTINCT linked_entity_id::text AS id FROM public.document_links
    WHERE organization_id=$1 AND document_id=ANY($2::uuid[]) AND linked_entity_id IS NOT NULL LIMIT 1001`, [input.organizationId, documentIds])
  if (links.length > 1000) return refuse('INTERVENTION_SOURCE_LINK_BOUND_EXCEEDED')
  const related = parsed.data.targetMandate ? await interventionRelatedPrincipals(exec, input.organizationId, parsed.data.targetMandate.id, input.namedApproverIds) : []
  await lockAuthorityReadSet(exec, { organizationId: input.organizationId, principalUserId: input.userId,
    relatedPrincipalIds: parsed.data.targetMandate ? [parsed.data.targetMandate.trusteeUserId, ...related] : [],
    resourceIds: [...documentIds, ...links.map(link => link.id), ...(parsed.data.targetMandate?.reviewIds ?? [])] })
  const evidence = []
  let total = 0
  for (const reference of [...parsed.data.evidenceReferences].sort((a,b) => a.documentId.localeCompare(b.documentId))) {
    const request = { organizationId: input.organizationId, userId: input.userId, documentId: reference.documentId,
      isStaff: false, route: '/api/governance/institutional-interventions' }
    // No title-derived representative access; ordinary member/uploader/explicit/case authority must admit the source.
    const located = await locateDocumentDownload(tx, request, { lock: true })
    if (located.kind !== 'located' || located.id !== reference.documentId || !located.versionId || located.contentHash !== reference.sha256 ||
      located.sizeBytes === null || located.sizeBytes < 1 || located.sizeBytes > MAX_DOCUMENT_BYTES ||
      total + located.sizeBytes > MAX_TOTAL_BYTES) return refuse('INTERVENTION_SOURCE_UNVERIFIED')
    let bytes: Buffer
    try { bytes = located.byteProof === 'member_submission'
      ? await blobIntakeStorage.read(located.blobPath, located.sizeBytes)
      : await readBlobBounded(located.blobPath, located.sizeBytes) }
    catch { return refuse('INTERVENTION_SOURCE_PROVIDER_UNAVAILABLE') }
    if (bytes.length !== located.sizeBytes || hash(bytes) !== reference.sha256) return refuse('INTERVENTION_SOURCE_CONTENT_MISMATCH')
    total += bytes.length
    const current = await locateDocumentDownload(tx, request, { versionId: located.versionId, lock: true })
    if (current.kind !== 'located' || current.id !== located.id || current.fingerprint !== located.fingerprint || current.blobPath !== located.blobPath ||
      current.versionId !== located.versionId || current.contentHash !== reference.sha256) return refuse('INTERVENTION_SOURCE_CHANGED')
    evidence.push({ documentId: reference.documentId, versionId: located.versionId, contentSha256: reference.sha256,
      fingerprint: located.fingerprint, storageKeyDigest: hash(located.blobPath), sizeBytes: bytes.length })
  }
  await persistAtomicAudit(tx, { organizationId: input.organizationId, userId: input.userId,
    action: 'governance.intervention.source_verified', resourceType: 'ue_governance_instrument_versions', resourceId: version.id,
    details: { policyContentSha256: version.contentSha256, evidence, totalBytes: total } })
  const { rows: [row] } = await exec.query<{ transaction: string }>('SELECT txid_current()::text AS transaction')
  if (!row?.transaction || !/^\d+$/.test(row.transaction)) return refuse('INTERVENTION_SOURCE_TRANSACTION_REQUIRED')
  const proof = Object.freeze({}) as InterventionEvidenceProof
  proofs.set(proof, { ...input, transaction: row.transaction })
  return proof
}
