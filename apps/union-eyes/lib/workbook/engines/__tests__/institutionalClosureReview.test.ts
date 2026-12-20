import { describe, expect, it } from 'vitest';
import { hashDecisionSubject, hashDecisionEvent, type DecisionEvent } from '../../../icra/traceability/decisionLineage';
import { hashDeliveryArtifact, type DeliveryScope, type DeliveryRecord, type ArtifactKind } from '../institutionalDeliveryRegister';
import { hashClosureInventory, hashContinuityPlanContent, hashDeferralContent, hashClosureMinuteContent,
  inspectInstitutionalClosure, type ClosureMinute, type ClosurePriority, type DeferredItem, type HandoverPin } from '../institutionalClosureReview';

const scope:DeliveryScope={institutionId:'org-a',assessmentId:'a-a',workbookId:'wb-a',engagementRef:'eng-a'};
const asOf='2026-12-20T12:00:00.000Z', day='2026-12-19';
const priorities:ClosurePriority[]=[{id:'payroll',actionRef:'payroll-action'},{id:'records',actionRef:'records-action'}];
const deferrals:DeferredItem[]=[{id:'records',reasonRef:'budget-review',ownerRoleRef:'records-steward',reviewDate:'2027-01-15'}];
const inventory=hashClosureInventory(scope,priorities.map(p=>p.id));
function record(kind:ArtifactKind,contentHash:string,decision:DecisionEvent['decision']='adopted'):DeliveryRecord{
  const artifact={kind,artifactId:kind+'-a',revision:1,contentHash,evidenceBundleHash:'b'.repeat(64)};
  const subject={institutionId:scope.institutionId,assessmentId:scope.assessmentId,candidateHash:hashDeliveryArtifact(scope,artifact),evidenceBundleHash:artifact.evidenceBundleHash};
  const e:DecisionEvent={subjectHash:hashDecisionSubject(subject),sequence:1,previousHash:null,decision,
    recordedAt:'2026-12-19T12:00:00.000Z',authorityRef:'authority',consentRef:'consent',decisionRef:kind+'-decision',
    rationaleRef:'rationale',instrumentRef:'instrument',replacementCandidateHash:null};
  const sources=[{kind:'evidence_bundle' as const,ref:subject.evidenceBundleHash},{kind:'authority' as const,ref:e.authorityRef},
    {kind:'consent' as const,ref:e.consentRef},{kind:'decision' as const,ref:e.decisionRef},{kind:'rationale' as const,ref:e.rationaleRef},
    {kind:'instrument' as const,ref:e.instrumentRef}].map(x=>({...x,subjectHash:e.subjectHash,availability:'available' as const}));
  return {artifact,events:[e],checkpoint:{count:1,headHash:hashDecisionEvent(e)},inventory:sources};
}
const plan=record('governance_continuity_plan',hashContinuityPlanContent(scope,priorities));
const deferred=record('deferred_items_list',hashDeferralContent(scope,deferrals));
const pin=(r:DeliveryRecord):HandoverPin=>({kind:r.artifact.kind,artifactId:r.artifact.artifactId,revision:r.artifact.revision,
  contentHash:r.artifact.contentHash,headHash:r.checkpoint.headHash!});
const minute:ClosureMinute={mode:'phase3_close',declaredDate:day,inventoryHash:inventory,
  items:[{id:'payroll',disposition:'reported_stabilized',evidenceRef:'exercise-record'},{id:'records',disposition:'deferred',evidenceRef:null}],
  handover:[pin(plan),pin(deferred)]};
