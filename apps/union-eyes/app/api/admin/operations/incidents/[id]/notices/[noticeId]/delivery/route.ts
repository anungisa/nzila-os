import { refusalCodeOf } from '@/lib/api/db-client-errors'
import { z } from 'zod'
import { withApi, ApiError } from '@/lib/api/framework'
import { withRLSContext } from '@/lib/db/with-rls-context'
import { drizzleExecutor } from '@/lib/authority/store/route-adapter'
import { encryptSecret, decryptSecret } from '@/lib/encryption'
import { assertOperationalRequestOrganization, operationalApiError } from '@/lib/operations/control-api'
import { privacyDeliveryDetails, queuePrivacyNotice, revokePrivacyNoticeDelivery, processPrivacyNoticeDelivery, reconcilePrivacyNoticeDelivery } from '@/lib/operations/privacy-notice-delivery'
import { configuredPrivacyNoticeProvider } from '@/lib/operations/privacy-notice-provider'
export const dynamic='force-dynamic'
const body=z.discriminatedUnion('action',[z.strictObject({action:z.literal('queue'),content:z.string().min(20).max(20000)}),z.strictObject({action:z.literal('dispatch')}),z.strictObject({action:z.literal('revoke')}),z.strictObject({action:z.literal('reconcile')})])
const ids=(params:Record<string,string|undefined>)=>({incidentId:z.uuid().parse(params.id),noticeId:z.uuid().parse(params.noticeId)})
const cipher={encrypt:encryptSecret,decrypt:decryptSecret}
function deliveryApiError(error:unknown):never {
 const refused=refusalCodeOf(error,/^PRIVACY_DELIVERY_/)
 if(refused==='PRIVACY_DELIVERY_STORAGE_UNAVAILABLE')throw ApiError.notImplemented('Privacy delivery storage has not been installed')
 if(refused)throw ApiError.conflict('The exact notice, governing plan, delivery lease or provider evidence could not be confirmed. Refresh before retrying.')
 return operationalApiError(error)
}
export const GET=withApi({auth:{required:true,minRole:'president'},openapi:{tags:['Operations','Privacy'],summary:'Read retained privacy delivery outcome'}},async({request,userId,organizationId,params})=>{
 assertOperationalRequestOrganization(request,organizationId);const id=ids(params),actor={userId:userId!,organizationId:organizationId!}
 return withRLSContext({organizationId:organizationId!},tx=>privacyDeliveryDetails(drizzleExecutor(tx),actor,id.incidentId,id.noticeId)).catch(deliveryApiError)
})
export const POST=withApi({auth:{required:true,minRole:'president'},body,openapi:{tags:['Operations','Privacy'],summary:'Queue, recover or revoke an independently approved privacy notice'}},async({request,userId,organizationId,params,body})=>{
 assertOperationalRequestOrganization(request,organizationId);const id=ids(params),actor={userId:userId!,organizationId:organizationId!}
 if(body.action==='dispatch'||body.action==='reconcile'){
  const provider=configuredPrivacyNoticeProvider();if(!provider)throw ApiError.capabilityUnavailable('Privacy delivery transport has not been activated')
  if(body.action==='reconcile')return reconcilePrivacyNoticeDelivery(job=>withRLSContext({organizationId:organizationId!},tx=>job(drizzleExecutor(tx))),actor,id.incidentId,id.noticeId,provider).catch(deliveryApiError)
  return processPrivacyNoticeDelivery(job=>withRLSContext({organizationId:organizationId!},tx=>job(drizzleExecutor(tx))),actor,id.incidentId,id.noticeId,provider,cipher).catch(deliveryApiError)
 }
 return withRLSContext({organizationId:organizationId!},tx=>body.action==='queue'?queuePrivacyNotice(drizzleExecutor(tx),actor,id.incidentId,id.noticeId,body.content,cipher):revokePrivacyNoticeDelivery(drizzleExecutor(tx),actor,id.incidentId,id.noticeId)).catch(deliveryApiError)
})
