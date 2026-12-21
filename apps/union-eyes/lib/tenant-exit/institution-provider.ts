import type { InstitutionTransferPorts } from './institution-transfer'
const MAX_WIRE_BYTES=1024*1024+29
const principal=/^[A-Za-z0-9._:@-]{1,200}$/
/** Server-pinned immutable-object transport protocol. No body can choose an
 * origin, credential or destination. Deployments qualify this exact provider
 * protocol separately; an upload response never supplies transfer verification.
 */
export function createPinnedInstitutionProvider(config:{origin:string;providerPrincipalId:string;destinationId:string;bearer:string;fetch?:typeof fetch}):InstitutionTransferPorts['provider']{
 const origin=new URL(config.origin),request=config.fetch??fetch
 if(origin.protocol!=='https:'||origin.username||origin.password||origin.search||origin.hash||origin.pathname!=='/'||!principal.test(config.providerPrincipalId)||!principal.test(config.destinationId)||!config.bearer)throw Error('EXIT_PROVIDER_SERVER_CONFIGURATION_INVALID')
 const headers=()=>({Authorization:'Bearer '+config.bearer})
 const objectUrl=(objectId:string,versionId:string)=>{
  if(!/^[a-f0-9-]{36}$/.test(objectId)||!/^[A-Za-z0-9._:+-]{1,256}$/.test(versionId))throw Error('EXIT_PROVIDER_OBJECT_VERSION_INVALID')
  return new URL(`/destinations/${encodeURIComponent(config.destinationId)}/objects/${objectId}/versions/${encodeURIComponent(versionId)}`,origin)
 }
 const metadata=(response:Response)=>{
  const bytes=Number(response.headers.get('content-length')),lockedUntil=Number(response.headers.get('x-retention-until'))
  if(!Number.isSafeInteger(bytes)||bytes<1||bytes>MAX_WIRE_BYTES)throw Error('EXIT_PROVIDER_OBJECT_BOUNDS')
  return {versionId:response.headers.get('x-object-version')??'',etag:response.headers.get('etag')??'',bytes,
   immutability:response.headers.get('x-immutability')==='locked'?'locked' as const:'unknown' as const,lockedUntil:Number.isSafeInteger(lockedUntil)?lockedUntil:null}
 }
 return {
  providerPrincipalId:config.providerPrincipalId,destinationId:config.destinationId,
  async writeImmutableVersion(target,envelope,signal){
   if(envelope.byteLength<1||envelope.byteLength>MAX_WIRE_BYTES)throw Error('EXIT_PROVIDER_OBJECT_BOUNDS')
   const versionId=target.operationId+':'+target.objectId
   const response=await request(objectUrl(target.objectId,versionId),{method:'PUT',redirect:'error',signal,headers:{...headers(),'Content-Type':'application/octet-stream','If-None-Match':'*',
    'X-Organization-Id':target.organizationId,'X-Programme-Id':target.programmeId,'X-Manifest-Sha256':target.manifestSha256,'X-Retention-Until':String(target.requiredRetentionUntil)},body:Buffer.from(envelope)})
   try{if(!response.ok&&response.status!==409&&response.status!==412)throw Error('EXIT_PROVIDER_UPLOAD_UNAVAILABLE')}
   finally{await response.body?.cancel().catch(()=>undefined)}
   const check=await request(objectUrl(target.objectId,versionId),{method:'HEAD',redirect:'error',signal,headers:headers()})
   try{
   if(!check.ok)throw Error('EXIT_PROVIDER_OBJECT_UNAVAILABLE')
   const found=metadata(check)
   if(found.versionId!==versionId||found.bytes!==envelope.byteLength||found.immutability!=='locked'||found.lockedUntil===null||found.lockedUntil<target.requiredRetentionUntil||!/^"[\x21\x23-\x7e]+"$/.test(found.etag))throw Error('EXIT_PROVIDER_IMMUTABLE_WRITE_UNVERIFIED')
   return {objectId:target.objectId,versionId,etag:found.etag}
   }finally{await check.body?.cancel().catch(()=>undefined)}
  },
  async inspectImmutableVersion(target,signal){
   const response=await request(objectUrl(target.objectId,target.versionId),{method:'HEAD',redirect:'error',signal,headers:headers()})
   try{
   if(response.status===404)return null
   if(!response.ok)throw Error('EXIT_PROVIDER_READ_UNAVAILABLE')
   return metadata(response)
   }finally{await response.body?.cancel().catch(()=>undefined)}
  },
  async readImmutableVersion(target,options){
   if(!Number.isSafeInteger(options.maxBytes)||options.maxBytes<1||options.maxBytes>MAX_WIRE_BYTES)throw Error('EXIT_PROVIDER_OBJECT_BOUNDS')
   const response=await request(objectUrl(target.objectId,target.versionId),{method:'GET',redirect:'error',signal:options.signal,headers:{...headers(),'If-Match':options.ifMatch}})
   try{
   if(response.status===404)return null
   if(!response.ok||!response.body)throw Error('EXIT_PROVIDER_READ_UNAVAILABLE')
   const found=metadata(response)
   if(found.bytes>options.maxBytes)throw Error('EXIT_PROVIDER_OBJECT_BOUNDS')
   const reader=response.body.getReader(),chunks:Uint8Array[]=[];let bytes=0
   try{while(true){options.signal.throwIfAborted();const next=await reader.read();if(next.done)break;bytes+=next.value.byteLength;if(bytes>options.maxBytes)throw Error('EXIT_PROVIDER_OBJECT_BOUNDS');chunks.push(next.value)}}finally{await reader.cancel().catch(()=>{})}
   if(bytes!==found.bytes)throw Error('EXIT_PROVIDER_OBJECT_TRUNCATED')
   return {versionId:found.versionId,etag:found.etag,bytes:Buffer.concat(chunks)}
   }finally{await response.body?.cancel().catch(()=>undefined)}
  },
 }
}
