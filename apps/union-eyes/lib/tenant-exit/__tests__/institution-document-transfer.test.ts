/** Actual capture/checkpoint/sealed-part/transfer/capsule/recipient functions.
 * Canonical SQL/adoption and Azure SDK storage are controlled ports; this is
 * component integration, not native, served or real-provider qualification.
 */
import {beforeEach,afterEach,expect,it,vi} from 'vitest'
import {createHash,generateKeyPairSync,randomUUID} from 'node:crypto'
import {PgDialect} from 'drizzle-orm/pg-core'
import type {SQL} from 'drizzle-orm'
import type {RLSTx} from '@/lib/db/with-rls-context'
const m=vi.hoisted(()=>({query:vi.fn(),approval:vi.fn(),inventory:vi.fn(),catalogue:vi.fn(),history:vi.fn(),locate:vi.fn(),targets:vi.fn(),case:vi.fn(),class:vi.fn(),audit:vi.fn(),container:vi.fn(),blob:vi.fn(),withVersion:vi.fn(),properties:vi.fn(),download:vi.fn()}))
vi.mock('@nzila/blob',()=>({container:m.container}))
vi.mock('@/lib/authority/store/route-adapter',()=>({drizzleExecutor:()=>({query:m.query}),decideCase:m.case,kernelDeps:{}}))
vi.mock('@/lib/authority/store/facts',()=>({loadIssuanceApproval:m.approval}))
vi.mock('@/lib/authority/store/governance-instruments',async original=>({...await original<typeof import('@/lib/authority/store/governance-instruments')>(),readInstrumentHistory:m.history}))
vi.mock('@/lib/authority/store/enforce',()=>({enforceAuthority:m.class}))
vi.mock('@/lib/audit/atomic-audit',()=>({persistAtomicAudit:m.audit}))
vi.mock('@/lib/operations/control-authority',()=>({requireOperationalAdministrator:vi.fn().mockResolvedValue(undefined)}))
vi.mock('@/lib/retention/information-inventory',()=>({readInformationInventory:m.inventory}))
vi.mock('@/db/auth/tenant-exit-portability-privacy',()=>({assertExitPortabilityPrivacyIn:vi.fn().mockResolvedValue(undefined),exitPortabilityVersionGuardIn:vi.fn().mockResolvedValue(true)}))
vi.mock('../classified-capture',()=>({requireCurrentExitAuthority:vi.fn().mockResolvedValue(undefined)}))
vi.mock('../institution-catalogue',()=>({readInstitutionCatalogue:m.catalogue,assertCatalogueClassification:vi.fn()}))
vi.mock('@/lib/documents/download-issuance',()=>({locateDocumentDownload:m.locate}))
vi.mock('@/lib/documents/case-document-target',()=>({loadDocumentCaseTargets:m.targets}))
import {captureInstitutionBatch} from '../institution-capture'
import {prepareInstitutionTransfer,uploadInstitutionTransfer,type InstitutionTransferPorts} from '../institution-transfer'
import {readInstitutionRecipientExport} from '../institution-key-capsule'
import {openPart,sealPart,type StoredPart,type OrganizationExportManifest} from '../organization-export'
import {instrumentContentHash} from '@/lib/authority/store/governance-instruments'
import {INSTITUTION_DOCUMENT_CHUNK_BYTES} from '../institution-document-custody-contract'
import {providerTransferWitnessKeyDigest} from '../provider-transfer-verification'
import type {InstitutionClassification} from '../institution-catalogue-contract'
import {readOrganizationManifest} from '../organization-export-verification'
const sha=(value:Uint8Array|string)=>createHash('sha256').update(value).digest('hex'),secret='owned-component-storage-key-'.repeat(3)
const actor={organizationId:randomUUID(),userId:'fixture-exporter'},programmeId=randomUUID(),classificationId=randomUUID(),classificationRequest=randomUUID(),enrollmentId=randomUUID(),enrollmentRequest=randomUUID(),operationId=randomUUID(),inventoryId=randomUUID(),documentId=randomUUID(),versionId=randomUUID(),intakeId=randomUUID(),caseId=randomUUID(),custodyId=randomUUID()
const recipient=generateKeyPairSync('rsa',{modulusLength:2048}),recipientSigning=generateKeyPairSync('ed25519'),destination=generateKeyPairSync('ed25519'),witness=generateKeyPairSync('ed25519')
const encryptionDer=recipient.publicKey.export({format:'der',type:'spki'}),encryptionSha=sha(encryptionDer),sourceBytes=Buffer.concat([Buffer.alloc(INSTITUTION_DOCUMENT_CHUNK_BYTES,37),Buffer.from('resumed institution document ending')])
const receipt={provider:'azure_blob',origin:'https://ownedstore.blob.core.windows.net',container:'union-eyes',objectName:`documents/${actor.organizationId}/intake/${intakeId}/0123456789abcdef`,versionId:'retained-provider-v1',etag:'"retained-etag"',contentSha256:sha(sourceBytes),sizeBytes:sourceBytes.length,verifiedAt:new Date().toISOString()}
const document={documentId,versionId,sourceSha256:'b'.repeat(64),custodySha256:'c'.repeat(64),contentSha256:receipt.contentSha256,sizeBytes:sourceBytes.length,informationClass:'union_working' as const,disposition:'portable' as const,authorityReference:'Synthetic independently adopted exact-generation document fixture'}
let plan:InstitutionClassification,parts:StoredPart[],events:{id:string;operationId:string;type:string;payload:Record<string,unknown>}[],programme:{phase:string;manifest_text:string;manifest_sha256:string;content_sha256:string;export_parts:number},objects:Map<string,{bytes:Buffer;versionId:string;etag:string}>,ports:InstitutionTransferPorts
const tx={execute:async(statement:SQL)=>{
 const query=new PgDialect().sqlToQuery(statement),p=query.params
 if(!query.sql.includes('INSERT INTO ue_tenant_exit_export_parts'))throw Error('Unexpected controlled execute: '+query.sql)
 parts.push({id:p[0] as string,sequence:p[3] as number,relation:p[4] as string,row_count:p[5] as number,plaintext_sha256:p[6] as string,plaintext_bytes:p[7] as number,nonce:p[8] as string,tag:p[9] as string,ciphertext:Buffer.from(p[10] as Buffer)})
 return []
}} as unknown as RLSTx
const classificationVersion=()=>({id:classificationId,version:1,content:plan,contentSha256:instrumentContentHash(plan),authoredBy:'independent-author',approvedBy:'reviewer-one',approvedAt:new Date(Date.now()-60000).toISOString(),approvalRequestId:classificationRequest})
function enrollmentVersion(){
 const now=Date.now(),content={schema:'ue.exit-transfer-enrollment.v1',state:'active',organizationId:actor.organizationId,programmeId,operationId,manifestSha256:programme.manifest_sha256,initiatedBy:actor.userId,providerPrincipalId:'provider',
  recipient:{principalId:plan.recipientId,enrollmentId:randomUUID(),spkiDerBase64:recipientSigning.publicKey.export({format:'der',type:'spki'}).toString('base64'),encryption:{algorithm:'RSA-OAEP-256',spkiDerBase64:encryptionDer.toString('base64'),sha256:encryptionSha}},
  destination:{principalId:plan.destinationId,enrollmentId:randomUUID(),spkiDerBase64:destination.publicKey.export({format:'der',type:'spki'}).toString('base64')},witnessId:'independent-witness',witnessKeySha256:providerTransferWitnessKeyDigest(witness.publicKey),validFrom:now-120000,expiresAt:plan.expiresAt,minimumRetentionUntil:plan.expiresAt+3600000,sourceInstrument:'Synthetic independently adopted recipient identity and encryption fixture'}
 return {id:enrollmentId,content,contentSha256:instrumentContentHash(content),authoredBy:'identity-author',approvedBy:'reviewer-one',approvedAt:new Date(now-60000).toISOString(),approvalRequestId:enrollmentRequest}
}
let enrolled:ReturnType<typeof enrollmentVersion>
async function* stream(){for(let offset=0;offset<sourceBytes.length;offset+=65536)yield sourceBytes.subarray(offset,offset+65536)}
beforeEach(()=>{
 vi.clearAllMocks();vi.stubEnv('AZURE_STORAGE_ACCOUNT_NAME','ownedstore');vi.stubEnv('AZURE_BLOB_CONTAINER','union-eyes');vi.stubEnv('AZURE_STORAGE_BLOB_ENDPOINT','')
 parts=[];events=[];objects=new Map();programme={phase:'authorized',manifest_text:'',manifest_sha256:'',content_sha256:'',export_parts:0}
 const now=Date.now();plan={schema:'ue.exit-institution-classification.v1',state:'active',organizationId:actor.organizationId,programmeId,capturePrincipalId:actor.userId,purpose:'institutional_successor',recipientId:'recipient',destinationId:'destination',transferOperationId:operationId,recipientEncryption:{algorithm:'RSA-OAEP-256',sha256:encryptionSha},informationInventory:{versionId:inventoryId,contentSha256:'d'.repeat(64)},catalogueSha256:'e'.repeat(64),validFrom:now-120000,expiresAt:now+3600000,documents:[document,{...document,documentId:randomUUID(),versionId:randomUUID(),disposition:'retained'},{...document,documentId:randomUUID(),versionId:randomUUID(),disposition:'excluded'}],relations:[],sourceInstrument:'Synthetic independent whole catalogue and document generation adoption fixture'}
 m.approval.mockImplementation(async(_exec:unknown,_org:string,id:string)=>({status:'satisfied',subjectType:'instrument_version',subjectId:id===classificationRequest?classificationId:enrollmentId,approvingLines:['reviewer-one','reviewer-two']}))
 m.inventory.mockResolvedValue({state:'adopted',version:{id:inventoryId,digest:'d'.repeat(64)}});m.catalogue.mockResolvedValue({relations:[],catalogueSha256:plan.catalogueSha256})
 m.history.mockImplementation(async()=>({current:enrolled}))
 m.locate.mockResolvedValue({kind:'located',versionId,blobPath:receipt.objectName,contentHash:document.contentSha256,sizeBytes:document.sizeBytes});m.targets.mockResolvedValue([{kind:'claim',id:caseId}]);m.case.mockResolvedValue({effect:'allow'});m.class.mockResolvedValue({effect:'allow'});m.audit.mockResolvedValue(undefined)
 m.container.mockReturnValue({getBlockBlobClient:m.blob});m.blob.mockReturnValue({withVersion:m.withVersion});m.withVersion.mockReturnValue({url:receipt.origin+'/'+receipt.container+'/'+receipt.objectName+'?versionid='+receipt.versionId,getProperties:m.properties,download:m.download})
 const properties={versionId:receipt.versionId,etag:receipt.etag,contentLength:sourceBytes.length};m.properties.mockResolvedValue(properties);m.download.mockImplementation(async()=>({...properties,readableStreamBody:stream()}))
 m.query.mockImplementation(async(query:string,p:unknown[]=[])=>{
  if(query.includes('pg_advisory_xact_lock'))return{rows:[]}
  if(query.includes('SELECT id::text,version,content,content_sha256'))return{rows:[classificationVersion()]}
  if(query.includes('ue_exit_classification_current'))return{rows:[{allowed:true}]}
  if(query.includes('ue_exit_document_material'))return{rows:[{material:{documentId,versionId,intakeId,custodyId,receipt,sourceSha256:document.sourceSha256,custodySha256:document.custodySha256,storageKey:receipt.objectName,contentSha256:document.contentSha256,sizeBytes:document.sizeBytes,uploadedBy:'source-uploader',privacyLabel:null,containsLegalPrivilege:false,thirdPartySensitive:false}}]}
  if(query.includes('ue_exit_begin_source_freeze'))return{rows:[{frozen:true}]}
  if(query.includes('FROM public.ue_tenant_exit_programmes'))return{rows:[programme]}
  if(query.startsWith('UPDATE public.ue_tenant_exit_programmes')){programme={phase:'exported',manifest_text:p[3] as string,manifest_sha256:sha(p[3] as string),content_sha256:p[4] as string,export_parts:p[5] as number};return{rows:[]}}
  if(query.includes('FROM public.ue_tenant_exit_export_parts'))return{rows:query.includes('ORDER BY sequence')?parts.map(part=>({...part})):parts.filter(part=>part.sequence===p[2])}
  if(query.startsWith('INSERT INTO public.ue_tenant_exit_lifecycle_events')){
   const checkpoint=query.includes("'capture_checkpoint'");events.push({id:p[0] as string,operationId:p[3] as string,type:checkpoint?'capture_checkpoint':p[4] as string,payload:JSON.parse(p[checkpoint?5:6] as string)});return{rows:[]}
  }
  if(query.includes('FROM public.ue_tenant_exit_lifecycle_events')){
   const type=query.includes("event_type='capture_checkpoint'")?'capture_checkpoint':query.includes("event_type='transfer_prepared'")?'transfer_prepared':query.includes("event_type='transfer_upload_checkpoint'")?'transfer_upload_checkpoint':p[3]
   const found=[...events].reverse().find(event=>event.type===type&&(type==='capture_checkpoint'||type==='transfer_upload_checkpoint'||event.operationId===p[2]))
   return{rows:found?[{id:found.id,payload:structuredClone(found.payload)}]:[]}
  }
  throw Error('Unexpected controlled query: '+query)
 })
 ports={transaction:async work=>work(tx),secret,witnessKey:{witnessId:'independent-witness',publicKey:witness.publicKey},provider:{providerPrincipalId:'provider',destinationId:'destination',
  async writeImmutableVersion(target,wire){const existing=objects.get(target.objectId),object=existing??{bytes:Buffer.from(wire),versionId:'immutable-v1',etag:'"'+target.objectId+'"'};if(existing&&!existing.bytes.equals(Buffer.from(wire)))throw Error('immutable conflict');objects.set(target.objectId,object);return{objectId:target.objectId,versionId:object.versionId,etag:object.etag}},
  async inspectImmutableVersion(target){const object=objects.get(target.objectId);return object?{versionId:object.versionId,etag:object.etag,bytes:object.bytes.length,immutability:'locked',lockedUntil:plan.expiresAt+7200000}:null},
  async readImmutableVersion(target,options){const object=objects.get(target.objectId);if(!object)return null;if(object.etag!==options.ifMatch||object.bytes.length>options.maxBytes)throw Error('exact object required');return{versionId:object.versionId,etag:object.etag,bytes:Buffer.from(object.bytes)}},
 }}
})
afterEach(()=>vi.unstubAllEnvs())
async function captured(){
 const first=await captureInstitutionBatch(tx,actor,programmeId,{maxParts:1,secret});expect(first).toMatchObject({finished:false,partsPersisted:1})
 const second=await captureInstitutionBatch(tx,actor,programmeId,{maxParts:1,secret});expect(second).toMatchObject({finished:false,partsPersisted:2})
 const third=await captureInstitutionBatch(tx,actor,programmeId,{maxParts:1,secret});expect(third).toMatchObject({finished:true,partsPersisted:3})
 enrolled=enrollmentVersion()
 return JSON.parse(programme.manifest_text) as OrganizationExportManifest
}
async function rewritten(change:(payload:Record<string,unknown>)=>Record<string,unknown>){
 const part=parts[0],plaintext=Buffer.from(JSON.stringify(change(JSON.parse(openPart(actor.organizationId,programmeId,part,secret).toString('utf8'))))+'\n'),sealed=sealPart(actor.organizationId,programmeId,{id:part.id,sequence:part.sequence,relation:part.relation,rows:part.row_count,plaintext},secret)
 parts[0]={...part,plaintext_sha256:sealed.sha256,plaintext_bytes:sealed.bytes,nonce:sealed.nonce,tag:sealed.tag,ciphertext:sealed.ciphertext}
 const manifest=JSON.parse(programme.manifest_text) as OrganizationExportManifest;manifest.parts[0]={...manifest.parts[0],sha256:sealed.sha256,bytes:sealed.bytes}
 programme.manifest_text=JSON.stringify(manifest);programme.manifest_sha256=sha(programme.manifest_text);programme.content_sha256=sha(Buffer.concat(parts.map(stored=>openPart(actor.organizationId,programmeId,stored,secret))));enrolled=enrollmentVersion()
}
async function uploaded(){const attempt=await prepareInstitutionTransfer(ports,actor,programmeId,operationId);const first=await uploadInstitutionTransfer(ports,actor,programmeId,operationId,{maxObjects:1});expect(first).toMatchObject({uploadedParts:1,finished:false});const final=await uploadInstitutionTransfer(ports,actor,programmeId,operationId,{maxObjects:2});expect(final).toMatchObject({uploadedParts:3,finished:true});return{attempt,final}}

