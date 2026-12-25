import {withApi,ApiError} from '@/lib/api/framework'
import {withRLSContext} from '@/lib/db/with-rls-context'
import {assertOperationalRequestOrganization,operationalApiError} from '@/lib/operations/control-api'
import {retentionObligationInputs} from '@/lib/retention/retention-obligation'
export const dynamic='force-dynamic'
export const GET=withApi({auth:{required:true,minRole:'president'},openapi:{tags:['Retention'],summary:'Read exact source catalogue and current retention adoption references'}},async({request,userId,organizationId})=>{
 if(!userId||!organizationId)throw ApiError.unauthorized()
 assertOperationalRequestOrganization(request,organizationId)
 return withRLSContext({organizationId},tx=>retentionObligationInputs(tx,{userId,organizationId})).catch(operationalApiError)
})
