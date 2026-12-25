import {z} from 'zod'
import type {RLSTx} from '@/lib/db/with-rls-context'
import {drizzleExecutor} from '@/lib/authority/store/route-adapter'
import type {OperationalActor} from '@/lib/operations/control-contract'
import {appendCanonicalAuditLog} from '@/lib/audit/canonical-audit-chain'
import {instrumentContentHash} from '@/lib/authority/store/governance-instruments'
import {documentProviderReceiptSchema,documentCopyDispositionEnabled,assertIntakeProviderOwnership} from '@/lib/documents/provider-copy-contract'
import {documentProviderCopyTargetSchema} from './owned-copy-contract'
import {lockRetentionDecision,requireReadCommittedRetention} from './sql'
import {deleteExactDocumentProviderCopy} from './document-provider-storage'
type ProviderTarget=z.infer<typeof documentProviderCopyTargetSchema>
export type ProviderCopyTransaction=<T>(work:(tx:RLSTx)=>Promise<T>)=>Promise<T>
const digest=z.string().regex(/^[a-f0-9]{64}$/)
const inputSchema=z.strictObject({obligationId:z.uuid(),planVersionId:z.uuid(),planSha256:digest,operationId:z.uuid(),resourceId:z.uuid()})
const materialSchema=z.strictObject({documentId:z.uuid(),versionId:z.uuid(),intakeId:z.uuid(),custodyId:z.uuid(),receipt:documentProviderReceiptSchema,
 custodySha256:digest,sourceSha256:digest,status:z.string(),documentType:z.string().nullable(),anchor:z.iso.datetime({offset:true}),storageKey:z.string(),contentHash:digest,held:z.boolean(),holdResourceIds:z.array(z.uuid()).min(1),documentProtected:z.boolean()})
