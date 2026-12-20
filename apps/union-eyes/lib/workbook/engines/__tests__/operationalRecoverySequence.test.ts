import { describe, expect, it } from 'vitest';
import { hashOperationalDependencyMap, projectOperationalDisruption, type OperationalDependencyMap, type DependencyResource } from '../operationalDependencyExercise';
import { inspectOperationalRecovery, hashRecoveryPlan, type RecoveryPlan, type RecoveryStep } from '../operationalRecoverySequence';

const node=(id:string,kind:DependencyResource['kind'],requires:readonly (readonly string[])[]=[],complete=true):DependencyResource=>
  ({id,kind,requires,baseline:'available',complete});
const map:OperationalDependencyMap={institutionId:'org-a',workbookId:'wb-a',nodes:[
  node('bank','finance'),node('cloud','technology'),node('steward','role'),
  node('authority','authority',[['steward']]),node('offline-ledger','records'),
  node('fallback','technology',[['cloud']]),node('manual','technology',[['authority'],['offline-ledger']]),
  node('payment','service',[['bank'],['cloud','manual']]),
  node('procurement','service',[['cloud','fallback','manual']]),
]};
const scenario={mapHash:hashOperationalDependencyMap(map),unavailable:['bank','cloud','offline-ledger']};
const projection=projectOperationalDisruption(map,scenario);
if(projection.status!=='hypothetical')throw Error('bad fixture');
const step=(id:string,resourceId:string,requires:readonly string[],durationMinutes:number,dependsOn:readonly string[]=[]):RecoveryStep=>
  ({id,resourceId,requires,durationMinutes,dependsOn,methodRef:id+'-method'});
const plan:RecoveryPlan={mapHash:scenario.mapHash,scenarioHash:projection.scenarioHash,
  authorityRef:'authority-a',consentRef:'consent-a',objectives:[
    {serviceId:'payment',maxInterruptionMinutes:120},{serviceId:'procurement',maxInterruptionMinutes:30}],
  steps:[step('restore-ledger','offline-ledger',['authority'],15),step('restore-bank','bank',['authority'],60),
    step('restore-cloud','cloud',['authority'],40,['restore-ledger'])]};
