/** Controlled document/kernel and Azure SDK ports. These prove the bounded
 * source composition, not native RLS, a real provider or recipient acceptance.
 */
import {beforeEach,afterEach,expect,it,vi} from 'vitest'
import {createHash,randomUUID} from 'node:crypto'
import type {RLSTx} from '@/lib/db/with-rls-context'
import type {DocumentProviderReceipt} from '@/lib/documents/provider-copy-contract'
import type {ExitSourceRelation} from '@/db/auth/institution-exit-source-relations'
const m=vi.hoisted(()=>({query:vi.fn(),locate:vi.fn(),targets:vi.fn(),decide:vi.fn(),enforce:vi.fn(),audit:vi.fn(),preview:vi.fn(),administrator:vi.fn(),exitAuthority:vi.fn(),getProperties:vi.fn(),download:vi.fn(),withVersion:vi.fn(),blob:vi.fn(),container:vi.fn()}))
vi.mock('@nzila/blob',()=>({container:m.container}))
vi.mock('@/lib/authority/store/route-adapter',()=>({drizzleExecutor:()=>({query:m.query}),decideCase:m.decide,kernelDeps:{}}))
vi.mock('@/lib/authority/store/enforce',()=>({enforceAuthority:m.enforce}))
vi.mock('@/lib/audit/atomic-audit',()=>({persistAtomicAudit:m.audit}))
vi.mock('@/lib/documents/download-issuance',()=>({locateDocumentDownload:m.locate}))
vi.mock('@/lib/documents/case-document-target',()=>({loadDocumentCaseTargets:m.targets}))
vi.mock('@/lib/documents/provider-copy-custody',()=>({previewDocumentProviderCopyIn:m.preview}))
vi.mock('@/lib/operations/control-authority',()=>({requireOperationalAdministrator:m.administrator}))
vi.mock('../classified-capture',()=>({requireCurrentExitAuthority:m.exitAuthority}))
import {INSTITUTION_DOCUMENT_CHUNK_BYTES,institutionDocumentReader,readInstitutionDocumentChunkIn,previewInstitutionDocumentCandidateIn,assertInstitutionDocumentReleaseIn} from '../institution-document-custody'
import {compileExitDocumentMaterialSql} from '@/db/auth/institution-exit-document-material'
const sha=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex')
const actor={organizationId:randomUUID(),userId:'actual-principal'},programmeId=randomUUID(),documentId=randomUUID(),versionId=randomUUID(),intakeId=randomUUID(),caseId=randomUUID()
const bytes=Buffer.concat([Buffer.alloc(INSTITUTION_DOCUMENT_CHUNK_BYTES,23),Buffer.from('actual-final-generation-bytes')])
const receipt:DocumentProviderReceipt={provider:'azure_blob',origin:'https://ownedstore.blob.core.windows.net',container:'union-eyes',objectName:`documents/${actor.organizationId}/intake/${intakeId}/0123456789abcdef`,versionId:'exact-provider-generation',etag:'"exact-etag"',contentSha256:sha(bytes),sizeBytes:bytes.length,verifiedAt:new Date().toISOString()}
const rule={documentId,versionId,sourceSha256:'a'.repeat(64),custodySha256:'b'.repeat(64),contentSha256:receipt.contentSha256,sizeBytes:bytes.length,informationClass:'union_working' as const,disposition:'portable' as const,authorityReference:'Actual adopted exact document generation fixture'}
const material={documentId,versionId,intakeId,custodyId:randomUUID(),receipt,sourceSha256:rule.sourceSha256,custodySha256:rule.custodySha256,storageKey:receipt.objectName,contentSha256:rule.contentSha256,sizeBytes:rule.sizeBytes,uploadedBy:'different-principal',privacyLabel:null,containsLegalPrivilege:false,thirdPartySensitive:false}
const input={classificationVersionId:randomUUID(),classificationSha256:'c'.repeat(64),document:rule,offset:0}
const properties={versionId:receipt.versionId,etag:receipt.etag,contentLength:receipt.sizeBytes}
const tx={} as RLSTx
async function* body(value:Buffer){for(let offset=0;offset<value.length;offset+=49153)yield value.subarray(offset,offset+49153)}
beforeEach(()=>{
 vi.clearAllMocks();vi.stubEnv('AZURE_STORAGE_ACCOUNT_NAME','ownedstore');vi.stubEnv('AZURE_BLOB_CONTAINER','union-eyes');vi.stubEnv('AZURE_STORAGE_BLOB_ENDPOINT','')
 m.query.mockResolvedValue({rows:[{material}]});m.locate.mockResolvedValue({kind:'located',versionId,blobPath:receipt.objectName,contentHash:rule.contentSha256,sizeBytes:rule.sizeBytes})
 m.targets.mockResolvedValue([{kind:'claim',id:caseId}]);m.decide.mockResolvedValue({effect:'allow'});m.enforce.mockResolvedValue({effect:'allow'});m.audit.mockResolvedValue(undefined)
 m.administrator.mockResolvedValue(undefined);m.exitAuthority.mockResolvedValue(undefined);m.preview.mockResolvedValue({state:'bound_new_upload',resourceId:versionId,documentId,sourceSha256:rule.sourceSha256,custodySha256:rule.custodySha256})
 m.container.mockReturnValue({getBlockBlobClient:m.blob});m.blob.mockReturnValue({withVersion:m.withVersion});m.withVersion.mockReturnValue({url:receipt.origin+'/'+receipt.container+'/'+receipt.objectName+'?versionid='+receipt.versionId,getProperties:m.getProperties,download:m.download})
 m.getProperties.mockResolvedValue(properties);m.download.mockImplementation(async()=>({...properties,readableStreamBody:body(bytes)}))
})
afterEach(()=>vi.unstubAllEnvs())

