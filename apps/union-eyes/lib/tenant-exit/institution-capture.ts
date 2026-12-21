import { createHash,createHmac,timingSafeEqual,randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { drizzleExecutor } from '@/lib/authority/store/route-adapter'
import { loadIssuanceApproval } from '@/lib/authority/store/facts'
import { instrumentContentHash,type InstrumentVersionView } from '@/lib/authority/store/governance-instruments'
import { requireOperationalAdministrator } from '@/lib/operations/control-authority'
import { readInformationInventory } from '@/lib/retention/information-inventory'
import { persistAtomicAudit } from '@/lib/audit/atomic-audit'
import { assertExitPortabilityPrivacyIn,exitPortabilityVersionGuardIn } from '@/db/auth/tenant-exit-portability-privacy'
import {readInstitutionDocumentChunkIn,assertInstitutionDocumentReleaseIn,bindInstitutionDocumentChunkForTransfer} from './institution-document-custody'
import { institutionClassificationSchema } from './institution-catalogue-contract'
import {INSTITUTION_DOCUMENT_CHUNK_BYTES} from './institution-document-custody-contract'
import { assertCatalogueClassification,readInstitutionCatalogue } from './institution-catalogue'
import { requireCurrentExitAuthority } from './classified-capture'
import { sealPart,openPart,ORGANIZATION_EXPORT_PURPOSE,EXPORT_MAX_PARTS,PART_MAX_BYTES,type StoredPart,type OrganizationExportManifest } from './organization-export'
import type { TenantExitActor } from './contract'
const sha=(value:Buffer)=>createHash('sha256').update(value).digest('hex')
export async function admitInstitutionCaptureIn(tx:RLSTx,actor:TenantExitActor,programmeId:string){
  await requireOperationalAdministrator(tx,actor)
  const exec=drizzleExecutor(tx),key='exit-portability.'+programmeId
  await assertExitPortabilityPrivacyIn(exec,key)
  await exec.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`ue_instrument:${actor.organizationId}:policy:${key}`])
  await requireCurrentExitAuthority(tx,actor,programmeId)
  const version=(await exec.query<InstrumentVersionView>(`SELECT id::text,version,content,content_sha256 AS "contentSha256",authored_by AS "authoredBy",approved_by AS "approvedBy",approved_at::text AS "approvedAt",approval_request_id::text AS "approvalRequestId" FROM public.ue_governance_instrument_versions WHERE organization_id=$1 AND instrument_kind='policy' AND instrument_key=$2 AND approved_at IS NOT NULL AND octet_length(content::text)<=4194304 ORDER BY version DESC LIMIT 1`,[actor.organizationId,key])).rows[0]
  if(!version||!version.approvedAt||!version.approvedBy||version.approvedBy===version.authoredBy||!version.approvalRequestId||instrumentContentHash(version.content)!==version.contentSha256||
    !await exitPortabilityVersionGuardIn(exec,actor.organizationId,key,{id:version.id,contentSha256:version.contentSha256},'current'))throw Error('EXIT_INSTITUTION_CLASSIFICATION_REQUIRED')
  const plan=institutionClassificationSchema.parse(version.content)
  const now=Date.now()
  if(plan.state!=='active'||plan.organizationId!==actor.organizationId||plan.programmeId!==programmeId||plan.capturePrincipalId!==actor.userId||plan.validFrom>now||plan.expiresAt<=now||
    (await exec.query<{allowed:boolean}>('SELECT public.ue_exit_classification_current($1,$2,NULL) allowed',[actor.organizationId,version.id])).rows[0]?.allowed!==true)throw Error('EXIT_INSTITUTION_CURRENT_QUORUM_REQUIRED')
  const approval=await loadIssuanceApproval(exec,actor.organizationId,version.approvalRequestId)
  if(!approval||approval.status!=='satisfied'||approval.subjectType!=='instrument_version'||approval.subjectId!==version.id||new Set(approval.approvingLines).size<2||!approval.approvingLines.includes(version.approvedBy)||approval.approvingLines.includes(version.authoredBy)||approval.approvingLines.includes(actor.userId))throw Error('EXIT_INSTITUTION_INDEPENDENT_CURRENT_QUORUM_REQUIRED')
  const inventory=await readInformationInventory(tx,actor)
  if(inventory.state!=='adopted'||inventory.version.id!==plan.informationInventory.versionId||inventory.version.digest!==plan.informationInventory.contentSha256)throw Error('EXIT_INSTITUTION_INVENTORY_REQUIRED')
  const catalogue=await readInstitutionCatalogue(exec)
  assertCatalogueClassification(catalogue,plan)
  await assertInstitutionDocumentReleaseIn(tx,actor,programmeId,{classificationVersionId:version.id,classificationSha256:version.contentSha256,documents:plan.documents})
  return {exec,plan,versionId:version.id,contentSha256:version.contentSha256,catalogue}
}
/** The durable freeze makes the committed cursor a stable source snapshot.
 * Checkpoints retain metadata only; ciphertext is loaded at most one part at a
 * time. Each request persists at most maxParts bounded encrypted parts.
 */
