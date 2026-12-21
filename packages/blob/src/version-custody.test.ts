import {beforeEach,afterEach,expect,it,vi} from 'vitest'
const m=vi.hoisted(()=>({upload:vi.fn(),props:vi.fn(),read:vi.fn(),version:vi.fn()}))
vi.mock('@azure/storage-blob',()=>({StorageSharedKeyCredential:class{},BlobServiceClient:class{getContainerClient(){return{getBlockBlobClient:()=>({url:'https://ownedstore.blob.core.windows.net/union-eyes/object',uploadData:m.upload,withVersion:m.version})}}},generateBlobSASQueryParameters:vi.fn(),BlobSASPermissions:{parse:vi.fn()}}))
const {uploadBuffer}=await import('./index')
const bytes=Buffer.from('source-owned-document-copy'),input={container:'union-eyes',blobPath:'documents/owned/intake/key',buffer:bytes,contentType:'application/pdf',createOnly:true,confirmVersion:true}
beforeEach(()=>{vi.clearAllMocks();vi.stubEnv('AZURE_STORAGE_ACCOUNT_NAME','ownedstore');vi.stubEnv('AZURE_STORAGE_ACCOUNT_KEY',Buffer.alloc(32,1).toString('base64'));m.upload.mockResolvedValue({versionId:'exact-v1',etag:'"exact-e1"'});m.version.mockReturnValue({getProperties:m.props,downloadToBuffer:m.read});m.props.mockResolvedValue({versionId:'exact-v1',etag:'"exact-e1"',contentLength:bytes.length});m.read.mockResolvedValue(bytes)})
afterEach(()=>vi.unstubAllEnvs())
it('captures only the acknowledged exact version after ETag-conditioned full byte readback',async()=>{
 const result=await uploadBuffer(input);expect(result.providerReceipt).toMatchObject({provider:'azure_blob',origin:'https://ownedstore.blob.core.windows.net',versionId:'exact-v1',etag:'"exact-e1"',sizeBytes:bytes.length})
 expect(m.version).toHaveBeenCalledExactlyOnceWith('exact-v1');expect(m.read).toHaveBeenCalledExactlyOnceWith(0,bytes.length,{conditions:{ifMatch:'"exact-e1"'}})
})
it('refuses mutable writes and missing upload generation acknowledgement before fabricating custody',async()=>{
 await expect(uploadBuffer({...input,createOnly:false})).rejects.toThrow('CREATE_ONLY');expect(m.upload).not.toHaveBeenCalled()
 m.upload.mockResolvedValue({etag:'"exact-e1"'});await expect(uploadBuffer(input)).rejects.toThrow('VERSION_UNCONFIRMED');expect(m.version).not.toHaveBeenCalled()
})
it.each([{versionId:'foreign-v',etag:'"exact-e1"',contentLength:bytes.length},{versionId:'exact-v1',etag:'"foreign-e"',contentLength:bytes.length},{versionId:'exact-v1',etag:'"exact-e1"',contentLength:bytes.length+1}])('refuses substituted actual provider identity/length %#',async props=>{m.props.mockResolvedValue(props);await expect(uploadBuffer(input)).rejects.toThrow('VERSION_UNCONFIRMED');expect(m.read).not.toHaveBeenCalled()})
it('refuses same-length content substitution without issuing a receipt',async()=>{m.read.mockResolvedValue(Buffer.alloc(bytes.length,0));await expect(uploadBuffer(input)).rejects.toThrow('CONTENT_UNCONFIRMED')})
