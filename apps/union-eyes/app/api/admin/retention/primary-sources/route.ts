import {withApi,z,ApiError} from '@/lib/api/framework'
import {withRLSContext} from '@/lib/db/with-rls-context'
import {assertOperationalRequestOrganization,operationalApiError} from '@/lib/operations/control-api'
import {previewPrimaryRetentionSource} from '@/lib/retention/retention-obligation'
import {previewDocumentProviderCopyIn} from '@/lib/documents/provider-copy-custody'
export const dynamic='force-dynamic'
export const GET=withApi({auth:{required:true,minRole:'president'},query:z.union([z.strictObject({relation:z.enum(['organization_members','claims','grievances','documents','messages']),resourceId:z.uuid()}),z.strictObject({action:z.literal('preview_provider_copy'),resourceId:z.uuid()})]),openapi:{tags:['Retention'],summary:'Read authorized source fingerprints and bound copy metadata without content'}},async({request,query,userId,organizationId})=>{
 if(!userId||!organizationId)throw ApiError.unauthorized();assertOperationalRequestOrganization(request,organizationId)
 return withRLSContext({organizationId},tx=>'action' in query?previewDocumentProviderCopyIn(tx,organizationId,query.resourceId):previewPrimaryRetentionSource(tx,{userId,organizationId},query.relation,query.resourceId)).catch(operationalApiError)
})
