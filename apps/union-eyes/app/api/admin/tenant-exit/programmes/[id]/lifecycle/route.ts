import { refusalCodeOf } from '@/lib/api/db-client-errors'
import { z } from 'zod'
import {institutionKeyConfirmationSchema} from '@/lib/tenant-exit/institution-key-capsule'
import { withApi,ApiError,zUUID } from '@/lib/api/framework'
import { institutionExitRuntime } from '@/lib/tenant-exit/institution-runtime'
import { prepareInstitutionTransfer,uploadInstitutionTransfer,verifyAndSettleInstitutionTransfer } from '@/lib/tenant-exit/institution-transfer'
import { terminateInstitutionAccess } from '@/lib/tenant-exit/institution-termination'
export const dynamic='force-dynamic'
const body=z.discriminatedUnion('action',[
 z.strictObject({action:z.literal('prepare_transfer'),operationId:z.uuid()}),
 z.strictObject({action:z.literal('upload_transfer'),operationId:z.uuid(),maxObjects:z.int().min(1).max(10).optional()}),
 z.strictObject({action:z.literal('verify_transfer'),operationId:z.uuid(),keyConfirmation:institutionKeyConfirmationSchema,objectVersions:z.array(z.strictObject({objectId:z.uuid(),versionId:z.string().max(256),etag:z.string().max(256)})).max(1024),
  witness:z.strictObject({witnessId:z.string().max(200),observedAt:z.int().positive(),signature:z.string().regex(/^[a-f0-9]{128}$/)}),
  identityChallenge:z.strictObject({enrollmentVersionId:z.uuid(),observedAt:z.int().positive(),recipientSignature:z.string().regex(/^[a-f0-9]{128}$/),destinationSignature:z.string().regex(/^[a-f0-9]{128}$/)})}),
 z.strictObject({action:z.literal('terminate_access'),operationId:z.uuid()}),
])
/** Provider I/O runs outside business transactions. Each authority/part read and
 * the final receipt uses its own freshly bound canonical tenant transaction.
 */
export const POST=withApi({auth:{required:true,minRole:'admin'},rlsOrgContext:false,body,openapi:{tags:['Admin','Tenant exit'],summary:'Execute the governed institution transfer or access termination'}},async context=>{
 const {organizationId,userId,params,body}=context
 if(!organizationId||!userId||!zUUID.safeParse(params.id).success)throw ApiError.badRequest('Exact institution and programme required')
 const ports=institutionExitRuntime(organizationId)
 if(!ports)throw ApiError.capabilityUnavailable('EXIT_INSTITUTION_PROVIDER_CONFIGURATION_REQUIRED')
 const actor={organizationId,userId},id=params.id!
 try{
 if(body.action==='prepare_transfer')return await prepareInstitutionTransfer(ports,actor,id,body.operationId)
 if(body.action==='upload_transfer')return await uploadInstitutionTransfer(ports,actor,id,body.operationId,{maxObjects:body.maxObjects})
 if(body.action==='verify_transfer')return await verifyAndSettleInstitutionTransfer(ports,actor,id,body.operationId,body)
 return await terminateInstitutionAccess(ports,actor,id,body.operationId)
 }catch(error){const refused=refusalCodeOf(error,/^EXIT_[A-Z_]{1,110}$/);if(refused)throw ApiError.conflict(refused);throw error}
})