function check(m=minute,records:readonly DeliveryRecord[]=[plan,deferred],p:readonly ClosurePriority[]|null=priorities,d:readonly DeferredItem[]|null=deferrals,
  expected=inventory,cutoff=asOf){
  const closure=record('closure_minute',hashClosureMinuteContent(scope,m));
  return inspectInstitutionalClosure(scope,[...records,closure],p,d,m,expected,cutoff);
}
describe('OCI closure integrity and honest deferral',()=>{
  it('binds reported stabilization and owned deferral to exact current adopted artifacts without declaring actual closure',()=>{
    expect(check()).toMatchObject({status:'reported',reading:'recorded_closure_with_deferrals',closureAuthorized:false,
      stabilizationVerified:false,embeddingRequired:false,items:[
        {id:'payroll',disposition:'reported_stabilized'},{id:'records',disposition:'deferred',reviewStatus:'scheduled'}]});
  });
  it('rejects amended plan content and substituted handover checkpoints',()=>{
    expect(check(minute,[plan,deferred],[{...priorities[0]!,actionRef:'changed'},priorities[1]!])).toMatchObject({status:'invalid'});
    expect(check({...minute,handover:[{...pin(plan),headHash:'c'.repeat(64)},pin(deferred)]})).toMatchObject({status:'invalid'});
  });
  it('refuses omitted, duplicated and invented item IDs against the pinned inventory',()=>{
    for(const items of [[minute.items[0]!],[minute.items[0]!,minute.items[0]!],[minute.items[0]!,{...minute.items[1]!,id:'invented'}]])
      expect(check({...minute,items})).toMatchObject({status:'invalid'});
    expect(check(minute,[plan,deferred],priorities,deferrals,'0'.repeat(64))).toMatchObject({status:'invalid'});
  });
  it('requires a reason, role owner and valid review date for every declared deferral',()=>{
    for(const d of [[],[{...deferrals[0]!,ownerRoleRef:''}],[{...deferrals[0]!,reasonRef:''}],[{...deferrals[0]!,reviewDate:'2026-02-30'}],
      [{...deferrals[0]!,reviewDate:'2026-12-18'}]]){
      const r=record('deferred_items_list',hashDeferralContent(scope,d));
      expect(check({...minute,handover:[pin(plan),pin(r)]},[plan,r],priorities,d)).toMatchObject({status:'invalid'});
    }
  });
  it('retains an overdue review without treating honest deferral as failure',()=>{
    expect(check(minute,[plan,deferred],priorities,deferrals,inventory,'2027-01-16T12:00:00.000Z'))
      .toMatchObject({reading:'recorded_closure_with_deferrals',items:[{}, {reviewStatus:'due_or_overdue'}]});
  });
  it('does not present an adopted minute with missing or contested plan evidence as complete',()=>{
    const gap={...plan,inventory:plan.inventory.filter(i=>i.kind!=='authority')};
    expect(check(minute,[gap,deferred])).toMatchObject({status:'reported',reading:'closure_reference_gaps',closureAuthorized:false});
  });
  it('honors early exit without requiring a governance plan or mandatory embedding',()=>{
    const m:ClosureMinute={mode:'early_exit',declaredDate:day,inventoryHash:inventory,
      items:priorities.map(p=>({id:p.id,disposition:'not_assessed',evidenceRef:null})),handover:[]};
    expect(check(m,[],null,null)).toMatchObject({status:'reported',reading:'recorded_early_exit',embeddingRequired:false,stabilizationVerified:false});
  });
  it('refuses phase-three completion with missing plan or unaccounted priorities',()=>{
    const m:ClosureMinute={...minute,items:priorities.map(p=>({id:p.id,disposition:'not_assessed',evidenceRef:null})),handover:[]};
    expect(check(m,[],null,null)).toMatchObject({status:'invalid'});
  });
  it('refuses to infer stabilization from an adopted closure minute without a reported evidence reference',()=>{
    expect(check({...minute,items:[{...minute.items[0]!,evidenceRef:null},minute.items[1]!]})).toMatchObject({status:'invalid'});
  });
  it('requires exact current handover inventory and does not confuse closure with authority',()=>{
    const extra=record('recognition_statement','a'.repeat(64));
    expect(check(minute,[plan,deferred,extra])).toMatchObject({status:'invalid'});
    expect(check({...minute,handover:[...minute.handover,pin(extra)]},[plan,deferred,extra]))
      .toMatchObject({status:'reported',closureAuthorized:false,publicationAuthorized:false,stabilizationVerified:false});
  });
  it('does not accept altered minute content or a draft minute as institutional closure',()=>{
    const wrong=record('closure_minute','e'.repeat(64));
    expect(inspectInstitutionalClosure(scope,[plan,deferred,wrong],priorities,deferrals,minute,inventory,asOf)).toMatchObject({status:'invalid'});
    const m=record('closure_minute',hashClosureMinuteContent(scope,minute));
    const draft={...m,events:[],checkpoint:{count:0,headHash:null},inventory:[]};
    expect(inspectInstitutionalClosure(scope,[plan,deferred,draft],priorities,deferrals,minute,inventory,asOf))
      .toMatchObject({status:'reported',reading:'closure_not_adopted'});
  });
});
