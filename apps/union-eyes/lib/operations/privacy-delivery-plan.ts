import type { SqlExecutor } from '@/lib/authority/store/executor'
import { readInstrumentHistory, instrumentContentHash } from '@/lib/authority/store/governance-instruments'
import { loadIssuanceApproval } from '@/lib/authority/store/facts'
import type { OperationalActor } from './control-contract'
import { privacyDeliveryKey, privacyDeliveryPlanSchema } from './privacy-notice-delivery-contract'
export interface PrivacyDeliveryAssessment {instrumentVersionId:string;contentDigest:string;requiredRecipients:readonly {recipientKind:string;recipientScope:string}[]}
/** Same adopted-instrument store and current-version reader as all other governance consumers. */
export async function readPrivacyDeliveryPlan(exec:SqlExecutor,actor:OperationalActor,incidentId:string,assessment:PrivacyDeliveryAssessment) {
 const v=(await readInstrumentHistory(exec,{organizationId:actor.organizationId,kind:'policy',key:privacyDeliveryKey(incidentId)})).current
 if(!v||!v.approvalRequestId||!v.approvedBy||v.approvedBy===v.authoredBy)return null
 const parsed=privacyDeliveryPlanSchema.safeParse(v.content),approval=await loadIssuanceApproval(exec,actor.organizationId,v.approvalRequestId)
 if(!parsed.success||parsed.data.state!=='active'||instrumentContentHash(v.content)!==v.contentSha256||parsed.data.organizationId!==actor.organizationId||parsed.data.incidentId!==incidentId
  ||parsed.data.assessmentVersionId!==assessment.instrumentVersionId||parsed.data.assessmentSha256!==assessment.contentDigest
  ||!approval||approval.status!=='satisfied'||approval.subjectType!=='instrument_version'||approval.subjectId!==v.id||!approval.approvingLines.includes(v.approvedBy))return null
 const plan=parsed.data
 if(plan.routes.length!==assessment.requiredRecipients.length||!assessment.requiredRecipients.every(r=>plan.routes.some(p=>p.recipientKind===r.recipientKind&&p.recipientScope===r.recipientScope)))return null
 return {plan,version:v}
}
