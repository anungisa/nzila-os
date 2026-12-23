import { refusalCodeOf } from '@/lib/api/db-client-errors'
import {withApi,z,ApiError} from '@/lib/api/framework'
import {withRLSContext} from '@/lib/db/with-rls-context'
import {assertOperationalRequestOrganization,operationalApiError} from '@/lib/operations/control-api'
import {executeRetentionObligation,retentionObligationReadback} from '@/lib/retention/retention-obligation'
import {executeProviderCopyDisposition} from '@/lib/retention/document-provider-disposition'
export const dynamic='force-dynamic'
function failure(error:unknown):never{
 const refused=refusalCodeOf(error,/^UE_(DOCUMENT_COPY|RETENTION)_/)
 if(refused==='UE_DOCUMENT_COPY_DISPOSITION_NOT_ENABLED')throw ApiError.notImplemented('Exact document copy disposition has not been activated')
 if(refused?.startsWith('UE_DOCUMENT_COPY_'))throw ApiError.conflict('The exact document copy, committed operation or current retention authority could not be confirmed. Read the operation before retrying.')
 if(refused)throw ApiError.conflict('The current retention obligation, exact catalogue, source readback or operation identity could not be confirmed. Refresh before retrying.')
 return operationalApiError(error)
}
export const GET=withApi({auth:{required:true,minRole:'president'},query:z.object({relationOffset:z.coerce.number().int().min(0).max(2000).default(0)}),openapi:{tags:['Retention'],summary:'Read current governed retention and source/copy residuals'}},async({request,params,query,userId,organizationId})=>{
 assertOperationalRequestOrganization(request,organizationId)
 const id=z.uuid().parse(params.id)
 return withRLSContext({organizationId:organizationId!},tx=>retentionObligationReadback(tx,{userId:userId!,organizationId:organizationId!},id,query.relationOffset)).catch(failure)
})
export const POST=withApi({auth:{required:true,minRole:'president'},body:z.union([z.strictObject({operationId:z.uuid(),relationOffset:z.int().min(0).max(2000)}),z.strictObject({action:z.literal('dispatch_provider_copy'),operationId:z.uuid(),planVersionId:z.uuid(),planSha256:z.string().regex(/^[a-f0-9]{64}$/),resourceId:z.uuid()})]),openapi:{tags:['Retention'],summary:'Execute exact governed SQL effects or resume a committed document-version provider operation'}},async({request,params,body,userId,organizationId})=>{
 assertOperationalRequestOrganization(request,organizationId)
 const id=z.uuid().parse(params.id)
 if('action'in body)return executeProviderCopyDisposition(job=>withRLSContext({organizationId:organizationId!},job),{userId:userId!,organizationId:organizationId!},{obligationId:id,operationId:body.operationId,planVersionId:body.planVersionId,planSha256:body.planSha256,resourceId:body.resourceId},request.signal).catch(failure)
 return withRLSContext({organizationId:organizationId!},tx=>executeRetentionObligation(tx,{userId:userId!,organizationId:organizationId!},id,body)).catch(failure)
})