it('resumes actual document capture, validates its complete manifest, uploads and decrypts both chunks with the enrolled RSA recipient',async()=>{
 const manifest=await captured()
 expect(manifest.attachments).toMatchObject({documents:3,read:1,bytes:sourceBytes.length,failures:[],generations:[{documentId,versionId,chunkCount:2}],retained:[{documentId:plan.documents[1].documentId}],excluded:[{documentId:plan.documents[2].documentId}]})
 const {attempt,final}=await uploaded(),received:Record<string,unknown>[]=[]
 const result=await readInstitutionRecipientExport({attempt,capsuleBytes:objects.get(final.capsule!.objectId)!.bytes,recipientPrivateKey:recipient.privateKey,readObject:async object=>objects.get(object.objectId)!.bytes,stagePart:async part=>{if(part.relation.startsWith('institution-document:'))received.push(JSON.parse(part.plaintext.toString('utf8')))}})
 expect(result).toMatchObject({partsVerified:3,contentSha256:programme.content_sha256,organizationComplete:false})
 expect(received.map(chunk=>chunk.offset)).toEqual([0,INSTITUTION_DOCUMENT_CHUNK_BYTES])
 expect(Buffer.concat(received.map(chunk=>Buffer.from(chunk.content as string,'base64'))).equals(sourceBytes)).toBe(true)
 expect(received[0]).toMatchObject({recipientId:plan.recipientId,destinationId:plan.destinationId,documentId,versionId,sourceSha256:document.sourceSha256,custodySha256:document.custodySha256,contentSha256:document.contentSha256})
 expect(objects.size).toBe(4)
})
it.each(['recipientId','destinationId','organizationId','programmeId','classificationVersionId','classificationSha256','schema','sourceSha256','custodySha256','contentSha256','totalBytes','informationClass','offset','bytes','chunkSha256','content'] as const)('refuses changed document %s through the actual transfer loader before provider upload',async field=>{
 await captured();await rewritten(payload=>({...payload,[field]:field==='schema'?'ue.unknown.v1':field==='offset'?1:field==='bytes'?1:field==='totalBytes'?sourceBytes.length+1:field==='informationClass'?'privileged':field==='content'?'AA==':field.endsWith('Sha256')?'f'.repeat(64):field.endsWith('Id')?randomUUID():'changed'}))
 await prepareInstitutionTransfer(ports,actor,programmeId,operationId)
 await expect(uploadInstitutionTransfer(ports,actor,programmeId,operationId,{maxObjects:1})).rejects.toThrow()
 expect(objects.size).toBe(0)
})
it('checks the reconstructed whole-document digest before the recipient can publish authenticated chunks',async()=>{
 await captured();await rewritten(payload=>{const changed=Buffer.from(payload.content as string,'base64');changed[0]^=1;return{...payload,content:changed.toString('base64'),chunkSha256:sha(changed)}})
 const {attempt,final}=await uploaded()
 await expect(readInstitutionRecipientExport({attempt,capsuleBytes:objects.get(final.capsule!.objectId)!.bytes,recipientPrivateKey:recipient.privateKey,readObject:async object=>objects.get(object.objectId)!.bytes,stagePart:async()=>{}})).rejects.toThrow('EXIT_RECIPIENT_DOCUMENT_AGGREGATE_INVALID')
})
it('refuses an older raw source-row key through the actual transfer loader',async()=>{
 await captured();await rewritten(payload=>({...payload,schema:'ue.exit-institution-row.v1',key:'["unselected-private-user-id"]'}))
 await prepareInstitutionTransfer(ports,actor,programmeId,operationId)
 await expect(uploadInstitutionTransfer(ports,actor,programmeId,operationId,{maxObjects:1})).rejects.toThrow('EXIT_TRANSFER_ROW_IDENTITY_CHANGED')
 expect(objects.size).toBe(0)
})
it('refuses missing or repeated generation chunks and incorrect retained accounting in the manifest reader',async()=>{
 const manifest=await captured(),binding={organizationId:actor.organizationId,programmeId,partCount:3}
 expect(readOrganizationManifest(manifest,binding)).not.toBeNull()
 const incomplete=structuredClone(manifest);incomplete.attachments.generations![0].chunkCount=1
 expect(readOrganizationManifest(incomplete,binding)).toBeNull()
 const repeated=structuredClone(manifest);repeated.parts[1].relation=repeated.parts[0].relation
 expect(readOrganizationManifest(repeated,binding)).toBeNull()
 const unaccounted=structuredClone(manifest);unaccounted.attachments.retained=[]
 expect(readOrganizationManifest(unaccounted,binding)).toBeNull()
})
