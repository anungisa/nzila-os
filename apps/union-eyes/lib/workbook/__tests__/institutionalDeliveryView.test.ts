import { describe, expect, it } from 'vitest';
import { inspectInstitutionalDelivery, hashDeliveryArtifact, type DeliveryRecord, type ArtifactKind, type DeliveryScope } from '../engines/institutionalDeliveryRegister';
import { hashDecisionSubject, hashDecisionEvent, type DecisionEvent } from '../../icra/traceability/decisionLineage';
import { buildInstitutionalDeliveryView, DELIVERY_ROLES, type DeliveryAudience, type DeliveryViewGrant } from '../institutionalDeliveryView';

const scope:DeliveryScope={institutionId:'org-a',assessmentId:'a-a',workbookId:'wb-a',engagementRef:'eng-a'};
const asOf='2026-12-20T12:00:00.000Z';
const all=['institutional_reading_note','recognition_statement','continuity_map','stewardship_density_register',
  'governance_interpretation_register','stabilization_pathway_document','redistribution_register','deferred_items_list',
  'governance_continuity_plan','closure_minute','successor_briefing_package','institutional_archive_index'] as const;
function record(kind:ArtifactKind,decision:DecisionEvent['decision']='adopted'):DeliveryRecord{
  const artifact={kind,artifactId:'private-artifact-'+kind,revision:1,contentHash:'a'.repeat(64),evidenceBundleHash:'b'.repeat(64)};
  const subject={institutionId:scope.institutionId,assessmentId:scope.assessmentId,candidateHash:hashDeliveryArtifact(scope,artifact),evidenceBundleHash:artifact.evidenceBundleHash};
  const e:DecisionEvent={subjectHash:hashDecisionSubject(subject),sequence:1,previousHash:null,decision,
    recordedAt:'2026-12-19T12:00:00.000Z',authorityRef:'secret-authority',consentRef:'secret-consent',
    decisionRef:'secret-decision',rationaleRef:'secret-rationale',instrumentRef:'secret-instrument',replacementCandidateHash:null};
  const inventory=[{kind:'evidence_bundle' as const,ref:subject.evidenceBundleHash},{kind:'authority' as const,ref:e.authorityRef},
    {kind:'consent' as const,ref:e.consentRef},{kind:'decision' as const,ref:e.decisionRef},{kind:'rationale' as const,ref:e.rationaleRef},
    {kind:'instrument' as const,ref:e.instrumentRef}].map(v=>({...v,subjectHash:e.subjectHash,availability:'available' as const}));
  return {artifact,events:[e],checkpoint:{count:1,headHash:hashDecisionEvent(e)},inventory};
}
const records=all.map(k=>record(k));
const grant=(audience:DeliveryAudience,allowedKinds:readonly ArtifactKind[]=all):DeliveryViewGrant=>({scope,audience,allowedKinds});
const build=(audience:DeliveryAudience,allowedKinds:readonly ArtifactKind[]=all,r:readonly DeliveryRecord[]=records)=>
  buildInstitutionalDeliveryView(scope,r,asOf,grant(audience,allowedKinds));
describe('OCI delivery role projection is not a permission grant',()=>{
  it('provides distinct facilitator, sponsor, steward, liaison, governance-body, witness, successor and independent reviewer orientations',()=>{
    expect(DELIVERY_ROLES).toHaveLength(8);
    for(const role of DELIVERY_ROLES){
      const result=build(role);
      expect(result).toMatchObject({status:'reported',audience:role,accessAuthorized:false,decisionAuthorized:false,publicationAuthorized:false});
      if(result.status==='reported')expect(result.artifacts.length).toBeGreaterThan(0);
    }
    const sponsor=build('sponsor'),successor=build('successor');
    if(sponsor.status!=='reported'||successor.status!=='reported')throw Error('fixture');
    expect(sponsor.artifacts.map(x=>x.kind)).toContain('closure_minute');
    expect(successor.artifacts.map(x=>x.kind)).not.toContain('institutional_reading_note');
  });
  it('intersects orientation with explicit artifact scope and never widens it',()=>{
    const result=build('facilitator',['recognition_statement']);
    expect(result).toMatchObject({status:'reported',artifacts:[{kind:'recognition_statement'}]});
    expect(build('facilitator',[])).toMatchObject({status:'reported',artifacts:[]});
    expect(build('successor',['institutional_reading_note'])).toMatchObject({status:'reported',artifacts:[]});
  });
  it('does not expose raw references, subject hashes, evidence hashes or artifact IDs in the view model',()=>{
    const result=build('independent_reviewer');
    const json=JSON.stringify(result);
    for(const secret of ['private-artifact','secret-authority','secret-consent','secret-decision','secret-rationale','secret-instrument',
      'contentHash','subjectHash','headHash','evidenceBundleHash','referenceGaps','artifactId','institutionId','workbookId'])expect(json).not.toContain(secret);
  });
  it('preserves a missing permitted slot without revealing out-of-scope record existence',()=>{
    const a=build('sponsor',['recognition_statement'],[]);
    const b=build('sponsor',['recognition_statement'],[record('institutional_reading_note')]);
    expect(a).toEqual(b);
    expect(a).toMatchObject({artifacts:[{kind:'recognition_statement',reading:'not_supplied'}]});
  });
  it('keeps reference gaps and recorded decisions explicit without exposing evidence references',()=>{
    const r=record('recognition_statement');
    expect(build('sponsor',['recognition_statement'],[{...r,inventory:r.inventory.slice(1)}]))
      .toMatchObject({artifacts:[{reading:'recorded_adoption_with_reference_gaps',hasReferenceGaps:true}]});
    expect(build('sponsor',['recognition_statement'],[record('recognition_statement','deferred')]))
      .toMatchObject({artifacts:[{reading:'recorded_deferral'}]});
  });
  it('rejects cross-scope, unknown audience and malformed explicit scope',()=>{
    for(const g of [{...grant('sponsor'),scope:{...scope,workbookId:'other'}},{...grant('sponsor'),audience:'admin'},
      {...grant('sponsor'),allowedKinds:['unknown']},{...grant('sponsor'),allowedKinds:['recognition_statement','recognition_statement']},
      {...grant('sponsor'),allowedKinds:new Array(1)}])
      expect(buildInstitutionalDeliveryView(scope,records,asOf,g as DeliveryViewGrant)).toMatchObject({status:'unavailable'});
  });
  it('returns generic unavailable for invalid lineage without reflecting identifiers or errors',()=>{
    const r=record('recognition_statement');
    expect(build('sponsor',['recognition_statement'],[{...r,checkpoint:{count:0,headHash:null}}]))
      .toEqual({status:'unavailable',accessAuthorized:false,decisionAuthorized:false,publicationAuthorized:false});
  });
});
