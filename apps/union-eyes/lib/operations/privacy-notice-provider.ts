import type { NoticeProvider, NoticeTransmission } from './privacy-notice-delivery'
/** Server-only opt-in adapter. A request can select neither a destination nor a credential.
 * The exact independently adopted origin/provider/key still has to match in the domain service.
 */
export function configuredPrivacyNoticeProvider(fetcher:typeof fetch=fetch):NoticeProvider|null {
 if(process.env.UE_PRIVACY_NOTICE_DELIVERY_ENABLED!=='1')return null
 const origin=process.env.UE_PRIVACY_NOTICE_PROVIDER_ORIGIN,providerId=process.env.UE_PRIVACY_NOTICE_PROVIDER_ID,bearer=process.env.UE_PRIVACY_NOTICE_PROVIDER_TOKEN
 if(!origin||!providerId||!bearer||bearer.length<32||bearer.length>8192)throw Error('PRIVACY_DELIVERY_PROVIDER_CONFIGURATION_REQUIRED')
 const url=new URL(origin)
 if(url.protocol!=='https:'||url.origin!==origin||url.username||url.password||!/^[a-z][a-z0-9_.-]{2,99}$/.test(providerId))throw Error('PRIVACY_DELIVERY_PROVIDER_CONFIGURATION_INVALID')
 const request=async(path:string,body?:NoticeTransmission)=>{
  const response=await fetcher(origin+path,{method:body?'POST':'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000),headers:{authorization:'Bearer '+bearer,...(body?{'content-type':'application/json','idempotency-key':body.noticeId}:{})},body:body?JSON.stringify(body):undefined})
  try{
  if(!body&&response.status===404)return null
  if(!response.ok)throw Error('PRIVACY_DELIVERY_PROVIDER_UNAVAILABLE')
  if(body)return null
  if(Number(response.headers.get('content-length')??0)>16384)throw Error('PRIVACY_DELIVERY_PROVIDER_RESPONSE_INVALID')
  const reader=response.body?.getReader();if(!reader)throw Error('PRIVACY_DELIVERY_PROVIDER_RESPONSE_INVALID')
  const chunks:Uint8Array[]=[];let bytes=0
  try{for(;;){const next=await reader.read();if(next.done)break;bytes+=next.value.byteLength;if(bytes>16384)throw Error('PRIVACY_DELIVERY_PROVIDER_RESPONSE_INVALID');chunks.push(next.value)}}finally{await reader.cancel().catch(()=>undefined)}
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
  }finally{await response.body?.cancel().catch(()=>undefined)}
 }
 return {providerId,origin,send:async body=>{await request('/v1/privacy-notices',body)},read:binding=>request('/v1/privacy-notices/'+encodeURIComponent(binding.organizationId)+'/'+encodeURIComponent(binding.noticeId))}
}
