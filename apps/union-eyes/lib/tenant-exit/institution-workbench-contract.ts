import {z} from 'zod'
import {institutionClassificationSchema,institutionOwnershipEdge} from './institution-catalogue-contract'
const digest=z.string().regex(/^[a-f0-9]{64}$/),principal=z.string().min(1).max(200)
const metadata=z.object({id:z.uuid(),contentSha256:digest,approvalRequestId:z.uuid().nullable(),approvedAt:z.string().nullable(),liveQuorum:z.boolean()})
export const institutionWorkbenchSchema=z.object({organizationId:z.uuid(),programmeId:z.uuid(),actorId:principal,phase:z.string(),
 catalogue:z.object({catalogueSha256:digest,relations:z.array(z.object({relation:z.string(),kind:z.string(),shapeSha256:digest,columns:z.array(z.object({name:z.string(),type:z.string(),nullable:z.boolean(),primary:z.boolean()})),foreignKeys:z.array(institutionOwnershipEdge).optional(),ownershipPath:z.array(institutionOwnershipEdge).max(6).nullable().optional()}))}),
 inventory:z.object({versionId:z.uuid(),contentSha256:digest}).nullable(),classification:z.object({version:metadata,content:institutionClassificationSchema}).nullable(),
 pending:z.array(z.object({id:z.uuid(),approvalRequestId:z.uuid().nullable(),contentSha256:digest})),
 enrollment:metadata.nullable(),provider:z.object({providerPrincipalId:principal,destinationId:principal,witnessId:principal,witnessKeySha256:digest}).nullable(),
 transfer:z.object({operationId:z.uuid(),uploadedParts:z.int().nonnegative(),finished:z.boolean(),recipientDecryptionVerified:z.boolean(),manifestDelivered:z.boolean(),objectSetSha256:digest.nullable(),recipientEncryptionSha256:digest.nullable()}).nullable(),
 closure:z.object({allAccessEnded:z.boolean(),residualClosureVerified:z.boolean(),retainedContinuityVerified:z.boolean(),disposalAuthorized:z.literal(false),wholePopulationVerified:z.literal(false)}).nullable()})
export type InstitutionWorkbench=z.infer<typeof institutionWorkbenchSchema>
const named=z.array(principal).min(2).max(20).refine(v=>new Set(v).size===v.length)
export const institutionWorkbenchAction=z.discriminatedUnion('action',[
 z.strictObject({action:z.literal('inspect_document'),documentId:z.uuid(),versionId:z.uuid()}),
 z.strictObject({action:z.literal('propose_classification'),classification:institutionClassificationSchema,recipientEncryptionPublicKey:z.string().min(200).max(2048),namedApproverIds:named}),
 z.strictObject({action:z.literal('propose_enrollment'),recipientEncryptionPublicKey:z.string().min(200).max(2048),recipientSigningPublicKey:z.string().min(40).max(256),destinationSigningPublicKey:z.string().min(40).max(256),expiresAt:z.int().positive(),minimumRetentionUntil:z.int().positive(),sourceInstrument:z.string().trim().min(10).max(2000),namedApproverIds:named}),
])
