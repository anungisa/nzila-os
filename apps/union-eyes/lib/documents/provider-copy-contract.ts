import {z} from 'zod'
export const documentProviderReceiptSchema=z.strictObject({
 provider:z.literal('azure_blob'),origin:z.string().regex(/^https:\/\/[a-z0-9]{3,24}\.blob\.core\.windows\.net$/),
 container:z.string().regex(/^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/),objectName:z.string().min(1).max(1024),
 versionId:z.string().min(1).max(512),etag:z.string().min(1).max(256),contentSha256:z.string().regex(/^[a-f0-9]{64}$/),
 sizeBytes:z.int().positive().max(50*1024*1024),verifiedAt:z.iso.datetime(),
}).superRefine((v,ctx)=>{
 if([v.objectName,v.versionId,v.etag].some(s=>/[\x00-\x1f\x7f]/.test(s))||v.objectName.split('/').some(s=>!s||s==='.'||s==='..'||s.includes('\\')))
  ctx.addIssue({code:'custom',message:'Exact plain provider object identity required'})
})
export type DocumentProviderReceipt=z.infer<typeof documentProviderReceiptSchema>
export function assertConfiguredDocumentProvider(receipt:DocumentProviderReceipt){
 const account=process.env.AZURE_STORAGE_ACCOUNT_NAME,container=process.env.AZURE_BLOB_CONTAINER??'union-eyes'
 if(!account||receipt.origin!==`https://${account}.blob.core.windows.net`||receipt.container!==container||process.env.AZURE_STORAGE_BLOB_ENDPOINT)
  throw Error('DOCUMENT_PROVIDER_EXACT_CONFIGURED_ORIGIN_REQUIRED')
}
export function documentCopyCustodyEnabled(){
 const value=process.env.UE_DOCUMENT_COPY_CUSTODY_ENABLED
 if(value===undefined||value==='false')return false
 if(value==='true')return true
 throw Error('UE_DOCUMENT_COPY_CUSTODY_ENABLED must be true or false')
}
export function documentCopyDispositionEnabled(){
 const value=process.env.UE_DOCUMENT_COPY_DISPOSITION_ENABLED
 if(value===undefined||value==='false')return false
 if(value==='true')return true
 throw Error('UE_DOCUMENT_COPY_DISPOSITION_ENABLED must be true or false')
}
export function assertIntakeProviderOwnership(receipt:DocumentProviderReceipt,scope:{organizationId:string;intakeId:string;storageKey:string;contentHash:string;sizeBytes:number}){
 documentProviderReceiptSchema.parse(receipt)
 if(!z.uuid().safeParse(scope.organizationId).success||!z.uuid().safeParse(scope.intakeId).success||
  !new RegExp('^documents/'+scope.organizationId+'/intake/'+scope.intakeId+'/[a-f0-9]{16}$').test(scope.storageKey)||
  receipt.objectName!==scope.storageKey||receipt.contentSha256!==scope.contentHash||receipt.sizeBytes!==scope.sizeBytes)
  throw Error('DOCUMENT_PROVIDER_CUSTODY_SOURCE_BINDING_REQUIRED')
}
