import type { RLSTx } from '@/lib/db/with-rls-context'
import { drizzleExecutor } from '@/lib/authority/store/route-adapter'
import { readInstrumentHistory,instrumentContentHash } from '@/lib/authority/store/governance-instruments'
import { readInformationInventory } from '@/lib/retention/information-inventory'
import { retentionObligationReadback } from '@/lib/retention/retention-obligation'
import { inspectDecisionProofExitInventory } from '@/lib/audit/decision-proof-registry-runtime'
import { tenantExitClosurePlanSchema } from './closure-plan-contract'
import { appendExitLifecycleEvent } from './institution-transfer'
import type { TenantExitActor } from './contract'
import {currentInstitutionRevocationExecution,type InstitutionResidualSettlement} from './institution-revocation-context'
async function closureIn(tx:RLSTx,actor:TenantExitActor,programmeId:string){
 const exec=drizzleExecutor(tx),version=(await readInstrumentHistory(exec,{organizationId:actor.organizationId,kind:'policy',key:'exit-closure-plan.'+programmeId})).current
 if(!version||!version.approvedAt||instrumentContentHash(version.content)!==version.contentSha256)throw Error('EXIT_RESIDUAL_CURRENT_PLAN_REQUIRED')
 const plan=tenantExitClosurePlanSchema.parse(version.content)
 if(plan.state!=='active'||plan.organizationId!==actor.organizationId||plan.programmeId!==programmeId||plan.expiresAt<=Date.now())throw Error('EXIT_RESIDUAL_CURRENT_PLAN_REQUIRED')
 return {exec,plan,version}
}
/** Responsibility acceptance is an action by the actual named custodian. It
 * neither gives that person content access nor impersonates an external body.
 */
export async function acceptInstitutionResidualCustody(tx:RLSTx,actor:TenantExitActor,programmeId:string,input:{operationId:string;obligationId:string}){
 const {plan,version}=await closureIn(tx,actor,programmeId)
 const obligation=plan.residualObligations.find(value=>value.obligationId===input.obligationId)
 if(!obligation||obligation.responsiblePrincipalId!==actor.userId||obligation.handling!=='retain_and_review'||obligation.reviewAt<=Date.now())throw Error('EXIT_RESIDUAL_NAMED_CUSTODIAN_REQUIRED')
 return appendExitLifecycleEvent(tx,actor,programmeId,input.operationId,'custody_accepted',{obligationId:obligation.obligationId,closureVersionId:version.id,closureSha256:version.contentSha256,authority:obligation.authority,reviewAt:obligation.reviewAt})
}
/** Reconciles actual governed retention source, every inventoried copy and
 * durable responsibility acknowledgments. Retained/unknown external copies
 * stay explicit obligations. This never treats wholePopulationVerified=false
 * as verified erasure, or a declaration as delivery/proof settlement.
 */
export async function readInstitutionResidualContinuity(tx:RLSTx,actor:TenantExitActor,programmeId:string){
 const {exec,plan,version}=await closureIn(tx,actor,programmeId)
 const inventory=await readInformationInventory(tx,actor)
 if(inventory.state!=='adopted'||inventory.version.id!==plan.informationInventory.versionId||inventory.version.digest!==plan.informationInventory.contentSha256||!inventory.inventory)throw Error('EXIT_RESIDUAL_INVENTORY_CHANGED')
 const acceptances=(await exec.query<{actor_user_id:string;payload:{obligationId:string;closureVersionId:string;closureSha256:string}}>(`SELECT actor_user_id,payload FROM public.ue_tenant_exit_lifecycle_events WHERE organization_id=$1 AND programme_id=$2 AND event_type='custody_accepted'`,[actor.organizationId,programmeId])).rows
 const retained=plan.residualObligations.filter(o=>o.handling==='retain_and_review')
 for(const obligation of retained)if(obligation.reviewAt<=Date.now()||!acceptances.some(a=>a.actor_user_id===obligation.responsiblePrincipalId&&a.payload.obligationId===obligation.obligationId&&a.payload.closureVersionId===version.id&&a.payload.closureSha256===version.contentSha256))throw Error('EXIT_RESIDUAL_CUSTODY_ACCEPTANCE_REQUIRED')
 const retention=retained.filter(o=>o.kind==='retention')
 if(retention.length!==1)throw Error('EXIT_RESIDUAL_EXACT_RETENTION_OBLIGATION_REQUIRED')
 const pages=[];let offset:number|null=0
 while(offset!==null){
  const page=await retentionObligationReadback(tx,actor,retention[0].recordId,offset)
  if(page.version.id!==retention[0].authority.versionId||page.version.contentSha256!==retention[0].authority.contentSha256)throw Error('EXIT_RESIDUAL_RETENTION_AUTHORITY_CHANGED')
  pages.push(page);offset=page.nextRelationOffset
  if(pages.length>100)throw Error('EXIT_RESIDUAL_CENSUS_BOUNDS')
 }
 const copies=inventory.inventory.classes.flatMap(c=>c.copies.map(copy=>({dataClass:c.dataClass,...copy})))
 for(const copy of copies)if(!retained.some(o=>o.kind==='contractual_continuity'&&o.recordId===copy.copyId&&o.authority.versionId===plan.informationInventory.versionId&&o.authority.contentSha256===plan.informationInventory.contentSha256))throw Error('EXIT_RESIDUAL_COPY_CUSTODY_REQUIRED')
 const proofs=await inspectDecisionProofExitInventory(actor.organizationId)
 if(proofs.state!=='observed'||proofs.registeredPending!==0||proofs.registeredProcessing!==0||proofs.registeredQuarantined!==0||proofs.legacyReferences!==0)throw Error('EXIT_RESIDUAL_DECISION_PROOF_SETTLEMENT_REQUIRED')
 const toSettle=plan.residualObligations.filter(o=>o.handling==='settle_before_termination')
 let settlements:InstitutionResidualSettlement[]=[]
 if(toSettle.length){
  const invocation=currentInstitutionRevocationExecution(actor.organizationId)
  if(!invocation||invocation.programmeId!==programmeId||invocation.actor.userId!==actor.userId)throw Error('EXIT_RESIDUAL_PREBOUND_INVOCATION_REQUIRED')
  settlements=await invocation.settlements()
  if(settlements.length!==toSettle.length||toSettle.some(o=>!settlements.some(receipt=>receipt.obligationId===o.obligationId&&receipt.kind===o.kind&&receipt.recordId===o.recordId&&receipt.sourceVerified===true)))throw Error('EXIT_RESIDUAL_EXACT_SETTLEMENT_RECEIPTS_REQUIRED')
 }
 return {closureVersionId:version.id,closureSha256:version.contentSha256,retentionVersionId:retention[0].authority.versionId,retentionSha256:retention[0].authority.contentSha256,
  retainedObligations:retained.map(o=>({obligationId:o.obligationId,kind:o.kind,recordId:o.recordId,responsiblePrincipalId:o.responsiblePrincipalId,reviewAt:o.reviewAt})),
  settledObligations:settlements,
  population:pages.flatMap(page=>page.population),copies:copies.map(copy=>({copyId:copy.copyId,dataClass:copy.dataClass,kind:copy.kind,custody:copy.custody,retained:true})),
  proofs,retainedContinuityAccepted:true,wholePopulationVerified:false,disposalAuthorized:false,cryptographicErasure:false}
}