it('streams and verifies the entire exact provider generation while returning only a bounded resumed range',async()=>{
 const offset=INSTITUTION_DOCUMENT_CHUNK_BYTES,result=await institutionDocumentReader.readVerifiedRange(receipt,{offset,length:bytes.length-offset})
 expect(result.equals(bytes.subarray(offset))).toBe(true)
 expect(m.withVersion).toHaveBeenCalledExactlyOnceWith(receipt.versionId)
 expect(m.download).toHaveBeenCalledExactlyOnceWith(0,undefined,{conditions:{ifMatch:receipt.etag},abortSignal:expect.any(AbortSignal)})
 expect(m.getProperties).toHaveBeenCalledTimes(2)
 for(const call of m.getProperties.mock.calls)expect(call[0]).toEqual({conditions:{ifMatch:receipt.etag},abortSignal:expect.any(AbortSignal)})
})
it.each(['truncated','changed','excess'] as const)('rejects %s bytes before any range can be persisted',async mode=>{
 const changed=mode==='truncated'?bytes.subarray(0,bytes.length-1):mode==='excess'?Buffer.concat([bytes,Buffer.from('!')]):Buffer.alloc(bytes.length)
 m.download.mockResolvedValue({...properties,readableStreamBody:body(changed)})
 await expect(institutionDocumentReader.readVerifiedRange(receipt,{offset:0,length:1})).rejects.toThrow(/EXIT_DOCUMENT_PROVIDER_(BOUNDS|CONTENT_CHANGED)/)
})
it('refuses foreign configured origins and changed ETags or version metadata',async()=>{
 await expect(institutionDocumentReader.readVerifiedRange({...receipt,origin:'https://foreignstore.blob.core.windows.net'},{offset:0,length:1})).rejects.toThrow('EXACT_CONFIGURED_ORIGIN')
 expect(m.download).not.toHaveBeenCalled()
 m.getProperties.mockResolvedValueOnce({...properties,etag:'"changed"'})
 await expect(institutionDocumentReader.readVerifiedRange(receipt,{offset:0,length:1})).rejects.toThrow('PROVIDER_IDENTITY_CHANGED')
 m.getProperties.mockResolvedValueOnce(properties).mockResolvedValueOnce({...properties,versionId:'substituted'})
 await expect(institutionDocumentReader.readVerifiedRange(receipt,{offset:0,length:1})).rejects.toThrow('PROVIDER_IDENTITY_CHANGED')
})
it('refuses a configured SDK client whose actual origin or pinned generation differs from custody',async()=>{
 for(const url of ['https://foreignstore.blob.core.windows.net/'+receipt.container+'/'+receipt.objectName+'?versionid='+receipt.versionId,receipt.origin+'/'+receipt.container+'/'+receipt.objectName+'?versionid=other-generation']){
  m.withVersion.mockReturnValueOnce({url,getProperties:m.getProperties,download:m.download})
  await expect(institutionDocumentReader.readVerifiedRange(receipt,{offset:0,length:1})).rejects.toThrow('PROVIDER_CLIENT_IDENTITY_CHANGED')
 }
 expect(m.getProperties).not.toHaveBeenCalled();expect(m.download).not.toHaveBeenCalled()
})
it('captures exact class-authorized chunks that reconstruct the source digest without provider locators',async()=>{
 const first=await readInstitutionDocumentChunkIn(tx,actor,programmeId,input)
 const last=await readInstitutionDocumentChunkIn(tx,actor,programmeId,{...input,offset:first.nextOffset!})
 const payloads=[first,last].map(part=>JSON.parse(part.plaintext.toString()))
 expect(first.nextOffset).toBe(INSTITUTION_DOCUMENT_CHUNK_BYTES);expect(last.nextOffset).toBeNull()
 expect(sha(Buffer.concat(payloads.map(payload=>Buffer.from(payload.content,'base64'))))).toBe(rule.contentSha256)
 expect(payloads[0]).toMatchObject({schema:'ue.exit-institution-document-chunk.v1',documentId,versionId,informationClass:'union_working',offset:0,contentSha256:rule.contentSha256})
 expect(first.plaintext.length).toBeLessThan(1024*1024)
 expect(first.plaintext.toString()).not.toContain(receipt.objectName);expect(first.plaintext.toString()).not.toContain(receipt.origin);expect(first.plaintext.toString()).not.toContain(receipt.etag)
 expect(m.locate).toHaveBeenCalledTimes(4);expect(m.enforce).toHaveBeenCalledTimes(4);expect(m.audit).toHaveBeenCalledTimes(2)
 for(const call of m.decide.mock.calls)expect(call[1]).toMatchObject({...actor,caseId})
 expect(new Set(m.decide.mock.calls.map(call=>call[1].action))).toEqual(new Set(['case:export_sealed_evidence','case:read_internal']))
})
it.each(['read','export','class'] as const)('refuses a current %s denial before provider IO',async kind=>{
 if(kind==='read')m.locate.mockResolvedValue({kind:'denied',reason:'policy'})
 if(kind==='export')m.decide.mockResolvedValue({effect:'deny'})
 if(kind==='class')m.enforce.mockResolvedValue({effect:'deny'})
 await expect(readInstitutionDocumentChunkIn(tx,actor,programmeId,input)).rejects.toThrow(/EXIT_DOCUMENT_CURRENT_(READ|EXPORT|CLASS)_REQUIRED/)
 expect(m.download).not.toHaveBeenCalled();expect(m.audit).not.toHaveBeenCalled()
})
it('rechecks current source and authority before auditing the captured bytes',async()=>{
 m.query.mockResolvedValueOnce({rows:[{material}]}).mockResolvedValueOnce({rows:[{material:{...material,uploadedBy:'changed-principal'}}]})
 await expect(readInstitutionDocumentChunkIn(tx,actor,programmeId,input)).rejects.toThrow('CURRENT_SOURCE_CHANGED')
 expect(m.download).toHaveBeenCalledTimes(1);expect(m.audit).not.toHaveBeenCalled()
})
it('refuses retained documents, unaligned resume, wrong adopted custody and an unreleasable class',async()=>{
 for(const changed of [{...input,document:{...rule,disposition:'retained' as const}},{...input,offset:1}])await expect(readInstitutionDocumentChunkIn(tx,actor,programmeId,changed)).rejects.toThrow('CAPTURE_BOUNDS')
 m.query.mockResolvedValueOnce({rows:[{material:{...material,custodySha256:'d'.repeat(64)}}]})
 await expect(readInstitutionDocumentChunkIn(tx,actor,programmeId,input)).rejects.toThrow('EXACT_ADOPTED_SOURCE')
 m.query.mockResolvedValue({rows:[{material:{...material,containsLegalPrivilege:true}}]})
 await expect(readInstitutionDocumentChunkIn(tx,actor,programmeId,input)).rejects.toThrow('CURRENT_CLASS_REQUIRED')
 expect(m.download).not.toHaveBeenCalled();expect(m.audit).not.toHaveBeenCalled()
})
it('installs material grants only from the declared complete source family and never gives runtime raw custody access',()=>{
 const absent=compileExitDocumentMaterialSql([])
 expect(absent).toContain('CREATE FUNCTION public.ue_exit_document_material(');expect(absent).not.toContain('GRANT SELECT(')
 const declared=['ue_document_copy_custody','ue_document_copy_bindings','document_versions','documents'].map(table=>({relation:'public.'+table,table,columns:[{name:'id',type:'uuid',notNull:true}],directOrganization:true,ownershipPath:[]})) satisfies ExitSourceRelation[]
 const present=compileExitDocumentMaterialSql(declared)
 expect(present).toContain('CREATE POLICY ue_exit_document_custody');expect(present).toContain('GRANT SELECT(id) ON public.document_versions TO nzila_auth_exit_catalogue_reader')
 expect(present).not.toMatch(/GRANT SELECT[^;]+TO union_eyes_runtime/)
 expect(present).toContain('ue_exit_classification_current');expect(present).toContain('ue_tenant_exit_current_authority')
 expect(present).not.toContain('IF EXISTS(SELECT FROM pg_class')
})
it('previews authorable retained commitments only after current document export and class decisions',async()=>{
 m.query.mockImplementation(async(text:string)=>({rows:text.includes('ORDER BY version_no')?[{id:versionId}]:[{uploadedBy:material.uploadedBy,privacyLabel:null,containsLegalPrivilege:false,thirdPartySensitive:false}]}))
 const candidate=await previewInstitutionDocumentCandidateIn(tx,actor,programmeId,{documentId,versionId})
 expect(candidate).toMatchObject({...rule,disposition:'retained',authorityReference:expect.any(String)})
 expect(Object.keys(candidate).sort()).toEqual(['authorityReference','contentSha256','custodySha256','disposition','documentId','informationClass','sizeBytes','sourceSha256','versionId'])
 expect(JSON.stringify(candidate)).not.toContain(receipt.objectName);expect(JSON.stringify(candidate)).not.toContain(receipt.origin)
 expect(m.administrator).toHaveBeenCalledWith(tx,actor);expect(m.exitAuthority).toHaveBeenCalledWith(tx,actor,programmeId)
})
it('does not preview an old document generation or a document whose export authority was revoked',async()=>{
 m.query.mockResolvedValueOnce({rows:[{id:randomUUID()}]})
 await expect(previewInstitutionDocumentCandidateIn(tx,actor,programmeId,{documentId,versionId})).rejects.toThrow('CURRENT_GENERATION_REQUIRED')
 expect(m.preview).not.toHaveBeenCalled()
 m.query.mockImplementation(async(text:string)=>({rows:text.includes('ORDER BY version_no')?[{id:versionId}]:[{uploadedBy:material.uploadedBy,privacyLabel:null,containsLegalPrivilege:false,thirdPartySensitive:false}]}));m.decide.mockResolvedValue({effect:'deny'})
 await expect(previewInstitutionDocumentCandidateIn(tx,actor,programmeId,{documentId,versionId})).rejects.toThrow('CURRENT_EXPORT_REQUIRED')
 expect(m.download).not.toHaveBeenCalled()
})
it('rechecks case and class authority for every future release admission without provider IO',async()=>{
 await assertInstitutionDocumentReleaseIn(tx,actor,programmeId,{...input,documents:[rule]})
 expect(m.locate).toHaveBeenCalledTimes(1);expect(m.enforce).toHaveBeenCalledTimes(1);expect(m.download).not.toHaveBeenCalled()
 m.decide.mockResolvedValue({effect:'deny'})
 await expect(assertInstitutionDocumentReleaseIn(tx,actor,programmeId,{...input,documents:[rule]})).rejects.toThrow('CURRENT_EXPORT_REQUIRED')
 expect(m.download).not.toHaveBeenCalled();expect(m.audit).not.toHaveBeenCalled()
})
