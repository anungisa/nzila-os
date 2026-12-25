import {z} from 'zod'
import {DATA_CLASS_IDS} from './data-classes'
import {copyTargetSchema} from './owned-copy-contract'
export const RETENTION_OBLIGATION_PREFIX='retention-obligation.'
export const retentionObligationKey=(id:string)=>RETENTION_OBLIGATION_PREFIX+z.uuid().parse(id)
const digest=z.string().regex(/^[a-f0-9]{64}$/),reference=z.strictObject({versionId:z.uuid(),contentSha256:digest})
const dataClass=z.string().refine(id=>DATA_CLASS_IDS.includes(id))
export const RETENTION_SOURCE_CLASSES:Readonly<Record<string,string>>={'user_management.organization_users':'member_record','user_management.org_auth_policies':'governance_shared',audit_logs:'audit_log',claims:'case_file',grievances:'case_file',organization_members:'member_record',documents:'document',document_versions:'document',ue_document_copy_custody:'document',ue_document_copy_bindings:'document',messages:'communication',message_threads:'communication',ue_privacy_notice_deliveries:'communication',member_dues_ledger:'financial_record',dues_transactions:'financial_record',employer_remittances:'financial_record',gl_transaction_log:'financial_record'}
/** An accountable retention decision over the exact physical catalogue and declared copies.
 * Independent adoption grants only the enumerated source adapter; it cannot turn a declaration into provider erasure.
 */
export const retentionObligationSchema=z.strictObject({
 schema:z.literal('ue.retention-obligation.v1'),state:z.enum(['active','revoked']),organizationId:z.uuid(),obligationId:z.uuid(),
 retentionPolicy:reference,informationInventory:reference,catalogueSha256:digest,
 /** Optional existing critical two-line institution classification; never inferred from catalogue visibility. */
 exitScope:z.strictObject({programmeId:z.uuid(),classificationVersionId:z.uuid(),classificationSha256:digest}).optional(),
 purpose:z.string().trim().min(10).max(1000),validFrom:z.iso.datetime(),expiresAt:z.iso.datetime(),
 classes:z.array(z.strictObject({dataClass,retainDays:z.int().min(1).max(36500),
  decision:z.enum(['retain','expire_verified_notice_payloads','redact_primary_content','dispose_owned_copies']),basis:z.string().trim().min(10).max(1000),reviewAt:z.iso.datetime(),
 })).length(DATA_CLASS_IDS.length),
 relations:z.array(z.strictObject({relation:z.string().regex(/^(?:[a-z_][a-z0-9_]{0,62}\.)?[a-z_][a-z0-9_]{0,62}$/),shapeSha256:digest,
  dataClass:z.string().refine(id=>DATA_CLASS_IDS.includes(id)||id==='governance_shared'),
  retentionBasis:z.string().trim().min(10).max(1000),
 })).max(2000),
 /** A bounded exact subpopulation. No member/case/document/audit/ledger row is deleted by this adapter. */
 noticeIds:z.array(z.uuid()).max(100),
 primaryTargets:z.array(z.strictObject({relation:z.enum(['organization_members','claims','grievances','documents','messages']),resourceId:z.uuid(),sourceSha256:digest,effect:z.enum(['redact_content','retain_protected'])})).max(100).default([]),
 copyTargets:z.array(copyTargetSchema).max(100).default([]),
}).superRefine((plan,ctx)=>{
 const issue=(message:string)=>ctx.addIssue({code:'custom',message})
 if(Date.parse(plan.expiresAt)<=Date.parse(plan.validFrom))issue('Invalid obligation validity window')
 if(new Set(plan.classes.map(c=>c.dataClass)).size!==DATA_CLASS_IDS.length||DATA_CLASS_IDS.some(id=>!plan.classes.some(c=>c.dataClass===id)))issue('Every data class requires an explicit retention decision')
 if(new Set(plan.relations.map(r=>r.relation)).size!==plan.relations.length||new Set(plan.noticeIds).size!==plan.noticeIds.length)issue('Duplicate source identity')
 for(const c of plan.classes){
  if(c.decision==='expire_verified_notice_payloads'&&c.dataClass!=='communication')issue('Verified notice expiry requires communication scope')
  if(c.decision==='redact_primary_content'&&!['member_record','case_file','document','communication'].includes(c.dataClass))issue('Immutable audit and financial content cannot be redacted')
  if(c.decision==='dispose_owned_copies'&&!['case_file','document'].includes(c.dataClass))issue('Only exact source-owned case search/document-version copies have an adapter')
  if(Date.parse(c.reviewAt)<=Date.parse(plan.validFrom))issue('Retention review must follow the decision window start')
 }
 if(plan.noticeIds.length&&!plan.classes.some(c=>c.dataClass==='communication'&&c.decision==='expire_verified_notice_payloads'))issue('Exact payload expiry decision required')
 if(new Set(plan.primaryTargets.map(t=>t.relation+':'+t.resourceId)).size!==plan.primaryTargets.length)issue('Duplicate primary source identity')
 for(const target of plan.primaryTargets){const id=RETENTION_SOURCE_CLASSES[target.relation];if(target.effect==='redact_content'&&!plan.classes.some(c=>c.dataClass===id&&c.decision==='redact_primary_content'))issue('Primary content effect requires its explicit class decision')}
 if(plan.primaryTargets.length+plan.copyTargets.length>100)issue('One operation supports at most100 exact primary/copy targets')
 if(new Set(plan.copyTargets.map(t=>t.relation+':'+t.resourceId)).size!==plan.copyTargets.length)issue('Duplicate owned copy identity')
 for(const target of plan.copyTargets){
  if(target.adapter==='knowledge_base_case_search_v1'&&target.effect==='redact_content'&&!plan.classes.some(c=>c.dataClass==='case_file'&&['redact_primary_content','dispose_owned_copies'].includes(c.decision)))issue('Owned copy effect requires its explicit class decision')
  if(target.adapter==='azure_document_version_v1'&&target.effect==='delete_owned_version'&&!plan.classes.some(c=>c.dataClass==='document'&&['redact_primary_content','dispose_owned_copies'].includes(c.decision)))issue('Provider copy effect requires its explicit document decision')
 }
 for(const r of plan.relations)if(RETENTION_SOURCE_CLASSES[r.relation]&&RETENTION_SOURCE_CLASSES[r.relation]!==r.dataClass)issue('Protected source relation classification differs')
})
export type RetentionObligation=z.infer<typeof retentionObligationSchema>
