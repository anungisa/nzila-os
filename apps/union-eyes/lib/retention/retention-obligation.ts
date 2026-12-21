import {createHash} from 'node:crypto'
import type {RLSTx} from '@/lib/db/with-rls-context'
import type {SqlExecutor} from '@/lib/authority/store/executor'
import {drizzleExecutor} from '@/lib/authority/store/route-adapter'
import {readInstrumentHistory,instrumentContentHash} from '@/lib/authority/store/governance-instruments'
import {loadIssuanceApproval} from '@/lib/authority/store/facts'
import {requireOperationalAdministrator} from '@/lib/operations/control-authority'
import type {OperationalActor} from '@/lib/operations/control-contract'
import {appendCanonicalAuditLog} from '@/lib/audit/canonical-audit-chain'
import {readInstitutionCatalogue} from '@/lib/tenant-exit/institution-catalogue'
import {institutionClassificationSchema,type InstitutionClassification} from '@/lib/tenant-exit/institution-catalogue-contract'
import {EXIT_PORTABILITY_PREFIX} from '@/lib/tenant-exit/portability-contract'
import {PRIVACY_NOTICE_DELIVERY_CATALOG_QUERY,privacyNoticeDeliveryViolations} from '@/db/auth/privacy-notice-delivery'
import {readInformationInventory} from './information-inventory'
import {readRetentionSchedule} from './policy'
import {lockRetentionDecision} from './sql'
import {retentionObligationKey,retentionObligationSchema} from './retention-obligation-contract'
import {PRIMARY_CONTENT_ADAPTERS,type PrimaryContentRelation} from './primary-content-contract'
import {RETENTION_PRIMARY_CATALOG_QUERY,retentionPrimaryAuthorityViolations} from '@/db/auth/retention-primary-disposition'
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
function refuse(code:string):never{throw Error('UE_RETENTION_OBLIGATION_'+code)}
const quote=(id:string)=>'"'+id.replaceAll('"','""')+'"'
export async function retentionObligationInputs(tx:RLSTx,actor:OperationalActor){
 await requireOperationalAdministrator(tx,actor)
 return {catalogue:await readInstitutionCatalogue(drizzleExecutor(tx)),schedule:await readRetentionSchedule(tx,actor.organizationId),inventory:await readInformationInventory(tx,actor),
  supportedEffects:['retain','expire_verified_notice_payloads'] as const,wholePopulationVerified:false as const}
}
export async function readRetentionObligation(tx:RLSTx,actor:OperationalActor,id:string){
 await requireOperationalAdministrator(tx,actor)
 const exec=drizzleExecutor(tx),v=(await readInstrumentHistory(exec,{organizationId:actor.organizationId,kind:'policy',key:retentionObligationKey(id)})).current
 if(!v||!v.approvalRequestId||!v.approvedBy||v.approvedBy===v.authoredBy)refuse('ADOPTION_REQUIRED')
 const parsed=retentionObligationSchema.safeParse(v.content),approval=await loadIssuanceApproval(exec,actor.organizationId,v.approvalRequestId)
 if(!parsed.success||parsed.data.state!=='active'||parsed.data.organizationId!==actor.organizationId||parsed.data.obligationId!==id||instrumentContentHash(v.content)!==v.contentSha256
  ||!approval||approval.status!=='satisfied'||approval.subjectType!=='instrument_version'||approval.subjectId!==v.id||!approval.approvingLines.includes(v.approvedBy)||approval.approvingLines.includes(v.authoredBy))refuse('CURRENT_ADOPTION_REQUIRED')
 const plan=parsed.data
 if((plan.primaryTargets.length||plan.copyTargets.length)&&(await exec.query<{allowed:boolean}>('SELECT public.ue_adopted_critical_instrument_current($1,$2,NULL) AS allowed',[actor.organizationId,v.id])).rows[0]?.allowed!==true)refuse('CURRENT_CRITICAL_QUORUM_REQUIRED')
 const clock=(await exec.query<{now:string}>('SELECT clock_timestamp()::text AS now')).rows[0]?.now
 if(!clock||Date.parse(clock)<Date.parse(plan.validFrom)||Date.parse(clock)>=Date.parse(plan.expiresAt)||plan.classes.some(c=>Date.parse(c.reviewAt)<=Date.parse(clock)))refuse('CURRENT_REVIEW_REQUIRED')
 const inventory=await readInformationInventory(tx,actor),schedule=await readRetentionSchedule(tx,actor.organizationId),catalogue=await readInstitutionCatalogue(exec)
 if(inventory.state!=='adopted'||!inventory.version||inventory.version.id!==plan.informationInventory.versionId||inventory.version.digest!==plan.informationInventory.contentSha256
  ||!schedule.version||schedule.version.id!==plan.retentionPolicy.versionId||schedule.version.contentSha256!==plan.retentionPolicy.contentSha256
  ||plan.classes.some(c=>schedule.classes.find(s=>s.id===c.dataClass)?.retainDays!==c.retainDays))refuse('CURRENT_POLICY_AND_INVENTORY_REQUIRED')
 if(catalogue.catalogueSha256!==plan.catalogueSha256||catalogue.relations.length!==plan.relations.length||catalogue.relations.some(r=>!plan.relations.some(p=>p.relation===r.relation&&p.shapeSha256===r.shapeSha256)))refuse('EXACT_CATALOGUE_REQUIRED')
 let exitClassification:InstitutionClassification|null=null
 if(plan.exitScope){
  const scope=plan.exitScope,current=(await readInstrumentHistory(exec,{organizationId:actor.organizationId,kind:'policy',key:EXIT_PORTABILITY_PREFIX+scope.programmeId})).current
  const classified=institutionClassificationSchema.safeParse(current?.content)
  if(!current||current.id!==scope.classificationVersionId||current.contentSha256!==scope.classificationSha256||instrumentContentHash(current.content)!==scope.classificationSha256
   ||!classified.success||classified.data.state!=='active'||classified.data.organizationId!==actor.organizationId||classified.data.programmeId!==scope.programmeId||classified.data.capturePrincipalId!==actor.userId
   ||classified.data.catalogueSha256!==catalogue.catalogueSha256||classified.data.informationInventory.versionId!==inventory.version.id||classified.data.informationInventory.contentSha256!==inventory.version.digest
   ||classified.data.relations.length!==plan.relations.length||plan.relations.some(r=>!classified.data.relations.some(c=>c.relation===r.relation&&c.shapeSha256===r.shapeSha256&&c.dataClass===r.dataClass)))refuse('CURRENT_EXIT_CLASSIFICATION_REQUIRED')
  exitClassification=classified.data
 }
 return {plan,version:{id:v.id,number:v.version,contentSha256:v.contentSha256},catalogue,inventory:inventory.inventory!,exitClassification}
}
/** Closed exit census measures only source-supported ownership. The ordinary
 * tenant fallback reads at most101 rows. Invisible or shared populations stay
 * explicit residuals, never a successful empty disposal.
 */
