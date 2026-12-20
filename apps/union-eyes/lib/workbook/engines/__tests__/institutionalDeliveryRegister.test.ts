import { describe, expect, it } from 'vitest';
import { hashDecisionSubject, hashDecisionEvent, type DecisionEvent } from '../../../icra/traceability/decisionLineage';
import { hashDeliveryArtifact, inspectInstitutionalDelivery, type DeliveryScope, type DeliveryArtifact,
  type DeliveryRecord, type ArtifactKind } from '../institutionalDeliveryRegister';

const scope:DeliveryScope={institutionId:'org-a',assessmentId:'assess-a',workbookId:'wb-a',engagementRef:'engagement-a'};
const asOf='2026-12-20T12:00:00.000Z';
function record(kind:ArtifactKind,decision:DecisionEvent['decision']='adopted'):DeliveryRecord{
  const artifact:DeliveryArtifact={kind,artifactId:kind+'-a',revision:1,contentHash:'a'.repeat(64),evidenceBundleHash:'b'.repeat(64)};
  const subject={institutionId:scope.institutionId,assessmentId:scope.assessmentId,candidateHash:hashDeliveryArtifact(scope,artifact),
    evidenceBundleHash:artifact.evidenceBundleHash};
  const e:DecisionEvent={subjectHash:hashDecisionSubject(subject),sequence:1,previousHash:null,decision,
    recordedAt:'2026-12-19T12:00:00.000Z',authorityRef:'authority',consentRef:'consent',
    decisionRef:kind+'-decision',rationaleRef:'rationale',instrumentRef:'instrument',replacementCandidateHash:null};
  const inventory=[
    {kind:'evidence_bundle' as const,ref:subject.evidenceBundleHash},
    {kind:'authority' as const,ref:e.authorityRef},{kind:'consent' as const,ref:e.consentRef},
    {kind:'decision' as const,ref:e.decisionRef},{kind:'rationale' as const,ref:e.rationaleRef},
    {kind:'instrument' as const,ref:e.instrumentRef},
  ].map(v=>({...v,subjectHash:e.subjectHash,availability:'available' as const}));
  return {artifact,events:[e],checkpoint:{count:1,headHash:hashDecisionEvent(e)},inventory};
}
const reading=record('institutional_reading_note');
const plan=record('governance_continuity_plan');
const deferred=record('deferred_items_list');
const closure=record('closure_minute');
const inspect=(records:readonly DeliveryRecord[],s=scope)=>inspectInstitutionalDelivery(s,records,asOf);
function first(records:readonly DeliveryRecord[]){const result=inspect(records);if(result.status!=='reported')throw Error('expected reported');expect(result.artifacts).toHaveLength(12);return result.artifacts[0];}
describe('OCI canonical delivery artifact register',()=>{
  it('retains every canonical artifact slot and distinguishes absent from recorded adoption',()=>{
    const result=inspect([reading]);
    expect(result).toMatchObject({status:'reported',authorityVerified:false,publicationAuthorized:false,closureAuthorized:false,
    });
    if(result.status!=='reported')throw Error('fixture');
    expect(result.artifacts).toHaveLength(12);
    expect(result.artifacts.slice(0,2)).toMatchObject([{kind:'institutional_reading_note',adoptionRole:'sponsor',reading:'recorded_adoption'},
        {kind:'recognition_statement',reading:'not_supplied'}]);
  });
  it('keeps facilitator drafts and institutional decisions distinct',()=>{
    const r={...reading,events:[],checkpoint:{count:0,headHash:null},inventory:[]};
    expect(first([r])).toMatchObject({reading:'draft',draftRole:'facilitator',adoptionRole:'sponsor'});
    expect(first([record('institutional_reading_note','declined')])).toMatchObject({reading:'recorded_decline'});
    expect(first([record('institutional_reading_note','deferred')])).toMatchObject({reading:'recorded_deferral'});
  });
  it('retains missing or revoked source references as a distinct limitation on recorded adoption',()=>{
    const r={...reading,inventory:reading.inventory.slice(1)};
    expect(first([r])).toMatchObject({reading:'recorded_adoption_with_reference_gaps',referenceGaps:[{kind:'evidence_bundle'}]});
    expect(first([{...reading,inventory:reading.inventory.map(i=>i.kind==='authority'?{...i,availability:'revoked' as const}:i)}]))
      .toMatchObject({reading:'recorded_adoption_with_reference_gaps',referenceGaps:[{kind:'authority',availability:'revoked'}]});
  });
  it('refuses cross-institution, cross-workbook, engagement and content substitution',()=>{
    for(const s of [{...scope,institutionId:'org-b'},{...scope,workbookId:'wb-b'},{...scope,engagementRef:'other'}])
      expect(inspect([reading],s)).toMatchObject({status:'invalid'});
    expect(inspect([{...reading,artifact:{...reading.artifact,contentHash:'c'.repeat(64)}}])).toMatchObject({status:'invalid'});
    expect(inspect([{...reading,artifact:{...reading.artifact,kind:'recognition_statement'}}])).toMatchObject({status:'invalid'});
  });
  it('refuses duplicate artifact slots, duplicate artifact IDs and sparse records',()=>{
    expect(inspect([reading,reading])).toMatchObject({status:'invalid'});
    expect(inspect([reading,{...plan,artifact:{...plan.artifact,artifactId:reading.artifact.artifactId}}])).toMatchObject({status:'invalid'});
    expect(inspect(new Array(1))).toMatchObject({status:'invalid'});
  });
  it('retains dispute and withdrawal rather than continuing to show an adopted finding',()=>{
    for(const decision of ['disputed','withdrawn'] as const){
      const prior=reading.events[0]!;
      const e:DecisionEvent={...prior,sequence:2,previousHash:hashDecisionEvent(prior),decision,
        recordedAt:'2026-12-20T10:00:00.000Z',decisionRef:'second-decision'};
      const r={...reading,events:[prior,e],checkpoint:{count:2,headHash:hashDecisionEvent(e)},
        inventory:[...reading.inventory,{subjectHash:e.subjectHash,kind:'decision' as const,ref:e.decisionRef,availability:'available' as const}]};
      expect(first([r])).toMatchObject({reading:decision==='disputed'?'recorded_dispute':'recorded_withdrawal'});
    }
  });
  it('keeps governance ratification, sponsor closure and institution-owned successor artifacts distinct',()=>{
    const result=inspect([plan,deferred,closure]);
    if(result.status!=='reported')throw Error('fixture');
    expect(result.artifacts.find(a=>a.kind==='governance_continuity_plan')).toMatchObject({adoptionRole:'governance_body',reading:'recorded_adoption'});
    expect(result.artifacts.find(a=>a.kind==='closure_minute')).toMatchObject({adoptionRole:'sponsor'});
    expect(result.artifacts.find(a=>a.kind==='successor_briefing_package')).toMatchObject({draftRole:'institution',adoptionRole:'institution',reading:'not_supplied'});
    expect(result.closure).toMatchObject({minute:'recorded_adoption',governancePlan:'recorded_adoption',deferralList:'recorded_adoption',
      declaredClosed:false,embeddingRequired:false});
  });
  it('does not treat early exit, absent artifacts or an adopted closure minute as successful stabilization',()=>{
    expect(inspect([closure])).toMatchObject({closure:{minute:'recorded_adoption',governancePlan:'not_supplied',
      deferralList:'not_supplied',declaredClosed:false,embeddingRequired:false}});
  });
  it('does not infer competent authority or publication permission from any complete structural record',()=>{
    expect(inspect([reading,plan,deferred,closure])).toMatchObject({authorityVerified:false,
      publicationAuthorized:false,closureAuthorized:false,closure:{declaredClosed:false}});
  });
  it('rejects malformed checkpoint, future decision and missing inventory instead of manufacturing a finding',()=>{
    expect(inspect([{...reading,checkpoint:{count:0,headHash:null}}])).toMatchObject({status:'invalid'});
    expect(inspectInstitutionalDelivery(scope,[reading],'2026-12-18T00:00:00.000Z')).toMatchObject({status:'invalid'});
    expect(inspect([{...reading,inventory:undefined} as unknown as DeliveryRecord])).toMatchObject({status:'invalid'});
  });
});
