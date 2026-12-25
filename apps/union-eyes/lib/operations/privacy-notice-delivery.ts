import { createHash, randomUUID } from 'node:crypto'
import { asRlsTx } from '@/lib/authority/store/audit'
import type { SqlExecutor } from '@/lib/authority/store/executor'
import { appendCanonicalAuditLog } from '@/lib/audit/canonical-audit-chain'
import { readPrivacyDeliveryPlan } from './privacy-delivery-plan'
import { listPrivacyNotices, changePrivacyNotice } from './privacy-notices'
import type { OperationalActor } from './control-contract'
import { verifyPrivacyDeliveryReceipt, privacyReceiptChronologyValid, type PrivacyProviderReceipt } from './privacy-notice-delivery-contract'
export interface NoticeCipher { encrypt(content:string):Promise<string>; decrypt(ciphertext:string):Promise<string> }
export interface NoticeProvider {
 providerId:string; origin:string
 send(input:NoticeTransmission):Promise<void>
 read(input:Omit<NoticeTransmission,'content'>):Promise<unknown>
}
export type NoticeTransaction = <T>(job:(exec:SqlExecutor)=>Promise<T>)=>Promise<T>
export interface NoticeTransmission { organizationId:string; noticeId:string; assessmentVersionId:string; planVersionId:string; providerId:string; recipientId:string; contentDigest:string; content:string }
type Delivery = { notice_id:string; organization_id:string; incident_id:string; assessment_version_id:string; plan_version_id:string; plan_sha256:string;
 provider_id:string; recipient_id:string; content_digest:string; payload_ciphertext:string; queued_by:string; status:string; attempts:number; attempt_budget:number; lease_id:string|null; provider_receipt:unknown }