const unavailable=(code:string):never=>{throw Error('UE_DOCUMENT_COPY_'+code)}
async function adoptedIn(tx:RLSTx,actor:OperationalActor,id:string){return (await import('./retention-obligation')).readRetentionObligation(tx,actor,id)}
function providerTargets(adopted:Awaited<ReturnType<typeof adoptedIn>>):ProviderTarget[]{
 return ((adopted.plan as {copyTargets?:unknown[]}).copyTargets??[]).flatMap(t=>{const p=documentProviderCopyTargetSchema.safeParse(t);return p.success?[p.data]:[]})
}
async function sourceIn(tx:RLSTx,actor:OperationalActor,adopted:Awaited<ReturnType<typeof adoptedIn>>,target:ProviderTarget){
 const exec=drizzleExecutor(tx),raw=(await exec.query<{value:unknown}>('SELECT public.ue_document_copy_material($1,$2,$3,$4) AS value',[actor.organizationId,adopted.version.id,adopted.version.contentSha256,target.resourceId])).rows[0]?.value
 const m=materialSchema.parse(raw)
 if(m.documentId!==target.documentId||m.versionId!==target.resourceId||m.custodyId!==target.custodyReceiptId||m.custodySha256!==target.custodySha256||m.sourceSha256!==target.sourceSha256)unavailable('EXACT_SOURCE_CHANGED')
 assertIntakeProviderOwnership(m.receipt,{organizationId:actor.organizationId,intakeId:m.intakeId,storageKey:m.storageKey,contentHash:m.contentHash,sizeBytes:m.receipt.sizeBytes})
 const copy=adopted.inventory.classes.find(c=>c.dataClass==='document')?.copies.find(c=>c.copyId===target.copyId)
 if(!copy||copy.systemId!==target.systemId||copy.kind!==target.kind||copy.custody!==target.custody)unavailable('EXACT_INVENTORY_COPY_REQUIRED')
 const period=adopted.plan.classes.find(c=>c.dataClass==='document')!
 if(target.effect==='delete_owned_version'&&!['dispose_owned_copies','redact_primary_content'].includes(period.decision))unavailable('EXPLICIT_COPY_DISPOSITION_REQUIRED')
 const now=(await exec.query<{now:string}>('SELECT clock_timestamp()::text AS now')).rows[0]?.now
 if(!now||!Number.isFinite(Date.parse(now)))unavailable('DATABASE_CLOCK_REQUIRED')
 const retained=target.effect==='retain_protected'||m.documentType==='member_submission'||m.documentProtected?'retained_protected'
  :m.held?'held':!['archived','deleted'].includes(m.status)?'active'
   :Date.parse(m.anchor)>Date.parse(now)-period.retainDays*86400000?'not_due':null
 return {material:m,retained}
}
function identity(actor:OperationalActor,adopted:Awaited<ReturnType<typeof adoptedIn>>,target:ProviderTarget,operationId:string){return instrumentContentHash({actor,planVersionId:adopted.version.id,planSha256:adopted.version.contentSha256,target,operationId})}
async function eventsIn(tx:RLSTx,actor:OperationalActor,version:string,operation:string,target:string,action:string){
 return (await drizzleExecutor(tx).query<{details:Record<string,unknown>;current_tx:boolean}>(`SELECT details,public.ue_case_domain_row_current(xmin) AS current_tx FROM public.audit_logs WHERE organization_id=$1 AND user_id=$2 AND resource_type='ue_governance_instrument_versions'
  AND resource_id=$3 AND action=$4 AND details->>'operationId'=$5 AND details->>'resourceId'=$6 ORDER BY created_at,id LIMIT 2`,[actor.organizationId,actor.userId,version,action,operation,target])).rows
}
/** Called from the EXISTING obligation execution transaction. This commits before the separate provider execution endpoint. */
export async function prepareProviderCopyJobsIn(tx:RLSTx,actor:OperationalActor,supplied:Awaited<ReturnType<typeof adoptedIn>>,operationId:string){
 z.uuid().parse(operationId)
 await requireReadCommittedRetention(tx)
 const initial=await adoptedIn(tx,actor,supplied.plan.obligationId);await lockRetentionDecision(tx,actor.organizationId)
 const adopted=await adoptedIn(tx,actor,supplied.plan.obligationId)
 if(initial.version.id!==adopted.version.id||adopted.version.id!==supplied.version.id||adopted.version.contentSha256!==supplied.version.contentSha256)unavailable('PLAN_CHANGED')
 const jobs=[]
 for(const target of providerTargets(adopted)){
  const source=await sourceIn(tx,actor,adopted,target),requestHash=identity(actor,adopted,target,operationId)
  const previous=await eventsIn(tx,actor,adopted.version.id,operationId,target.resourceId,'retention.copy.prepared')
  if(previous.length){if(previous.length!==1||previous[0].details.requestHash!==requestHash)unavailable('PREPARED_OPERATION_CONFLICT')}
  else await appendCanonicalAuditLog(tx,{organizationId:actor.organizationId,userId:actor.userId,action:'retention.copy.prepared',resourceType:'ue_governance_instrument_versions',resourceId:adopted.version.id,
   details:{operationId,resourceId:target.resourceId,copyId:target.copyId,requestHash,custodySha256:target.custodySha256,sourceSha256:target.sourceSha256}})
  jobs.push({operationId,resourceId:target.resourceId,copyId:target.copyId,state:source.retained??'prepared',providerExecuted:false,wholeCopyErasure:false})
 }
 return jobs
}
/** Bounded durable journal projection for the same actor/current adopted plan. No storage operation or plaintext locator read. */
export async function readProviderCopyOperationsIn(tx:RLSTx,actor:OperationalActor,supplied:Awaited<ReturnType<typeof adoptedIn>>){
 const adopted=await adoptedIn(tx,actor,supplied.plan.obligationId)
 if(adopted.version.id!==supplied.version.id||adopted.version.contentSha256!==supplied.version.contentSha256)unavailable('PLAN_CHANGED')
 const targets=providerTargets(adopted),rows=(await drizzleExecutor(tx).query<{action:string;details:Record<string,unknown>}>(`SELECT action,details FROM public.audit_logs
  WHERE organization_id=$1 AND user_id=$2 AND resource_type='ue_governance_instrument_versions' AND resource_id=$3
   AND action=ANY(ARRAY['retention.copy.prepared','retention.copy.observed','retention.copy.completed']) ORDER BY created_at DESC,id DESC LIMIT 150`,[actor.organizationId,actor.userId,adopted.version.id])).rows
 const seen=new Set<string>(),summaries=[]
 const outcomes=['absence_verified','already_absent_after_prepared','retained_provider_hold','held','active','not_due','retained_protected','provider_unavailable','content_or_identity_conflict','missing_unverified']
 for(const row of rows){
  const d=row.details,target=targets.find(t=>t.resourceId===d.resourceId&&t.copyId===d.copyId)
  if(!target||!z.uuid().safeParse(d.operationId).success)continue
  const key=String(d.operationId)+':'+target.resourceId;if(seen.has(key))continue;seen.add(key)
  summaries.push({operationId:String(d.operationId),resourceId:target.resourceId,copyId:target.copyId,planVersionId:adopted.version.id,planSha256:adopted.version.contentSha256,
   state:row.action==='retention.copy.completed'?'recorded':row.action==='retention.copy.prepared'?'prepared':'reconciliation_required',
   outcome:typeof d.outcome==='string'&&outcomes.includes(d.outcome)?d.outcome:null,wholeCopyErasure:false,cryptographicErasure:false})
  if(summaries.length===50)break
 }
 return summaries
}
/** Separate committed transaction callback. The existing current plan/kernel/period/hold source is re-admitted every time.
 * The shared retention fence remains held during one <=20s exact SDK operation. A lost final audit leaves its committed
 * prepared journal and immutable custody available to the SAME operation; a verified absent generation is never deleted twice.
 */