export async function captureInstitutionBatch(tx:RLSTx,actor:TenantExitActor,programmeId:string,input:{maxParts?:number;secret?:string;partMaxRows?:number}={}){
 const max=input.maxParts??1,rowLimit=input.partMaxRows??2000
 if(!Number.isInteger(max)||max<1||max>10||!Number.isInteger(rowLimit)||rowLimit<1||rowLimit>10000)throw Error('EXIT_CAPTURE_BOUNDS')
 const secret=input.secret??process.env.EVIDENCE_SEAL_KEY
 if(typeof secret!=='string'||secret.length<32)throw Error('EXIT_CAPTURE_KEY_UNAVAILABLE')
 const checkpointMac=(state:unknown)=>createHmac('sha256',secret).update(JSON.stringify(['ue.exit-capture-checkpoint.v1',actor.organizationId,programmeId,instrumentContentHash(state)])).digest('hex')
 const admitted=await admitInstitutionCaptureIn(tx,actor,programmeId),{exec,plan}=admitted
 const programme=(await exec.query<{phase:string}>('SELECT phase FROM public.ue_tenant_exit_programmes WHERE organization_id=$1 AND id=$2 FOR UPDATE',[actor.organizationId,programmeId])).rows[0]
 if(programme?.phase!=='authorized')throw Error('EXIT_CAPTURE_WRONG_PHASE')
 if((await exec.query<{frozen:boolean}>('SELECT public.ue_exit_begin_source_freeze($1,$2,$3,$4) frozen',[actor.organizationId,programmeId,admitted.versionId,admitted.contentSha256])).rows[0]?.frozen!==true)throw Error('EXIT_CAPTURE_SOURCE_FREEZE_REQUIRED')
 const documents=[...plan.documents].filter(d=>d.disposition==='portable').sort((a,b)=>a.versionId.localeCompare(b.versionId))
 const relations=[...plan.relations].filter(r=>r.disposition==='portable').sort((a,b)=>a.relation.localeCompare(b.relation))
 type State={classificationVersionId:string;classificationSha256:string;catalogueSha256:string;relationIndex:number;afterKey:string|null;rowsInRelation:number;counts:{relation:string;expected:number;captured:number}[];parts:OrganizationExportManifest['parts'];bytes:number;censusCaptured:boolean;documentIndex?:number;documentOffset?:number;documentBytes?:number;documentsRead?:number}
 const stored=(await exec.query<{payload:State&{checkpointMac:string}}>("SELECT payload FROM public.ue_tenant_exit_lifecycle_events WHERE organization_id=$1 AND programme_id=$2 AND event_type='capture_checkpoint' ORDER BY jsonb_array_length(payload->'parts') DESC,created_at DESC,id DESC LIMIT 1",[actor.organizationId,programmeId])).rows[0]?.payload
 const previous=stored?((({checkpointMac:mac,...state})=>{const expected=checkpointMac(state);if(!/^[a-f0-9]{64}$/.test(mac)||!timingSafeEqual(Buffer.from(mac,'hex'),Buffer.from(expected,'hex')))throw Error('EXIT_CAPTURE_CHECKPOINT_AUTHENTICATION_REQUIRED');return state})(stored)):undefined
 const state:State=previous??{classificationVersionId:admitted.versionId,classificationSha256:admitted.contentSha256,catalogueSha256:plan.catalogueSha256,relationIndex:0,afterKey:null,rowsInRelation:0,counts:[],parts:[],bytes:0,censusCaptured:false}
 if(state.classificationVersionId!==admitted.versionId||state.classificationSha256!==admitted.contentSha256||state.catalogueSha256!==plan.catalogueSha256||!Number.isSafeInteger(state.relationIndex)||state.relationIndex<0||state.relationIndex>relations.length||!Array.isArray(state.parts)||state.parts.length>EXPORT_MAX_PARTS)throw Error('EXIT_CAPTURE_CHECKPOINT_CHANGED')
 state.documentIndex??=0;state.documentOffset??=0;state.documentBytes??=0;state.documentsRead??=0
 if(!Number.isSafeInteger(state.documentIndex)||state.documentIndex<0||state.documentIndex>documents.length||!Number.isSafeInteger(state.documentOffset)||state.documentOffset<0||!Number.isSafeInteger(state.documentBytes)||state.documentBytes<0||!Number.isSafeInteger(state.documentsRead)||state.documentsRead<0||state.documentsRead!==state.documentIndex)throw Error('EXIT_CAPTURE_DOCUMENT_CHECKPOINT_INVALID')
 const metadata=(await exec.query<{sequence:number;relation:string;row_count:number;plaintext_sha256:string;plaintext_bytes:number}>(`SELECT sequence,relation,row_count,plaintext_sha256,plaintext_bytes FROM public.ue_tenant_exit_export_parts WHERE organization_id=$1 AND programme_id=$2 ORDER BY sequence LIMIT 1025`,[actor.organizationId,programmeId])).rows
 if(metadata.length!==state.parts.length||metadata.some((part,index)=>{const expected=state.parts[index];return part.sequence!==index+1||part.sequence!==expected.sequence||part.relation!==expected.relation||part.row_count!==expected.rows||part.plaintext_sha256!==expected.sha256||part.plaintext_bytes!==expected.bytes}))throw Error('EXIT_CAPTURE_PREFIX_CHANGED')
 let added=0
 const persist=async(relation:string,plaintext:Buffer,rows:number)=>{
  const sequence=state.parts.length+1
  if(sequence>EXPORT_MAX_PARTS||plaintext.length>PART_MAX_BYTES||state.bytes+plaintext.length>512*1024*1024)throw Error('EXIT_CAPTURE_BOUNDS')
  const part={id:randomUUID(),sequence,relation,rows,plaintext},sealed=sealPart(actor.organizationId,programmeId,part,input.secret)
  await tx.execute(sql`INSERT INTO ue_tenant_exit_export_parts(id,organization_id,programme_id,sequence,relation,row_count,plaintext_sha256,plaintext_bytes,nonce,tag,ciphertext)
   VALUES(${part.id}::uuid,${actor.organizationId}::uuid,${programmeId}::uuid,${sequence},${relation},${rows},${sealed.sha256},${sealed.bytes},${sealed.nonce},${sealed.tag},${sealed.ciphertext})`)
  state.parts.push({sequence,relation,rows,bytes:plaintext.length,sha256:sha(plaintext)});state.bytes+=plaintext.length;added++
 }
 while(state.relationIndex<relations.length&&added<max){
  const relation=relations[state.relationIndex]
  let accounting=state.counts.find(c=>c.relation===relation.relation)
  if(!accounting){
   const census=(await exec.query<{census:{count:number;capped:boolean;coverage:string}}>('SELECT public.ue_exit_catalogue_census($1,$2,$3,$4,$5) census',[actor.organizationId,programmeId,admitted.versionId,admitted.contentSha256,relation.relation])).rows[0]?.census
   if(!census||census.capped||!Number.isSafeInteger(census.count)||census.count<0||!['authoritative_direct_organization','authoritative_canonical_parent'].includes(census.coverage))throw Error('EXIT_CAPTURE_AUTHORITATIVE_CENSUS_REQUIRED')
   accounting={relation:relation.relation,expected:census.count,captured:0};state.counts.push(accounting)
  }
  const chunks:Buffer[]=[];let bytes=0,firstKey:string|null=null,lastKey=state.afterKey
  while(chunks.length<rowLimit){
   const page=(await exec.query<{page:{rows:{key:string;content:Record<string,unknown>}[];totalRows:number}}>('SELECT public.ue_exit_catalogue_page($1,$2,$3,$4,$5,$6,1) page',[actor.organizationId,programmeId,admitted.versionId,admitted.contentSha256,relation.relation,lastKey])).rows[0]?.page
   if(!page||page.totalRows!==accounting.expected||!Array.isArray(page.rows)||page.rows.length>1)throw Error('EXIT_CAPTURE_CENSUS_CHANGED')
   if(!page.rows.length)break
   const row=page.rows[0]
   if(typeof row.key!=='string'||!row.key.length||Buffer.byteLength(row.key)>8192||row.key===lastKey)throw Error('EXIT_CAPTURE_CURSOR_INVALID')
   for(const rule of relation.columns)if(rule.handling==='json_leaves'){
    const leaves=row.content[rule.column]
    if(!Array.isArray(leaves)||leaves.some(leaf=>!leaf||typeof leaf!=='object'||leaf.value!==null&&typeof leaf.value==='object'))throw Error('EXIT_CAPTURE_NONSCALAR_JSON_LEAF')
   }
   const plaintext=Buffer.from(JSON.stringify({schema:'ue.exit-institution-row.v1',organizationId:actor.organizationId,programmeId,classificationVersionId:admitted.versionId,classificationSha256:admitted.contentSha256,
    recipientId:plan.recipientId,destinationId:plan.destinationId,relation:relation.relation,
    // Paging identity is private source metadata. Only explicitly selected
    // scalar fields may disclose a primary-key component in exported content.
    key:createHmac('sha256',secret).update(JSON.stringify(['ue.exit-row-identity.v1',actor.organizationId,programmeId,relation.relation,row.key])).digest('hex'),content:row.content})+'\n')
   if(plaintext.length>PART_MAX_BYTES)throw Error('EXIT_CAPTURE_ROW_BOUNDS')
   if(bytes+plaintext.length>PART_MAX_BYTES)break
   chunks.push(plaintext);bytes+=plaintext.length;firstKey??=row.key;lastKey=row.key
  }
  if(chunks.length){
   await persist('institution:'+createHmac('sha256',secret).update(JSON.stringify(['ue.exit-part-identity.v1',actor.organizationId,programmeId,relation.relation,firstKey])).digest('hex'),Buffer.concat(chunks),chunks.length)
   state.afterKey=lastKey;state.rowsInRelation+=chunks.length;accounting.captured+=chunks.length
  }
  if(accounting.captured>accounting.expected)throw Error('EXIT_CAPTURE_ROWCOUNT_MISMATCH')
  if(accounting.captured===accounting.expected){state.relationIndex++;state.afterKey=null;state.rowsInRelation=0}
  else if(!chunks.length)throw Error('EXIT_CAPTURE_SOURCE_UNAVAILABLE')
 }
 while(state.relationIndex===relations.length&&state.documentIndex<documents.length&&added<max){
  const document=documents[state.documentIndex]
  const chunk=await readInstitutionDocumentChunkIn(tx,actor,programmeId,{classificationVersionId:admitted.versionId,classificationSha256:admitted.contentSha256,document,offset:state.documentOffset})
  await persist('institution-document:'+document.documentId+':'+document.versionId+':'+state.documentOffset,bindInstitutionDocumentChunkForTransfer(chunk.plaintext,{recipientId:plan.recipientId,destinationId:plan.destinationId}),1)
  state.documentBytes+=chunk.bytes
  if(chunk.nextOffset===null){state.documentIndex++;state.documentsRead++;state.documentOffset=0}else state.documentOffset=chunk.nextOffset
 }
 if(state.relationIndex===relations.length&&state.documentIndex===documents.length&&!state.censusCaptured&&added<max){
  const plaintext=Buffer.from(JSON.stringify({schema:'ue.exit-institution-census.v1',organizationId:actor.organizationId,programmeId,classificationVersionId:admitted.versionId,classificationSha256:admitted.contentSha256,
   recipientId:plan.recipientId,destinationId:plan.destinationId,catalogueSha256:plan.catalogueSha256,counts:state.counts,documents:documents.map(d=>({documentId:d.documentId,versionId:d.versionId,bytes:d.sizeBytes,contentSha256:d.contentSha256,custodySha256:d.custodySha256})),documentBytes:state.documentBytes,documentsRead:state.documentsRead,nullOrganizationPopulation:'shared_retained_not_exported',organizationComplete:false,externalCopiesRetained:true})+'\n')
  await persist('institution:catalogue-census',plaintext,1);state.censusCaptured=true
 }
 const refreshed=await admitInstitutionCaptureIn(tx,actor,programmeId)
 if(refreshed.versionId!==admitted.versionId||refreshed.contentSha256!==admitted.contentSha256)throw Error('EXIT_CAPTURE_AUTHORITY_CHANGED')
 const finished=state.relationIndex===relations.length&&state.documentIndex===documents.length&&state.censusCaptured
 if(finished){
  if(state.counts.length!==relations.length||state.counts.some(c=>c.expected!==c.captured))throw Error('EXIT_CAPTURE_ROWCOUNT_MISMATCH')
  const manifest:OrganizationExportManifest={version:ORGANIZATION_EXPORT_PURPOSE,organizationId:actor.organizationId,programmeId,parts:state.parts,
   relations:{exported:state.parts.map(part=>({relation:part.relation,key:'classified_source_cursor',rows:part.rows,withheldColumns:[]})),unreadable:[],failed:[],unattributed:[]},attachments:{documents:plan.documents.length,read:state.documentsRead,bytes:state.documentBytes,failures:[],
    generations:documents.map(document=>({documentId:document.documentId,versionId:document.versionId,bytes:document.sizeBytes,contentSha256:document.contentSha256,custodySha256:document.custodySha256,sourceSha256:document.sourceSha256,informationClass:document.informationClass,chunkCount:Math.ceil(document.sizeBytes/INSTITUTION_DOCUMENT_CHUNK_BYTES)})),
    retained:plan.documents.filter(document=>document.disposition==='retained').map(({documentId,versionId,informationClass})=>({documentId,versionId,informationClass})),
    excluded:plan.documents.filter(document=>document.disposition==='excluded').map(({documentId,versionId,informationClass})=>({documentId,versionId,informationClass}))},
   gaps:['row_visibility_bounded_by_tenant_rls','institution_catalogue_classified_exceptions','external_object_census_separate','unbound_provider_copies_retained','null_organization_population_shared_retained'],organizationComplete:false}
  const hash=createHash('sha256')
  for(const descriptor of state.parts){
   const part=(await exec.query<StoredPart>(`SELECT id::text,sequence,relation,row_count,nonce,tag,ciphertext,plaintext_sha256,plaintext_bytes FROM public.ue_tenant_exit_export_parts WHERE organization_id=$1 AND programme_id=$2 AND sequence=$3 AND plaintext_bytes=$4 AND octet_length(ciphertext)=$4`,[actor.organizationId,programmeId,descriptor.sequence,descriptor.bytes])).rows[0]
   if(!part||part.plaintext_sha256!==descriptor.sha256)throw Error('EXIT_CAPTURE_PREFIX_CHANGED')
   hash.update(openPart(actor.organizationId,programmeId,part,input.secret))
  }
  await exec.query(`UPDATE public.ue_tenant_exit_programmes SET phase='exported',exported_by=$3,exported_at=clock_timestamp(),manifest=$4::jsonb,
   manifest_sha256=encode(sha256(convert_to($4::jsonb::text,'UTF8')),'hex'),content_sha256=$5,export_parts=$6 WHERE organization_id=$1 AND id=$2`,[actor.organizationId,programmeId,actor.userId,JSON.stringify(manifest),hash.digest('hex'),state.parts.length])
 }
 const eventId=randomUUID(),operationId=randomUUID()
 await exec.query(`INSERT INTO public.ue_tenant_exit_lifecycle_events(id,organization_id,programme_id,operation_id,event_type,actor_user_id,payload) VALUES($1,$2,$3,$4,'capture_checkpoint',$5,$6::jsonb)`,[eventId,actor.organizationId,programmeId,operationId,actor.userId,JSON.stringify({...state,checkpointMac:checkpointMac(state)})])
 await persistAtomicAudit(tx,{organizationId:actor.organizationId,userId:actor.userId,action:'tenant_exit.capture_checkpoint',resourceType:'ue_tenant_exit_lifecycle_events',resourceId:eventId,
  details:{programmeId,operationId,classificationVersionId:admitted.versionId,classificationSha256:admitted.contentSha256,catalogueSha256:plan.catalogueSha256,partsPersisted:state.parts.length,completedRelations:state.relationIndex,totalRelations:relations.length,finished,sourceFrozen:true,organizationComplete:false}})
 return {programmeId,phase:finished?'exported' as const:'authorized' as const,partsPersisted:state.parts.length,expectedParts:finished?state.parts.length:null,completedRelations:state.relationIndex,totalRelations:relations.length,finished,catalogueAccounted:true,organizationComplete:false as const,
  classificationVersionId:admitted.versionId,classificationSha256:admitted.contentSha256}
}