describe('OCI bounded hypothetical recovery sequencing',()=>{
  it('tracks cumulative ordered recovery, projected restoration and objective misses without claiming an exercise',()=>{
    expect(inspectOperationalRecovery(map,scenario,plan)).toMatchObject({
      status:'hypothetical',planHash:hashRecoveryPlan(plan),independentlyVerified:false,executionAuthorized:false,
      steps:[{id:'restore-ledger',status:'projected_restored',elapsedMinutes:15},
        {id:'restore-bank',status:'projected_restored',elapsedMinutes:75},
        {id:'restore-cloud',status:'projected_restored',elapsedMinutes:115}],
      services:[{serviceId:'payment',projectedRecoveryMinutes:75,reading:'projected_within_objective'},
        {serviceId:'procurement',projectedRecoveryMinutes:15,reading:'projected_within_objective'}]});
  });
  it('refuses to restore through a prerequisite sharing the failed target',()=>{
    const p={...plan,steps:[step('circular-fallback','cloud',['fallback'],5)]};
    expect(inspectOperationalRecovery(map,scenario,p)).toMatchObject({steps:[{status:'blocked',unavailablePrerequisites:['fallback']}],
      services:[{reading:'unestablished'},{reading:'unestablished'}]});
  });
  it('distinguishes unknown prerequisites and refuses to infer restoration',()=>{
    const m={...map,nodes:map.nodes.map(n=>n.id==='authority'?{...n,complete:false}:n)};
    const sc={...scenario,mapHash:hashOperationalDependencyMap(m)};
    const pr=projectOperationalDisruption(m,sc);
    if(pr.status!=='hypothetical')throw Error('bad fixture');
    expect(inspectOperationalRecovery(m,sc,{...plan,mapHash:sc.mapHash,scenarioHash:pr.scenarioHash}))
      .toMatchObject({steps:[{status:'unestablished',unknownPrerequisites:['authority']},{status:'unestablished'},{status:'blocked'}]});
  });
  it('does not count a failed dependency step as completed or silently skip elapsed work',()=>{
    const p={...plan,steps:[step('bad','cloud',['fallback'],7),step('dependent','bank',['authority'],60,['bad']),
      step('independent','offline-ledger',['authority'],15)]};
    expect(inspectOperationalRecovery(map,scenario,p)).toMatchObject({steps:[
      {status:'blocked',elapsedMinutes:0},{status:'blocked',elapsedMinutes:0},
      {status:'projected_restored',elapsedMinutes:15}]});
  });
  it('retains an objective miss and never labels unresolved services as recovered',()=>{
    const p={...plan,objectives:[{serviceId:'payment',maxInterruptionMinutes:30},{serviceId:'procurement',maxInterruptionMinutes:10}]};
    expect(inspectOperationalRecovery(map,scenario,p)).toMatchObject({services:[
      {reading:'projected_outside_objective',projectedRecoveryMinutes:75},
      {reading:'projected_outside_objective',projectedRecoveryMinutes:15}]});
    expect(inspectOperationalRecovery(map,scenario,{...p,steps:[]})).toMatchObject({services:[
      {reading:'unestablished',projectedRecoveryMinutes:null},{reading:'unestablished',projectedRecoveryMinutes:null}]});
  });
  it('refuses cross-map and scenario replay, invalid step ordering and duplicate restoration targets',()=>{
    for(const p of [{...plan,mapHash:'0'.repeat(64)},{...plan,scenarioHash:'0'.repeat(64)},
      {...plan,steps:[step('late','bank',['authority'],1,['future']),step('future','cloud',['authority'],1)]},
      {...plan,steps:[step('a','bank',['authority'],1),step('b','bank',['authority'],1)]},
      {...plan,steps:[step('a','bank',['authority'],1,['a'])]},
      {...plan,steps:[step('a','steward',['authority'],1)]}])
      expect(inspectOperationalRecovery(map,scenario,p)).toMatchObject({status:'invalid'});
  });
  it('refuses invented, empty or sparse prerequisites and invalid durations',()=>{
    for(const s of [step('a','bank',['missing'],1),step('a','bank',[],1),
      step('a','bank',new Array<string>(1),1),step('a','bank',['authority'],-1),
      step('a','bank',['authority'],Number.MAX_SAFE_INTEGER)])
      expect(inspectOperationalRecovery(map,scenario,{...plan,steps:[s]})).toMatchObject({status:'invalid'});
  });
  it('does not declare recovery just because a restored node still has failed intrinsic dependencies',()=>{
    const m={...map,nodes:map.nodes.map(n=>n.id==='bank'?{...n,requires:[['cloud']]}:n)};
    const sc={...scenario,mapHash:hashOperationalDependencyMap(m)};
    const pr=projectOperationalDisruption(m,sc);
    if(pr.status!=='hypothetical')throw Error('bad fixture');
    const p={...plan,mapHash:sc.mapHash,scenarioHash:pr.scenarioHash,steps:[step('a','bank',['authority'],1)]};
    expect(inspectOperationalRecovery(m,sc,p)).toMatchObject({steps:[{status:'blocked'}],
      services:[{serviceId:'payment',reading:'unestablished'},{serviceId:'procurement',reading:'unestablished'}]});
  });
  it('requires every service objective and preserves input immutability',()=>{
    expect(inspectOperationalRecovery(map,scenario,{...plan,objectives:[plan.objectives[0]!]})).toMatchObject({status:'invalid'});
    const input=structuredClone(plan),before=JSON.stringify(input);
    const result=inspectOperationalRecovery(map,scenario,input);
    expect(result).toEqual(inspectOperationalRecovery(map,scenario,input));
    expect(JSON.stringify(input)).toBe(before);
    expect(Object.isFrozen(result)).toBe(true);
  });
});
