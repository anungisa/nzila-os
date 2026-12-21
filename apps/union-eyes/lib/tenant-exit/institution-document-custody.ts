import {createHash} from 'node:crypto'
import {container} from '@nzila/blob'
import {z} from 'zod'
import type {RLSTx} from '@/lib/db/with-rls-context'
import {drizzleExecutor,decideCase,kernelDeps} from '@/lib/authority/store/route-adapter'
import {persistAtomicAudit} from '@/lib/audit/atomic-audit'
import {classifyDocument,actionForClass} from '@/lib/authority/document-class'
import {enforceAuthority} from '@/lib/authority/store/enforce'
import {locateDocumentDownload} from '@/lib/documents/download-issuance'
import {loadDocumentCaseTargets} from '@/lib/documents/case-document-target'
import {previewDocumentProviderCopyIn} from '@/lib/documents/provider-copy-custody'
import {requireOperationalAdministrator} from '@/lib/operations/control-authority'
import {documentProviderReceiptSchema,assertConfiguredDocumentProvider,assertIntakeProviderOwnership,type DocumentProviderReceipt} from '@/lib/documents/provider-copy-contract'
import {institutionDocumentRuleSchema,institutionDocumentChunkSchema,INSTITUTION_DOCUMENT_CHUNK_BYTES,type InstitutionDocumentRule} from './institution-document-custody-contract'
import type {TenantExitActor} from './contract'
import {requireCurrentExitAuthority} from './classified-capture'

export {INSTITUTION_DOCUMENT_CHUNK_BYTES} from './institution-document-custody-contract'
const digest=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex')
const hash=z.string().regex(/^[a-f0-9]{64}$/)
/** Only the owning capture admission supplies these delivery principals. The
 * transfer loader independently compares them with the latest exact adoption.
 */
export function bindInstitutionDocumentChunkForTransfer(plaintext:Buffer,binding:{recipientId:string;destinationId:string}){
 const parsed=JSON.parse(plaintext.toString('utf8'))
 if(parsed.recipientId!==undefined&&parsed.recipientId!==binding.recipientId||parsed.destinationId!==undefined&&parsed.destinationId!==binding.destinationId)throw Error('EXIT_DOCUMENT_TRANSFER_BINDING_CHANGED')
 return Buffer.from(JSON.stringify(institutionDocumentChunkSchema.parse({...parsed,...binding}))+'\n')
}
const materialSchema=z.strictObject({documentId:z.uuid(),versionId:z.uuid(),intakeId:z.uuid(),custodyId:z.uuid(),receipt:documentProviderReceiptSchema,
 sourceSha256:hash,custodySha256:hash,storageKey:z.string().min(1).max(1024),contentSha256:hash,sizeBytes:z.int().positive().max(50*1024*1024),
 uploadedBy:z.string().nullable(),privacyLabel:z.string().nullable(),containsLegalPrivilege:z.boolean(),thirdPartySensitive:z.boolean()})

export interface InstitutionDocumentReader {
 /** A successful read verifies the complete exact generation before returning
  * only this bounded range; a prefix alone is never durable export evidence.
  */
 readVerifiedRange(receipt:DocumentProviderReceipt,input:{offset:number;length:number;signal?:AbortSignal}):Promise<Buffer>
}

/** Uses the established configured Azure client. No caller supplies an origin,
 * credential, URL or current-generation fallback. Every resumable chunk verifies
 * the full object while retaining at most one chunk and one SDK stream buffer.
 */
