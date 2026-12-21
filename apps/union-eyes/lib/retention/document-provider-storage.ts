/** Exact ordinary intake generations only. Never deletes a current locator, snapshots, all versions, NAR or backups. */
import {createHash} from 'node:crypto'
import {container} from '@nzila/blob'
import {documentProviderReceiptSchema,assertConfiguredDocumentProvider,type DocumentProviderReceipt} from '@/lib/documents/provider-copy-contract'
export type DocumentCopyProviderOutcome={state:'absence_verified'|'already_absent_after_prepared'|'retained_provider_hold'|'missing_unverified'|'provider_unavailable'|'content_or_identity_conflict';deleteAttempted:boolean;evidenceSha256:string}
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const code=(e:unknown)=>(e as {statusCode?:number}|null)?.statusCode
const immutableBlobErrors=new Set(['BlobImmutableDueToLegalHold','BlobImmutableDueToPolicy'])
function verifiedHoldRejection(error:unknown){
 if(code(error)!==409||typeof error!=='object'||error===null)return false
 const source=error as {code?:unknown;details?:{errorCode?:unknown}},codes=[source.code,source.details?.errorCode].filter((value):value is string=>typeof value==='string'&&value.length>0)
 return codes.length>0&&codes.every(value=>immutableBlobErrors.has(value))
}
export async function deleteExactDocumentProviderCopy(value:unknown,options:{prepared:boolean;signal?:AbortSignal}):Promise<DocumentCopyProviderOutcome>{
 const receipt:DocumentProviderReceipt=documentProviderReceiptSchema.parse(value);assertConfiguredDocumentProvider(receipt)
 if(!/^documents\/[a-f0-9-]{36}\/intake\/[a-f0-9-]{36}\/[a-f0-9]{16}$/.test(receipt.objectName))throw Error('DOCUMENT_COPY_NON_INTAKE_OBJECT_REFUSED')
 const signal=options.signal?AbortSignal.any([options.signal,AbortSignal.timeout(20000)]):AbortSignal.timeout(20000)
 const exact=container(receipt.container).getBlockBlobClient(receipt.objectName).withVersion(receipt.versionId)
 const result=(state:DocumentCopyProviderOutcome['state'],deleteAttempted=false)=>({state,deleteAttempted,evidenceSha256:digest([state,deleteAttempted,receipt.origin,receipt.container,receipt.objectName,receipt.versionId,receipt.etag,receipt.contentSha256])})
 let props
 try{props=await exact.getProperties({conditions:{ifMatch:receipt.etag},abortSignal:signal})}
 // No failed first read establishes exact-version presence, even a409 response.
 catch(error){return code(error)===404?result(options.prepared?'already_absent_after_prepared':'missing_unverified'):result('provider_unavailable')}
 if(props.versionId!==receipt.versionId||props.etag!==receipt.etag||props.contentLength!==receipt.sizeBytes)return result('content_or_identity_conflict')
 if(props.legalHold===true||props.immutabilityPolicyMode==='Locked'||props.immutabilityPolicyExpiresOn)return result('retained_provider_hold')
 try{
  const bytes=await exact.downloadToBuffer(0,receipt.sizeBytes,{conditions:{ifMatch:receipt.etag},abortSignal:signal})
  if(bytes.length!==receipt.sizeBytes||createHash('sha256').update(bytes).digest('hex')!==receipt.contentSha256)return result('content_or_identity_conflict')
 }catch{return result('provider_unavailable')}
 if(!options.prepared)return result('missing_unverified') // Positive reads alone never authorize deletion.
 try{await exact.delete({conditions:{ifMatch:receipt.etag},abortSignal:signal})}
 // Azure also uses409 for leases, tiers, containers and unsupported operations.
 // A terminal retained hold needs both the prior exact read and its specific code.
 catch(error){if(verifiedHoldRejection(error))return result('retained_provider_hold',true);if(code(error)!==404)return result('provider_unavailable',true)}
 try{await exact.getProperties({abortSignal:signal});return result('content_or_identity_conflict',true)}
 catch(error){return code(error)===404?result('absence_verified',true):result('provider_unavailable',true)}
}