const hash = (text:string)=>createHash('sha256').update(text).digest('hex')
function refuse(code:string):never { throw Error('PRIVACY_DELIVERY_'+code) }
async function requireDeliveryStorage(exec:SqlExecutor) {
 if(!(await exec.query<{present:boolean}>("SELECT to_regclass('public.ue_privacy_notice_deliveries') IS NOT NULL AS present")).rows[0]?.present)refuse('STORAGE_UNAVAILABLE')
}
async function source(exec:SqlExecutor,actor:OperationalActor,incidentId:string,noticeId:string) {
 await requireDeliveryStorage(exec)
 const view=await listPrivacyNotices(asRlsTx(exec),actor,incidentId)
 if((await exec.query<{status:string}>('SELECT status FROM ue_operational_incidents WHERE organization_id=$1 AND id=$2',[actor.organizationId,incidentId])).rows[0]?.status==='closed')refuse('INCIDENT_CLOSED')
 const notice=view.notices.find(n=>n.id===noticeId)
 if(!notice||!view.assessment||notice.assessment_version_id!==view.assessment.instrumentVersionId||notice.failed_at||!notice.approved_at)refuse('CURRENT_NOTICE_REQUIRED')
 const adopted=await readPrivacyDeliveryPlan(exec,actor,incidentId,view.assessment)
 if(!adopted)refuse('ADOPTED_PLAN_REQUIRED')
 const {plan,version:v}=adopted,route=plan.routes.find(r=>r.recipientKind===notice.recipient_kind&&r.recipientScope===notice.recipient_scope)
 if(!route)refuse('EXACT_RECIPIENT_INVENTORY_REQUIRED')
 return {notice,plan,route,version:v}
}
const audit=(exec:SqlExecutor,actor:OperationalActor,noticeId:string,action:string,details:Record<string,unknown>)=>appendCanonicalAuditLog(asRlsTx(exec),{organizationId:actor.organizationId,userId:actor.userId,action:'privacy.delivery.'+action,resourceType:'ue_privacy_incident_notices',resourceId:noticeId,details})
function verifiedReceipt(value:unknown,binding:Omit<NoticeTransmission,'content'>,current:Awaited<ReturnType<typeof source>>){
 const receipt=verifyPrivacyDeliveryReceipt(value,binding,current.plan.publicKeySpki)
 return receipt&&privacyReceiptChronologyValid(receipt,[current.notice.approved_at,current.version.approvedAt])?receipt:null
}
export async function queuePrivacyNotice(exec:SqlExecutor,actor:OperationalActor,incidentId:string,noticeId:string,content:string,cipher:NoticeCipher) {
 if(typeof content!=='string'||content.length<20||Buffer.byteLength(content,'utf8')>80000)refuse('CONTENT_INVALID')
 const current=await source(exec,actor,incidentId,noticeId)
 if(current.notice.delivered_at||hash(content.trim())!==current.notice.content_digest)refuse('CONTENT_MISMATCH')
 const existing=(await exec.query<Delivery>('SELECT * FROM ue_privacy_notice_deliveries WHERE organization_id=$1 AND notice_id=$2 FOR UPDATE',[actor.organizationId,noticeId])).rows[0]
 if(existing){if(existing.plan_version_id!==current.version.id||existing.content_digest!==current.notice.content_digest)refuse('INTENT_CONFLICT');return {noticeId,status:existing.status,replayed:true}}
 const encrypted=await cipher.encrypt(content.trim())
 if(!encrypted||encrypted===content||encrypted.length>100000)refuse('ENCRYPTION_REQUIRED')
 await exec.query(`INSERT INTO ue_privacy_notice_deliveries(notice_id,organization_id,incident_id,assessment_version_id,plan_version_id,plan_sha256,provider_id,recipient_id,content_digest,payload_ciphertext,queued_by,attempt_budget)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,[noticeId,actor.organizationId,incidentId,current.plan.assessmentVersionId,current.version.id,current.version.contentSha256,current.plan.providerId,current.route.recipientId,current.notice.content_digest,encrypted,actor.userId,current.plan.maxAttempts])
 await audit(exec,actor,noticeId,'queued',{incidentId,planVersionId:current.version.id,contentDigest:current.notice.content_digest})
 return {noticeId,status:'pending',replayed:false}
}
export async function privacyDeliveryDetails(exec:SqlExecutor,actor:OperationalActor,incidentId:string,noticeId:string) {
 await requireDeliveryStorage(exec)
 await listPrivacyNotices(asRlsTx(exec),actor,incidentId)
 const row=(await exec.query<Pick<Delivery,'status'|'attempts'|'attempt_budget'|'provider_receipt'>>(`SELECT status,attempts,attempt_budget,provider_receipt FROM ue_privacy_notice_deliveries WHERE organization_id=$1 AND incident_id=$2 AND notice_id=$3`,[actor.organizationId,incidentId,noticeId])).rows[0]
 return {noticeId,delivery:row??null}
}
export async function revokePrivacyNoticeDelivery(exec:SqlExecutor,actor:OperationalActor,incidentId:string,noticeId:string) {
 await requireDeliveryStorage(exec)
 await listPrivacyNotices(asRlsTx(exec),actor,incidentId)
 const result=await exec.query(`UPDATE ue_privacy_notice_deliveries SET status='revoked',lease_id=NULL,lease_expires_at=NULL,updated_at=clock_timestamp()
 WHERE organization_id=$1 AND incident_id=$2 AND notice_id=$3 AND status='pending' RETURNING notice_id`,[actor.organizationId,incidentId,noticeId])
 if(!result.rows.length)refuse('REVOCATION_REQUIRES_IDLE_PENDING_INTENT')
 await audit(exec,actor,noticeId,'revoked',{incidentId});return {noticeId,status:'revoked'}
}
/** Each callback commits before returning. Provider I/O is outside transactions; every stage reloads current institutional authority.
 * Unknown send outcomes retry with the same notice idempotency identity, then require separately signed readback.
 */
export async function processPrivacyNoticeDelivery(transaction:NoticeTransaction,actor:OperationalActor,incidentId:string,noticeId:string,provider:NoticeProvider,cipher:NoticeCipher) {
 const lease=randomUUID()
 const claimed=await transaction(async exec=>{
  const current=await source(exec,actor,incidentId,noticeId)
  const row=(await exec.query<Delivery>('SELECT * FROM ue_privacy_notice_deliveries WHERE organization_id=$1 AND notice_id=$2 FOR UPDATE',[actor.organizationId,noticeId])).rows[0]
  if(!row)refuse('INTENT_REQUIRED')
  if(row.status==='verified')return null
  if(current.version.id!==row.plan_version_id||current.version.contentSha256!==row.plan_sha256||provider.providerId!==current.plan.providerId||provider.origin!==current.plan.origin)refuse('PLAN_OR_PROVIDER_CHANGED')
  const updated=await exec.query<Delivery>(`UPDATE ue_privacy_notice_deliveries SET status='processing',attempts=attempts+1,lease_id=$3,lease_expires_at=clock_timestamp()+interval '5 minutes',updated_at=clock_timestamp()
   WHERE organization_id=$1 AND notice_id=$2 AND attempts<attempt_budget AND(status='pending' OR(status='processing' AND lease_expires_at<=clock_timestamp())) RETURNING *`,[actor.organizationId,noticeId,lease])
  if(!updated.rows[0])refuse('LEASE_OR_BUDGET_UNAVAILABLE')
  await audit(exec,actor,noticeId,'claimed',{leaseId:lease,attempt:updated.rows[0].attempts})
  return {row:updated.rows[0],current}
 })
 if(!claimed)return {noticeId,status:'verified',replayed:true}
 const recheck=()=>transaction(async exec=>{
  const c=await source(exec,actor,incidentId,noticeId)
  const held=(await exec.query<{held:boolean}>(`SELECT status='processing' AND lease_id=$3 AND lease_expires_at>clock_timestamp() AS held FROM ue_privacy_notice_deliveries WHERE organization_id=$1 AND notice_id=$2`,[actor.organizationId,noticeId,lease])).rows[0]?.held
  if(!held||c.version.id!==claimed.current.version.id||c.version.contentSha256!==claimed.current.version.contentSha256)refuse('CURRENT_LEASE_OR_PLAN_REQUIRED')
 })
 let receipt:PrivacyProviderReceipt|null=null
 try {
  await recheck()
  const content=await cipher.decrypt(claimed.row.payload_ciphertext)
  if(hash(content)!==claimed.row.content_digest)refuse('PAYLOAD_CONFLICT')
  const input:NoticeTransmission={organizationId:actor.organizationId,noticeId,assessmentVersionId:claimed.row.assessment_version_id,planVersionId:claimed.row.plan_version_id,providerId:claimed.row.provider_id,recipientId:claimed.row.recipient_id,contentDigest:claimed.row.content_digest,content}
  const { content: _content, ...binding } = input
  // Read existing outcome first, making provider-before-ledger failure recoverable without a new send.
  receipt=verifiedReceipt(await provider.read(binding),binding,claimed.current)
  if(!receipt){await recheck();await provider.send(input);await recheck();receipt=verifiedReceipt(await provider.read(binding),binding,claimed.current)}
  if(!receipt)refuse('SIGNED_READBACK_REQUIRED')
  await recheck()
  await transaction(async exec=>{
   const current=await source(exec,actor,incidentId,noticeId)
   if(current.version.id!==claimed.row.plan_version_id)refuse('PLAN_CHANGED')
   const result=await exec.query(`UPDATE ue_privacy_notice_deliveries SET status='verified',provider_receipt=$4::jsonb,lease_id=NULL,lease_expires_at=NULL,failure_code=NULL,updated_at=clock_timestamp()
    WHERE organization_id=$1 AND notice_id=$2 AND status='processing' AND lease_id=$3 AND lease_expires_at>clock_timestamp() RETURNING notice_id`,[actor.organizationId,noticeId,lease,JSON.stringify(receipt)])
   if(!result.rows.length)refuse('LEASE_LOST')
   await changePrivacyNotice(asRlsTx(exec),actor,incidentId,noticeId,{action:'deliver',method:'verified_provider_receipt',evidence:'signed-receipt:'+receipt!.receiptId})
   await audit(exec,actor,noticeId,'verified',{receiptId:receipt!.receiptId,planVersionId:claimed.row.plan_version_id})
  })
  return {noticeId,status:'verified',replayed:false}
 }catch {
  // A receipt/ledger ambiguity is never called delivery. Provider idempotency and readback retain recovery identity.
  await transaction(async exec=>{
   await listPrivacyNotices(asRlsTx(exec),actor,incidentId)
   const result=await exec.query(`UPDATE ue_privacy_notice_deliveries SET status=CASE WHEN attempts>=attempt_budget THEN 'failed' ELSE 'pending' END,
    lease_id=NULL,lease_expires_at=NULL,failure_code='DELIVERY_UNCONFIRMED',updated_at=clock_timestamp()
    WHERE organization_id=$1 AND notice_id=$2 AND status='processing' AND lease_id=$3 AND lease_expires_at>clock_timestamp() RETURNING status`,[actor.organizationId,noticeId,lease])
   if(result.rows.length)await audit(exec,actor,noticeId,'unconfirmed',{planVersionId:claimed.row.plan_version_id})
  }).catch(()=>undefined)
  return {noticeId,status:'unconfirmed',replayed:false}
 }
}

/** Terminal attempts may reconcile an already delivered signed receipt, but cannot send or reset their budget. */
export async function reconcilePrivacyNoticeDelivery(transaction:NoticeTransaction,actor:OperationalActor,incidentId:string,noticeId:string,provider:NoticeProvider) {
 const current=await transaction(async exec=>{
  const sourceNow=await source(exec,actor,incidentId,noticeId),row=(await exec.query<Delivery>('SELECT * FROM ue_privacy_notice_deliveries WHERE organization_id=$1 AND notice_id=$2',[actor.organizationId,noticeId])).rows[0]
  if(!row||!['failed','verified'].includes(row.status)||sourceNow.version.id!==row.plan_version_id||provider.providerId!==sourceNow.plan.providerId||provider.origin!==sourceNow.plan.origin)refuse('TERMINAL_READBACK_ADMISSION_REQUIRED')
  return {row,sourceNow}
 })
 const binding={organizationId:actor.organizationId,noticeId,assessmentVersionId:current.row.assessment_version_id,planVersionId:current.row.plan_version_id,providerId:current.row.provider_id,recipientId:current.row.recipient_id,contentDigest:current.row.content_digest}
 const receipt=verifiedReceipt(await provider.read(binding),binding,current.sourceNow)
 if(!receipt)return {noticeId,status:'unconfirmed',replayed:false}
 return transaction(async exec=>{
  const fresh=await source(exec,actor,incidentId,noticeId)
  if(fresh.version.id!==current.row.plan_version_id||fresh.version.contentSha256!==current.row.plan_sha256)refuse('PLAN_CHANGED')
  const row=(await exec.query<Delivery>('SELECT * FROM ue_privacy_notice_deliveries WHERE organization_id=$1 AND notice_id=$2 FOR UPDATE',[actor.organizationId,noticeId])).rows[0]
  if(row?.status==='verified')return {noticeId,status:'verified',replayed:true}
  if(row?.status!=='failed')refuse('TERMINAL_READBACK_ADMISSION_REQUIRED')
  await exec.query("UPDATE ue_privacy_notice_deliveries SET status='verified',provider_receipt=$3::jsonb,failure_code=NULL,updated_at=clock_timestamp() WHERE organization_id=$1 AND notice_id=$2",[actor.organizationId,noticeId,JSON.stringify(receipt)])
  await changePrivacyNotice(asRlsTx(exec),actor,incidentId,noticeId,{action:'deliver',method:'verified_provider_receipt',evidence:'signed-receipt:'+receipt.receiptId})
  await audit(exec,actor,noticeId,'terminal_readback_reconciled',{receiptId:receipt.receiptId,attempts:row.attempts})
  return {noticeId,status:'verified',replayed:false}
 })
}