export const institutionDocumentReader:InstitutionDocumentReader={
 async readVerifiedRange(value,input){
  const receipt=documentProviderReceiptSchema.parse(value);assertConfiguredDocumentProvider(receipt)
  if(!Number.isSafeInteger(input.offset)||input.offset<0||!Number.isSafeInteger(input.length)||input.length<1||input.length>INSTITUTION_DOCUMENT_CHUNK_BYTES||input.offset+input.length>receipt.sizeBytes)throw Error('EXIT_DOCUMENT_RANGE_BOUNDS')
  const signal=input.signal?AbortSignal.any([input.signal,AbortSignal.timeout(20000)]):AbortSignal.timeout(20000)
  const object=container(receipt.container).getBlockBlobClient(receipt.objectName).withVersion(receipt.versionId)
  const address=new URL(object.url)
  if(address.origin!==receipt.origin||address.username||address.password||decodeURIComponent(address.pathname)!=='/'+receipt.container+'/'+receipt.objectName||address.searchParams.get('versionid')!==receipt.versionId)throw Error('EXIT_DOCUMENT_PROVIDER_CLIENT_IDENTITY_CHANGED')
  const exact=(props:{versionId?:string;etag?:string;contentLength?:number})=>{
   if(props.versionId!==receipt.versionId||props.etag!==receipt.etag||props.contentLength!==receipt.sizeBytes)throw Error('EXIT_DOCUMENT_PROVIDER_IDENTITY_CHANGED')
  }
  exact(await object.getProperties({conditions:{ifMatch:receipt.etag},abortSignal:signal}))
  const response=await object.download(0,undefined,{conditions:{ifMatch:receipt.etag},abortSignal:signal})
  exact(response)
  const stream=response.readableStreamBody as unknown as AsyncIterable<Uint8Array>|undefined
  if(!stream||typeof stream[Symbol.asyncIterator]!=='function')throw Error('EXIT_DOCUMENT_PROVIDER_STREAM_REQUIRED')
  const complete=createHash('sha256'),selected:Buffer[]=[];let observed=0,selectedBytes=0
  for await(const chunk of stream){
   signal.throwIfAborted()
   if(!(chunk instanceof Uint8Array)||chunk.byteLength>receipt.sizeBytes-observed)throw Error('EXIT_DOCUMENT_PROVIDER_BOUNDS')
   complete.update(chunk)
   const start=Math.max(input.offset,observed),end=Math.min(input.offset+input.length,observed+chunk.byteLength)
   if(end>start){const piece=Buffer.from(chunk.subarray(start-observed,end-observed));selected.push(piece);selectedBytes+=piece.byteLength}
   observed+=chunk.byteLength
  }
  if(observed!==receipt.sizeBytes||selectedBytes!==input.length||complete.digest('hex')!==receipt.contentSha256)throw Error('EXIT_DOCUMENT_PROVIDER_CONTENT_CHANGED')
  exact(await object.getProperties({conditions:{ifMatch:receipt.etag},abortSignal:signal}))
  return Buffer.concat(selected,input.length)
 },
}

type AuthorityMaterial=Pick<z.infer<typeof materialSchema>,'storageKey'|'uploadedBy'|'privacyLabel'|'containsLegalPrivilege'|'thirdPartySensitive'>
async function currentDocumentAuthorityIn(tx:RLSTx,actor:TenantExitActor,material:AuthorityMaterial,rule:InstitutionDocumentRule){
 const location=await locateDocumentDownload(tx,{...actor,documentId:rule.documentId,isStaff:true,route:'institution_exit_capture'},{versionId:rule.versionId,lock:true})
 if(location.kind!=='located'||location.versionId!==rule.versionId||location.blobPath!==material.storageKey||location.contentHash!==rule.contentSha256||location.sizeBytes!==rule.sizeBytes)throw Error('EXIT_DOCUMENT_CURRENT_READ_REQUIRED')
 const informationClass=classifyDocument({uploadedBy:material.uploadedBy,label:material.privacyLabel,containsLegalPrivilege:material.containsLegalPrivilege,thirdPartySensitive:material.thirdPartySensitive},actor.userId)
 const classAction=actionForClass(informationClass)
 if(informationClass!==rule.informationClass||!classAction)throw Error('EXIT_DOCUMENT_CURRENT_CLASS_REQUIRED')
 const exec=drizzleExecutor(tx),targets=await loadDocumentCaseTargets(exec,actor.organizationId,rule.documentId)
 for(const target of targets){
  for(const action of ['case:export_sealed_evidence','case:read_internal'] as const)if((await decideCase(tx,{...actor,caseId:target.id,action})).effect!=='allow')throw Error('EXIT_DOCUMENT_CURRENT_EXPORT_REQUIRED')
  if((await enforceAuthority(exec,kernelDeps,{principalUserId:actor.userId,organizationId:actor.organizationId,action:classAction,resource:{type:'case',id:target.id,organizationId:actor.organizationId},documentId:rule.documentId},{authenticated:true})).effect!=='allow')throw Error('EXIT_DOCUMENT_CURRENT_CLASS_REQUIRED')
 }
 // Non-case private/restricted documents need an express class authority source;
 // organization download eligibility does not manufacture a case-class mandate.
 if(!targets.length&&['privileged','third_party_restricted','counsel_controlled'].includes(informationClass))throw Error('EXIT_DOCUMENT_NONCASE_CLASS_AUTHORITY_UNAVAILABLE')
}
async function loadInstitutionDocumentMaterialIn(tx:RLSTx,actor:TenantExitActor,programmeId:string,binding:{classificationVersionId:string;classificationSha256:string},rule:InstitutionDocumentRule){
 const value=(await drizzleExecutor(tx).query<{material:unknown}>('SELECT public.ue_exit_document_material($1,$2,$3,$4,$5) material',[actor.organizationId,programmeId,binding.classificationVersionId,binding.classificationSha256,rule.versionId])).rows[0]?.material
 const material=materialSchema.parse(value)
 if(material.documentId!==rule.documentId||material.versionId!==rule.versionId||material.sourceSha256!==rule.sourceSha256||material.custodySha256!==rule.custodySha256||material.contentSha256!==rule.contentSha256||material.sizeBytes!==rule.sizeBytes)throw Error('EXIT_DOCUMENT_EXACT_ADOPTED_SOURCE_REQUIRED')
 assertIntakeProviderOwnership(material.receipt,{organizationId:actor.organizationId,intakeId:material.intakeId,storageKey:material.storageKey,contentHash:rule.contentSha256,sizeBytes:rule.sizeBytes})
 return material
}