export async function executeProviderCopyDisposition(transaction:ProviderCopyTransaction,actor:OperationalActor,value:unknown,signal?:AbortSignal){
 const input=inputSchema.parse(value)
 if(!documentCopyDispositionEnabled())unavailable('DISPOSITION_NOT_ENABLED')
 signal?.throwIfAborted()
 return transaction(async tx=>{
  await requireReadCommittedRetention(tx)
  const first=await adoptedIn(tx,actor,input.obligationId);await lockRetentionDecision(tx,actor.organizationId)
  const adopted=await adoptedIn(tx,actor,input.obligationId)
  if(first.version.id!==adopted.version.id||adopted.version.id!==input.planVersionId||adopted.version.contentSha256!==input.planSha256)unavailable('PLAN_CHANGED')
  const target=providerTargets(adopted).find(c=>c.resourceId===input.resourceId);if(!target)return unavailable('EXACT_ADOPTED_TARGET_REQUIRED')
  const requestHash=identity(actor,adopted,target,input.operationId),prepared=await eventsIn(tx,actor,adopted.version.id,input.operationId,target.resourceId,'retention.copy.prepared')
  if(prepared.length!==1||prepared[0].current_tx||prepared[0].details.requestHash!==requestHash)unavailable('COMMITTED_PREPARED_OPERATION_REQUIRED')
  const source=await sourceIn(tx,actor,adopted,target),previous=await eventsIn(tx,actor,adopted.version.id,input.operationId,target.resourceId,'retention.copy.completed')
  if(previous.length){if(previous.length!==1||previous[0].details.requestHash!==requestHash)unavailable('FINAL_OPERATION_CONFLICT');return {...previous[0].details,replayed:true}}
  const observation=source.retained?{state:source.retained,deleteAttempted:false,evidenceSha256:instrumentContentHash([requestHash,source.retained])}
   :await deleteExactDocumentProviderCopy(source.material.receipt,{prepared:true,signal})
  // Provider acknowledgement cannot bypass a changed authority, hold, policy, parent, source digest or expiry window.
  const fresh=await adoptedIn(tx,actor,input.obligationId)
  if(fresh.version.id!==adopted.version.id||fresh.version.contentSha256!==adopted.version.contentSha256)unavailable('PLAN_CHANGED')
  const checked=await sourceIn(tx,actor,fresh,target)
  if(!source.retained&&checked.retained)unavailable('SOURCE_RETENTION_CHANGED_AFTER_PROVIDER')
  // A local hold/status decision does not prove bytes still exist after an earlier uncertain provider attempt.
  const terminal=['absence_verified','already_absent_after_prepared','retained_provider_hold'].includes(observation.state)
  const providerVerification=source.retained?'not_checked':observation.state==='retained_provider_hold'?'presence_verified'
   :['absence_verified','already_absent_after_prepared'].includes(observation.state)?'absence_verified':'conflict_or_unavailable'
  const receipt={operationId:input.operationId,resourceId:target.resourceId,copyId:target.copyId,planVersionId:adopted.version.id,planSha256:adopted.version.contentSha256,requestHash,
   custodySha256:target.custodySha256,sourceSha256:target.sourceSha256,outcome:observation.state,deleteAttempted:observation.deleteAttempted,evidenceSha256:observation.evidenceSha256,
   state:terminal?'recorded':'reconciliation_required',providerVerification,wholeCopyErasure:false,cryptographicErasure:false,providerVersionOnly:true}
  await appendCanonicalAuditLog(tx,{organizationId:actor.organizationId,userId:actor.userId,action:terminal?'retention.copy.completed':'retention.copy.observed',resourceType:'ue_governance_instrument_versions',resourceId:adopted.version.id,details:receipt})
  return {...receipt,replayed:false}
 })
}