async function readPopulation(tx:RLSTx,actor:OperationalActor,adopted:Awaited<ReturnType<typeof readRetentionObligation>>,offset:number){
 const exec=drizzleExecutor(tx),out=[]
 for(const actual of adopted.catalogue.relations.slice(offset,offset+20)){
  const classified=adopted.plan.relations.find(r=>r.relation===actual.relation)!
  const org=actual.columns.find(c=>c.name==='organization_id')
  const scoped=adopted.exitClassification?.relations.find(r=>r.relation===actual.relation)
  if(adopted.plan.exitScope&&scoped&&['portable','retained'].includes(scoped.disposition)&&['r','p'].includes(actual.kind)&&actual.ownershipPath!==null&&actual.ownershipPath!==undefined&&scoped.organizationColumn==='organization_id'){
   const scope=adopted.plan.exitScope,value=(await exec.query<{value:unknown}>('SELECT public.ue_exit_catalogue_census($1,$2,$3,$4,$5) AS value',[actor.organizationId,scope.programmeId,scope.classificationVersionId,scope.classificationSha256,actual.relation])).rows[0]?.value
   if(!value||typeof value!=='object')refuse('AUTHORITATIVE_COUNT_UNAVAILABLE')
   const count=value as Record<string,unknown>
   if(count.relation!==actual.relation||count.classificationVersionId!==scope.classificationVersionId||count.classificationSha256!==scope.classificationSha256||!['authoritative_direct_organization','authoritative_canonical_parent'].includes(String(count.coverage))||!Number.isSafeInteger(count.count)||Number(count.count)<0||Number(count.count)>100000||typeof count.capped!=='boolean')refuse('AUTHORITATIVE_COUNT_UNAVAILABLE')
   const coverage=count.coverage as 'authoritative_direct_organization'|'authoritative_canonical_parent'
   out.push({relation:actual.relation,dataClass:classified.dataClass,state:'retained' as const,observedRows:Number(count.count),countCapped:count.capped,wholePopulationVerified:!count.capped,coverage});continue
  }
  // Nonpublic records require their closed purpose-specific adapter. A general
  // runtime grant or coincidental organization column does not supply one.
  if(actual.relation.includes('.')){out.push({relation:actual.relation,dataClass:classified.dataClass,state:'unreadable' as const,observedRows:null,countCapped:false,wholePopulationVerified:false as const});continue}
  const readable=(await exec.query<{readable:boolean}>('SELECT has_table_privilege(current_user,$1,\'SELECT\') AS readable',['public.'+actual.relation])).rows[0]?.readable===true
  if(!['r','p'].includes(actual.kind)||!org||org.type!=='uuid'||org.nullable||!readable){out.push({relation:actual.relation,dataClass:classified.dataClass,state:!readable?'unreadable' as const:'indirect_or_shared' as const,observedRows:null,countCapped:false,wholePopulationVerified:false as const});continue}
  const n=(await exec.query<{n:number}>(`SELECT count(*)::int AS n FROM(SELECT 1 FROM public.${quote(actual.relation)} WHERE organization_id=$1::uuid LIMIT 101) source`,[actor.organizationId])).rows[0]?.n
  if(!Number.isSafeInteger(n)||n!<0||n!>101)refuse('SOURCE_COUNT_UNAVAILABLE')
  out.push({relation:actual.relation,dataClass:classified.dataClass,state:'retained' as const,observedRows:n!,countCapped:n===101,wholePopulationVerified:false as const})
 }
 return out
}
export async function retentionObligationReadback(tx:RLSTx,actor:OperationalActor,id:string,offset=0){
 if(!Number.isSafeInteger(offset)||offset<0||offset>2000)refuse('PAGE_INVALID')
 const adopted=await readRetentionObligation(tx,actor,id),population=await readPopulation(tx,actor,adopted,offset)
 const providerOperations=adopted.plan.copyTargets.some(target=>target.adapter==='azure_document_version_v1')?await(await import('./document-provider-disposition')).readProviderCopyOperationsIn(tx,actor,adopted):[]
 return {obligationId:id,version:adopted.version,catalogueSha256:adopted.catalogue.catalogueSha256,classes:adopted.plan.classes,
  population,relationOffset:offset,nextRelationOffset:offset+population.length<adopted.catalogue.relations.length?offset+population.length:null,
  copies:adopted.inventory.classes.flatMap(c=>c.copies.map(copy=>({dataClass:c.dataClass,copyId:copy.copyId,kind:copy.kind,custody:copy.custody,state:'retained_unverified' as const,obligationReference:copy.obligationReference}))),
  residualBoundaries:['user_management canonical identities and organization membership','external blob/version objects','search indexes','provider logs','backups and point-in-time media','previously delivered exports'],
  primaryTargets:adopted.plan.primaryTargets.map(target=>({...target,fields:PRIMARY_CONTENT_ADAPTERS[target.relation].fields,residuals:PRIMARY_CONTENT_ADAPTERS[target.relation].residuals})),
  copyTargets:adopted.plan.copyTargets,
  providerOperations,
  publicCatalogueOnly:true as const,wholePopulationVerified:false as const,dispositionComplete:false as const,cryptographicErasure:false as const}
}
/** Fingerprint only, through the caller's existing business read authority. No plaintext enters the retention workbench. */
export async function previewPrimaryRetentionSource(tx:RLSTx,actor:OperationalActor,relation:PrimaryContentRelation,resourceId:string){
 await requireOperationalAdministrator(tx,actor)
 if(!Object.hasOwn(PRIMARY_CONTENT_ADAPTERS,relation)||!/^[a-f0-9-]{36}$/i.test(resourceId))refuse('PRIMARY_SOURCE_INVALID')
 const exec=drizzleExecutor(tx),value=(await exec.query<{sourceSha256:string}>(`SELECT encode(sha256(convert_to(to_jsonb(s)::text,'UTF8')),'hex') AS "sourceSha256" FROM public.${quote(relation)} s WHERE s.id=$1::uuid ${relation==='messages'?'AND EXISTS(SELECT FROM public.message_threads t WHERE t.id=s.thread_id AND t.organization_id=$2::uuid)':'AND s.organization_id=$2::uuid'}`,[resourceId,actor.organizationId])).rows[0]
 if(!value)refuse('PRIMARY_SOURCE_UNAVAILABLE')
 return {relation,resourceId,sourceSha256:value.sourceSha256,...PRIMARY_CONTENT_ADAPTERS[relation],contentDisclosed:false as const,dispositionAuthorized:false as const}
}
async function primaryEffects(exec:SqlExecutor,actor:OperationalActor,adopted:Awaited<ReturnType<typeof readRetentionObligation>>,operationId:string){
 const effects:Record<string,unknown>[]=[]
 const targets=[...adopted.plan.primaryTargets,...adopted.plan.copyTargets.filter(target=>target.adapter==='knowledge_base_case_search_v1')]
 if(targets.length&&retentionPrimaryAuthorityViolations((await exec.query(RETENTION_PRIMARY_CATALOG_QUERY)).rows).length)refuse('PRIMARY_STORAGE_AUTHORITY_REQUIRED')
 for(const target of targets){
  const value=(await exec.query<{value:Record<string,unknown>}>('SELECT public.ue_retention_primary_dispose($1,$2,$3,$4,$5,$6) AS value',[actor.organizationId,adopted.version.id,adopted.version.contentSha256,operationId,target.relation,target.resourceId])).rows[0]?.value
  if(!value||value.organization_id!==actor.organizationId||value.plan_version_id!==adopted.version.id||value.operation_id!==operationId||value.relation_name!==target.relation||value.resource_id!==target.resourceId||value.actor_id!==actor.userId)refuse('PRIMARY_RECEIPT_UNCONFIRMED')
  effects.push(value)
 }
 return effects
}
async function providerCopies(tx:RLSTx,actor:OperationalActor,adopted:Awaited<ReturnType<typeof readRetentionObligation>>,operationId:string){
 if(!adopted.plan.copyTargets.some(target=>target.adapter==='azure_document_version_v1'))return []
 return (await import('./document-provider-disposition')).prepareProviderCopyJobsIn(tx,actor,adopted,operationId)
}
async function noticeReadback(exec:SqlExecutor,organizationId:string,noticeIds:string[]){
 return noticeIds.length?(await exec.query<{notice_id:string;status:string;payload_expired:boolean;held:boolean}>(`SELECT d.notice_id::text,d.status,d.payload_expired_at IS NOT NULL AND d.payload_ciphertext='expired:privacy-notice-v1' AS payload_expired,
  EXISTS(SELECT FROM public.ue_legal_holds h WHERE h.organization_id=d.organization_id AND h.released_at IS NULL AND 'communication'=ANY(h.data_classes)
   AND(h.resource_ids IS NULL OR d.notice_id=ANY(h.resource_ids) OR d.incident_id=ANY(h.resource_ids))) AS held
  FROM public.ue_privacy_notice_deliveries d WHERE d.organization_id=$1 AND d.notice_id=ANY($2::uuid[]) ORDER BY d.notice_id`,[organizationId,noticeIds])).rows:[]
}
/** One canonical audited source transaction, with durable operation identity and exact policy/catalogue re-admission on retries. */
export async function executeRetentionObligation(tx:RLSTx,actor:OperationalActor,id:string,input:{operationId:string;relationOffset:number}){
 if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(input.operationId)||!Number.isSafeInteger(input.relationOffset)||input.relationOffset<0||input.relationOffset>2000)refuse('OPERATION_INVALID')
 await requireOperationalAdministrator(tx,actor)
 // Acquire the adopted quorum's complete principal fence before the shared retention fence, matching kernel writers.
 const initial=await readRetentionObligation(tx,actor,id)
 await lockRetentionDecision(tx,actor.organizationId)
 const adopted=await readRetentionObligation(tx,actor,id),exec=drizzleExecutor(tx),requestHash=hash([actor.userId,id,adopted.version.id,adopted.version.contentSha256,input.relationOffset])
 if(initial.version.id!==adopted.version.id||initial.version.contentSha256!==adopted.version.contentSha256)refuse('PLAN_CHANGED')
 const previous=(await exec.query<{details:Record<string,unknown>}>('SELECT details FROM public.audit_logs WHERE organization_id=$1 AND resource_type=\'ue_governance_instrument_versions\' AND resource_id=$2 AND action=\'retention.obligation.executed\' AND details->>\'operationId\'=$3 ORDER BY created_at DESC LIMIT 2',[actor.organizationId,adopted.version.id,input.operationId])).rows
 if(previous.length){if(previous.length!==1||previous[0].details.requestHash!==requestHash)refuse('OPERATION_CONFLICT');return {...previous[0].details,
  sourceReadback:await retentionObligationReadback(tx,actor,id,input.relationOffset),noticeReadback:await noticeReadback(exec,actor.organizationId,adopted.plan.noticeIds),primaryEffects:await primaryEffects(exec,actor,adopted,input.operationId),providerCopies:await providerCopies(tx,actor,adopted,input.operationId),replayed:true}}
 const primary=await primaryEffects(exec,actor,adopted,input.operationId)
 const provider=await providerCopies(tx,actor,adopted,input.operationId)
 let expired=0
 const communication=adopted.plan.classes.find(c=>c.dataClass==='communication')!
 if(communication.decision==='expire_verified_notice_payloads'&&adopted.plan.noticeIds.length){
  if(privacyNoticeDeliveryViolations((await exec.query(PRIVACY_NOTICE_DELIVERY_CATALOG_QUERY)).rows).length)refuse('PAYLOAD_STORAGE_AUTHORITY_REQUIRED')
  const result=await exec.query<{notice_id:string}>(`UPDATE public.ue_privacy_notice_deliveries d SET payload_ciphertext='expired:privacy-notice-v1',payload_expired_at=clock_timestamp(),payload_expired_by=$2,updated_at=clock_timestamp()
   WHERE d.organization_id=$1 AND d.notice_id=ANY($3::uuid[]) AND d.status='verified' AND d.payload_expired_at IS NULL
    AND(d.provider_receipt->>'deliveredAt')::timestamptz<=clock_timestamp()-make_interval(days=>$4::integer)
    AND NOT EXISTS(SELECT FROM public.ue_legal_holds h WHERE h.organization_id=d.organization_id AND h.released_at IS NULL AND 'communication'=ANY(h.data_classes)
      AND(h.resource_ids IS NULL OR d.notice_id=ANY(h.resource_ids) OR d.incident_id=ANY(h.resource_ids))) RETURNING notice_id`,[actor.organizationId,actor.userId,adopted.plan.noticeIds,communication.retainDays])
  expired=result.rows.length
 }
 const sourceReadback=await retentionObligationReadback(tx,actor,id,input.relationOffset)
 const notices=await noticeReadback(exec,actor.organizationId,adopted.plan.noticeIds)
 const missingNoticeIds=adopted.plan.noticeIds.filter(id=>!notices.some(r=>r.notice_id===id))
 const receipt={operationId:input.operationId,requestHash,obligationId:id,planVersionId:adopted.version.id,planSha256:adopted.version.contentSha256,
  expiredVerifiedNoticePayloads:expired,primaryEffects:primary,providerCopies:provider,noticeReadback:notices,missingNoticeIds,sourceReadback,dispositionComplete:false as const,cryptographicErasure:false as const}
 await appendCanonicalAuditLog(tx,{organizationId:actor.organizationId,userId:actor.userId,action:'retention.obligation.executed',resourceType:'ue_governance_instrument_versions',resourceId:adopted.version.id,details:receipt})
 return {...receipt,replayed:false}
}
