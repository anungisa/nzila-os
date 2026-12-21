import {beforeEach,afterEach,expect,it,vi} from 'vitest'
import {randomUUID,createHash} from 'node:crypto'
const m=vi.hoisted(()=>({getProperties:vi.fn(),downloadToBuffer:vi.fn(),delete:vi.fn(),withVersion:vi.fn(),blob:vi.fn(),container:vi.fn()}))
vi.mock('@nzila/blob',()=>({container:m.container}))
import {deleteExactDocumentProviderCopy} from '../document-provider-storage'
const bytes=Buffer.from('owned-version-bytes'),receipt={provider:'azure_blob',origin:'https://ownedstore.blob.core.windows.net',container:'union-eyes',objectName:`documents/${randomUUID()}/intake/${randomUUID()}/0123456789abcdef`,versionId:'provider-v1',etag:'"provider-e1"',contentSha256:createHash('sha256').update(bytes).digest('hex'),sizeBytes:bytes.length,verifiedAt:new Date().toISOString()}
beforeEach(()=>{vi.clearAllMocks();vi.stubEnv('AZURE_STORAGE_ACCOUNT_NAME','ownedstore');vi.stubEnv('AZURE_BLOB_CONTAINER','union-eyes');m.container.mockReturnValue({getBlockBlobClient:m.blob});m.blob.mockReturnValue({withVersion:m.withVersion});m.withVersion.mockReturnValue({getProperties:m.getProperties,downloadToBuffer:m.downloadToBuffer,delete:m.delete});m.getProperties.mockResolvedValueOnce({versionId:receipt.versionId,etag:receipt.etag,contentLength:bytes.length});m.downloadToBuffer.mockResolvedValue(bytes);m.delete.mockResolvedValue({});m.getProperties.mockRejectedValue(Object.assign(Error('absent'),{statusCode:404}))})
afterEach(()=>vi.unstubAllEnvs())
it('deletes only the exact positively authenticated generation with conditional ETag and verifies absence',async()=>{
 expect(await deleteExactDocumentProviderCopy(receipt,{prepared:true})).toMatchObject({state:'absence_verified',deleteAttempted:true})
 expect(m.withVersion).toHaveBeenCalledExactlyOnceWith(receipt.versionId);expect(m.delete).toHaveBeenCalledExactlyOnceWith({conditions:{ifMatch:receipt.etag},abortSignal:expect.any(AbortSignal)})
})
it.each([{legalHold:true},{immutabilityPolicyMode:'Locked'},{immutabilityPolicyExpiresOn:new Date('2099-01-01')}])('retains a lawful provider hold/immutable generation %#',async policy=>{m.getProperties.mockReset().mockResolvedValue({...policy,versionId:receipt.versionId,etag:receipt.etag,contentLength:bytes.length});expect(await deleteExactDocumentProviderCopy(receipt,{prepared:true})).toMatchObject({state:'retained_provider_hold'});expect(m.delete).not.toHaveBeenCalled()})
it('reconciles an already absent prepared generation without replaying delete',async()=>{m.getProperties.mockReset().mockRejectedValue({statusCode:404});expect(await deleteExactDocumentProviderCopy(receipt,{prepared:true})).toMatchObject({state:'already_absent_after_prepared',deleteAttempted:false});expect(m.delete).not.toHaveBeenCalled()})
it('never accepts an unprepared absent generation as successful disposal',async()=>{m.getProperties.mockReset().mockRejectedValue({statusCode:404});expect(await deleteExactDocumentProviderCopy(receipt,{prepared:false})).toMatchObject({state:'missing_unverified'});expect(m.delete).not.toHaveBeenCalled()})
it('refuses content/hash/generation substitution and foreign configured origins',async()=>{
 m.downloadToBuffer.mockResolvedValue(Buffer.alloc(bytes.length));expect(await deleteExactDocumentProviderCopy(receipt,{prepared:true})).toMatchObject({state:'content_or_identity_conflict'});expect(m.delete).not.toHaveBeenCalled()
 await expect(deleteExactDocumentProviderCopy({...receipt,origin:'https://foreignstore.blob.core.windows.net'},{prepared:true})).rejects.toThrow('EXACT_CONFIGURED_ORIGIN')
})
it.each([undefined,'ContainerBeingDeleted','BlobArchived','BlobImmutableDueToPolicy'])('keeps an initial409 read without exact identity unverified (%s)',async errorCode=>{
 m.getProperties.mockReset().mockRejectedValue({statusCode:409,code:errorCode})
 expect(await deleteExactDocumentProviderCopy(receipt,{prepared:true})).toMatchObject({state:'provider_unavailable',deleteAttempted:false})
 expect(m.downloadToBuffer).not.toHaveBeenCalled();expect(m.delete).not.toHaveBeenCalled()
})
it.each([undefined,'ContainerBeingDeleted','LeaseIdMismatchWithLeaseOperation','BlobOperationNotSupported'])('keeps an unclassified409 deletion retryable after a positive exact read (%s)',async errorCode=>{
 m.delete.mockRejectedValue({statusCode:409,code:errorCode})
 expect(await deleteExactDocumentProviderCopy(receipt,{prepared:true})).toMatchObject({state:'provider_unavailable',deleteAttempted:true})
 expect(m.downloadToBuffer).toHaveBeenCalledTimes(1);expect(m.delete).toHaveBeenCalledTimes(1)
})
it.each([{code:'BlobImmutableDueToPolicy'},{details:{errorCode:'BlobImmutableDueToLegalHold'}}])('retains a specifically verified immutable provider rejection after exact read %j',async details=>{
 m.delete.mockRejectedValue({statusCode:409,...details})
 expect(await deleteExactDocumentProviderCopy(receipt,{prepared:true})).toMatchObject({state:'retained_provider_hold',deleteAttempted:true})
 expect(m.downloadToBuffer).toHaveBeenCalledTimes(1);expect(m.delete).toHaveBeenCalledTimes(1)
})
it('refuses conflicting provider error identities instead of recording a terminal hold',async()=>{
 m.delete.mockRejectedValue({statusCode:409,code:'ContainerBeingDeleted',details:{errorCode:'BlobImmutableDueToPolicy'}})
 expect(await deleteExactDocumentProviderCopy(receipt,{prepared:true})).toMatchObject({state:'provider_unavailable',deleteAttempted:true})
})
