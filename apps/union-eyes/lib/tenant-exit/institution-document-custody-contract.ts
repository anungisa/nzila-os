import {z} from 'zod'

const digest=z.string().regex(/^[a-f0-9]{64}$/)
export const INSTITUTION_DOCUMENT_CHUNK_BYTES=512*1024
const informationClass=z.enum(['member_submission','member_disclosable','union_working','union_restricted','third_party_restricted','privileged','counsel_controlled'])
/** Exact adopted document generations. Private provider locations are resolved
 * only by the closed material reader and never become authoring input.
 */
export const institutionDocumentRuleSchema=z.strictObject({
 documentId:z.uuid(),versionId:z.uuid(),sourceSha256:digest,custodySha256:digest,
 contentSha256:digest,sizeBytes:z.int().positive().max(50*1024*1024),
 informationClass,
 disposition:z.enum(['portable','retained','excluded']),authorityReference:z.string().trim().min(10).max(2000),
})
export type InstitutionDocumentRule=z.infer<typeof institutionDocumentRuleSchema>

/** Wire plaintext is explicit and bounded. Digest and adopted-generation checks
 * run in the server transfer reader before provider materialization.
 */
export const institutionDocumentChunkSchema=z.strictObject({
 schema:z.literal('ue.exit-institution-document-chunk.v1'),organizationId:z.uuid(),programmeId:z.uuid(),
 classificationVersionId:z.uuid(),classificationSha256:digest,
 recipientId:z.string().min(1).max(200),destinationId:z.string().min(1).max(200),
 documentId:z.uuid(),versionId:z.uuid(),informationClass,custodySha256:digest,sourceSha256:digest,contentSha256:digest,
 totalBytes:z.int().positive().max(50*1024*1024),offset:z.int().nonnegative().max(50*1024*1024),
 bytes:z.int().positive().max(INSTITUTION_DOCUMENT_CHUNK_BYTES),chunkSha256:digest,encoding:z.literal('base64'),
 content:z.string().min(4).max(Math.ceil(INSTITUTION_DOCUMENT_CHUNK_BYTES/3)*4).regex(/^[A-Za-z0-9+/]+={0,2}$/),
})
