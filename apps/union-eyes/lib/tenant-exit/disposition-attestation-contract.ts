import {z} from 'zod'
import {documentProviderReceiptSchema} from '@/lib/documents/provider-copy-contract'
const digest=z.string().regex(/^[a-f0-9]{64}$/)
/** An independently adopted external claim, never an automated provider observation. */
export const providerDispositionAttestationSchema=z.strictObject({
 retentionObligationId:z.uuid(),retentionPlanVersionId:z.uuid(),retentionPlanSha256:digest,copyId:z.uuid(),resourceId:z.uuid(),documentId:z.uuid(),custodyReceiptId:z.uuid(),sourceSha256:digest,custodySha256:digest,
 providerReceipt:documentProviderReceiptSchema,outcome:z.literal('exact_version_absent'),
 attestorPrincipalId:z.string().trim().min(1).max(200),attestorAuthorityReference:z.string().trim().min(10).max(2000),
 evidence:z.strictObject({kind:z.literal('external_immutable_document'),reference:z.string().trim().min(10).max(2000),versionId:z.string().trim().min(1).max(512),contentSha256:digest}),
 providerEvidenceReference:z.string().trim().min(10).max(2000),providerEvidenceSha256:digest,
 priorOperationId:z.uuid(),observedAt:z.iso.datetime(),expiresAt:z.iso.datetime(),
 verification:z.literal('external_attestation_for_independent_review'),
}).superRefine((value,ctx)=>{
 if(Date.parse(value.expiresAt)<=Date.parse(value.observedAt)||Date.parse(value.expiresAt)-Date.parse(value.observedAt)>86400000)
  ctx.addIssue({code:'custom',message:'External attestation requires a current window of at most24 hours'})
 if(value.evidence.contentSha256!==value.providerEvidenceSha256||Date.parse(value.observedAt)<Date.parse(value.providerReceipt.verifiedAt))
  ctx.addIssue({code:'custom',message:'External evidence must bind the exact receipt bytes and follow provider custody'})
})