/** Every transfer/release admission rechecks all adopted document generations.
 * A prior capture/checkpoint never grants future case or class access.
 */
export async function assertInstitutionDocumentReleaseIn(tx:RLSTx,actor:TenantExitActor,programmeId:string,input:{classificationVersionId:string;classificationSha256:string;documents:readonly InstitutionDocumentRule[]}){
 const rules=z.array(institutionDocumentRuleSchema).max(500).parse(input.documents)
 if(new Set(rules.map(rule=>rule.versionId)).size!==rules.length)throw Error('EXIT_DOCUMENT_DUPLICATE_GENERATION')
 for(const rule of rules.filter(rule=>rule.disposition==='portable').sort((a,b)=>a.versionId.localeCompare(b.versionId))){
  const material=await loadInstitutionDocumentMaterialIn(tx,actor,programmeId,input,rule)
  await currentDocumentAuthorityIn(tx,actor,material,rule)
 }
}

/** Authoring preview only. Existing custody records supply exact commitments;
 * this does not enroll historical storage, approve portability or reveal a
 * provider location. The user must separately classify and adopt the rule.
 */
export async function previewInstitutionDocumentCandidateIn(tx:RLSTx,actor:TenantExitActor,programmeId:string,input:{documentId:string;versionId:string}){
 const requested=z.strictObject({documentId:z.uuid(),versionId:z.uuid()}).parse(input)
 await requireOperationalAdministrator(tx,actor)
 await requireCurrentExitAuthority(tx,actor,programmeId)
 const located=await locateDocumentDownload(tx,{...actor,documentId:requested.documentId,isStaff:true,route:'institution_exit_document_preview'},{versionId:requested.versionId,lock:true})
 if(located.kind!=='located'||located.versionId!==requested.versionId||!located.contentHash||located.sizeBytes===null||located.sizeBytes<1)throw Error('EXIT_DOCUMENT_CURRENT_READ_REQUIRED')
 const exec=drizzleExecutor(tx)
 const latest=(await exec.query<{id:string}>('SELECT id::text FROM public.document_versions WHERE organization_id=$1 AND document_id=$2 ORDER BY version_no DESC LIMIT 1',[actor.organizationId,requested.documentId])).rows[0]
 if(latest?.id!==requested.versionId)throw Error('EXIT_DOCUMENT_CURRENT_GENERATION_REQUIRED')
 const facts=(await exec.query<Omit<AuthorityMaterial,'storageKey'>>(`SELECT uploaded_by AS "uploadedBy",privacy_label::text AS "privacyLabel",coalesce(contains_legal_privilege,false) AS "containsLegalPrivilege",(coalesce(contains_medical_sensitive,false) OR coalesce(medical_sensitive,false) OR coalesce(disciplinary_sensitive,false) OR coalesce(member_pii,false)) AS "thirdPartySensitive" FROM public.documents WHERE organization_id=$1 AND id=$2 AND status='active' AND deleted_at IS NULL`,[actor.organizationId,requested.documentId])).rows[0]
 if(!facts)throw Error('EXIT_DOCUMENT_CURRENT_READ_REQUIRED')
 const preview=z.object({state:z.literal('bound_new_upload'),resourceId:z.uuid(),documentId:z.uuid(),sourceSha256:hash,custodySha256:hash}).parse(await previewDocumentProviderCopyIn(tx,actor.organizationId,requested.versionId))
 if(preview.resourceId!==requested.versionId||preview.documentId!==requested.documentId)throw Error('EXIT_DOCUMENT_CURRENT_BOUND_CUSTODY_REQUIRED')
 const rule=institutionDocumentRuleSchema.parse({...requested,sourceSha256:preview.sourceSha256,custodySha256:preview.custodySha256,contentSha256:located.contentHash,sizeBytes:located.sizeBytes,
  informationClass:classifyDocument({uploadedBy:facts.uploadedBy,label:facts.privacyLabel,containsLegalPrivilege:facts.containsLegalPrivilege,thirdPartySensitive:facts.thirdPartySensitive},actor.userId),
  disposition:'retained',authorityReference:'Retained current admitted generation pending independent institutional portability adoption'})
 await currentDocumentAuthorityIn(tx,actor,{...facts,storageKey:located.blobPath},rule)
 return rule
}

/** Captures one exact approved chunk in the caller's audited institution freeze
 * transaction. The caller persists plaintext only in the existing sealed part
 * store, using this returned buffer; all errors roll back that checkpoint.
 */
export async function readInstitutionDocumentChunkIn(tx:RLSTx,actor:TenantExitActor,programmeId:string,input:{
 classificationVersionId:string;classificationSha256:string;document:InstitutionDocumentRule;offset:number;signal?:AbortSignal;reader?:InstitutionDocumentReader
}){
 const rule=institutionDocumentRuleSchema.parse(input.document)
 if(rule.disposition!=='portable'||!Number.isSafeInteger(input.offset)||input.offset<0||input.offset%INSTITUTION_DOCUMENT_CHUNK_BYTES!==0||input.offset>=rule.sizeBytes)throw Error('EXIT_DOCUMENT_CAPTURE_BOUNDS')
 const load=()=>loadInstitutionDocumentMaterialIn(tx,actor,programmeId,input,rule)
 const material=await load()
 await currentDocumentAuthorityIn(tx,actor,material,rule)
 const length=Math.min(INSTITUTION_DOCUMENT_CHUNK_BYTES,rule.sizeBytes-input.offset),bytes=await(input.reader??institutionDocumentReader).readVerifiedRange(material.receipt,{offset:input.offset,length,signal:input.signal})
 if(bytes.length!==length)throw Error('EXIT_DOCUMENT_PROVIDER_RANGE_CHANGED')
 const refreshed=await load()
 if(JSON.stringify(refreshed)!==JSON.stringify(material))throw Error('EXIT_DOCUMENT_CURRENT_SOURCE_CHANGED')
 await currentDocumentAuthorityIn(tx,actor,refreshed,rule)
 const nextOffset=input.offset+bytes.length<rule.sizeBytes?input.offset+bytes.length:null
 const plaintext=Buffer.from(JSON.stringify({schema:'ue.exit-institution-document-chunk.v1',organizationId:actor.organizationId,programmeId,
  classificationVersionId:input.classificationVersionId,classificationSha256:input.classificationSha256,documentId:rule.documentId,versionId:rule.versionId,
  informationClass:rule.informationClass,custodySha256:rule.custodySha256,sourceSha256:rule.sourceSha256,contentSha256:rule.contentSha256,totalBytes:rule.sizeBytes,
  offset:input.offset,bytes:bytes.length,chunkSha256:digest(bytes),encoding:'base64',content:bytes.toString('base64')})+'\n')
 await persistAtomicAudit(tx,{organizationId:actor.organizationId,userId:actor.userId,action:'tenant_exit.document_capture_chunk',resourceType:'document_versions',resourceId:rule.versionId,
  details:{programmeId,classificationVersionId:input.classificationVersionId,classificationSha256:input.classificationSha256,documentId:rule.documentId,offset:input.offset,bytes:bytes.length,contentSha256:rule.contentSha256,custodySha256:rule.custodySha256,providerGenerationVerified:true}})
 return {plaintext,documentId:rule.documentId,versionId:rule.versionId,offset:input.offset,bytes:bytes.length,nextOffset,totalBytes:rule.sizeBytes,contentSha256:rule.contentSha256,custodySha256:rule.custodySha256}
}
