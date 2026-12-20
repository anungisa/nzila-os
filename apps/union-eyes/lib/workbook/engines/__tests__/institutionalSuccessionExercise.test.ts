import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { hashOperationalDependencyMap, projectOperationalDisruption, type OperationalDependencyMap } from '../operationalDependencyExercise';
import { hashInstitutionalManifest, type InstitutionalManifest, type ArchivePayload, type ArtifactKind } from '../institutionalArchive';
import { hashSuccessionPlan, inspectSuccessionExercise, type SuccessionPlan, type SuccessionObservation } from '../institutionalSuccessionExercise';

const map:OperationalDependencyMap={institutionId:'org-a',workbookId:'wb-a',nodes:[
  {id:'incumbent',kind:'role',baseline:'available',complete:true,requires:[]},
  {id:'provider',kind:'technology',baseline:'available',complete:true,requires:[]},
  {id:'successor',kind:'role',baseline:'available',complete:true,requires:[]},
  {id:'local-records',kind:'records',baseline:'available',complete:true,requires:[]},
  {id:'authority',kind:'authority',baseline:'available',complete:true,requires:[['successor']]},
  {id:'procurement',kind:'service',baseline:'available',complete:true,requires:[['incumbent','successor'],['provider','local-records'],['authority']]},
  {id:'reporting',kind:'service',baseline:'available',complete:true,requires:[['incumbent','successor'],['provider','local-records']]},
]};
const scenario={mapHash:hashOperationalDependencyMap(map),unavailable:['incumbent','provider']};
const projection=projectOperationalDisruption(map,scenario);
if(projection.status!=='hypothetical')throw Error('fixture');
const kinds:ArtifactKind[]=['readme','decision_history','evidence_index','dependency_map','exercise_records','stabilization_records','governing_instruments'];
const payloads:ArchivePayload[]=kinds.map(kind=>({path:kind+'.json',bytes:new TextEncoder().encode(JSON.stringify({fixture:kind}))}));
const manifest:InstitutionalManifest={version:'1.0.0',institutionId:'org-a',workbookId:'wb-a',entries:payloads.map((p,i)=>({
  path:p.path,kind:kinds[i]!,byteLength:p.bytes.byteLength,sha256:createHash('sha256').update(p.bytes).digest('hex')}))};
const plan:SuccessionPlan={mapHash:scenario.mapHash,scenarioHash:projection.scenarioHash,
  manifestHash:hashInstitutionalManifest(manifest),consentRef:'consent',authorityRef:'authority-ref',protocolRef:'protocol',
  excludedRoleIds:['incumbent'],excludedProviderIds:['provider'],successorRoleId:'successor',
  objectives:[{serviceId:'procurement',maxInterruptionMinutes:60},{serviceId:'reporting',maxInterruptionMinutes:120}]};
const observation=(serviceId:string):SuccessionObservation=>({planHash:hashSuccessionPlan(plan),serviceId,
  mode:'controlled_exercise',reconstruction:'reported_completed',operation:'reported_completed',
  excludedDependencies:'reported_absent',authority:'reported_established',interruptionMinutes:30,
  reconstructionEvidenceRef:serviceId+'-reconstruction',operationEvidenceRef:serviceId+'-operation',
  independenceEvidenceRef:serviceId+'-independence',authorityEvidenceRef:serviceId+'-authority'});
const a=observation('procurement'),b=observation('reporting');
const run=(observations:readonly SuccessionObservation[],p=plan,m=manifest,bytes=payloads)=>
  inspectSuccessionExercise(map,scenario,p,m,bytes,observations);
describe('OCI independent succession exercise coverage',()=>{
  it('separates archive integrity, model projection, reconstruction, operation and reported independence',()=>{
    expect(run([a,b])).toMatchObject({status:'reported',archiveIntegrity:'bytes_match',independentlyVerified:false,
      transitionAuthorized:false,restorationVerified:false,services:[
        {serviceId:'procurement',projected:'available',reading:'reported_within_objective'},
        {serviceId:'reporting',projected:'available',reading:'reported_within_objective'}]});
  });
  it('never converts matching archive bytes or missing observations into successful succession',()=>{
    expect(run([])).toMatchObject({services:[{reading:'incomplete'},{reading:'incomplete'}],restorationVerified:false});
  });
  it('retains reliance on excluded steward or provider and incomplete authority as separate blockers',()=>{
    expect(run([{...a,excludedDependencies:'reported_used'},{...b,authority:'unknown',authorityEvidenceRef:null}]))
      .toMatchObject({services:[{reading:'reported_dependency_used'},{reading:'incomplete'}]});
  });
  it('does not infer successful operation from reconstruction alone',()=>{
    expect(run([{...a,operation:'not_exercised',operationEvidenceRef:null,interruptionMinutes:null},b]))
      .toMatchObject({services:[{reading:'incomplete'},{reading:'reported_within_objective'}]});
  });
  it('keeps reported failure and missed recovery objectives visible',()=>{
    expect(run([{...a,reconstruction:'reported_incomplete'},{...b,interruptionMinutes:121}]))
      .toMatchObject({services:[{reading:'reported_incomplete'},{reading:'reported_outside_objective'}]});
  });
  it('never upgrades synthetic or tabletop reports to controlled succession',()=>{
    expect(run([{...a,mode:'synthetic'},{...b,mode:'tabletop'}]))
      .toMatchObject({services:[{reading:'incomplete'},{reading:'incomplete'}]});
  });
  it('refuses an archive missing a required artifact or with substituted bytes or scope',()=>{
    const m={...manifest,entries:manifest.entries.slice(0,-1)};
    expect(run([],{...plan,manifestHash:hashInstitutionalManifest(m)},m,payloads.slice(0,-1))).toMatchObject({status:'invalid'});
    expect(run([],plan,manifest,[{...payloads[0]!,bytes:new Uint8Array(payloads[0]!.bytes.length)},...payloads.slice(1)])).toMatchObject({status:'invalid'});
    expect(run([],{...plan,manifestHash:'a'.repeat(64)})).toMatchObject({status:'invalid'});
  });
  it('refuses a nominal independence exercise that leaves the incumbent or provider available',()=>{
    expect(run([],{...plan,excludedRoleIds:['successor']})).toMatchObject({status:'invalid'});
    expect(run([],{...plan,excludedProviderIds:['local-records']})).toMatchObject({status:'invalid'});
    expect(run([],{...plan,successorRoleId:'incumbent'})).toMatchObject({status:'invalid'});
  });
  it('refuses duplicate service observations, changed plan hashes and reused evidence across services or evidence types',()=>{
    for(const obs of [[a,a],[{...a,planHash:'0'.repeat(64)}],[a,{...b,operationEvidenceRef:a.operationEvidenceRef}],
      [{...a,operationEvidenceRef:a.reconstructionEvidenceRef}]])
      expect(run(obs)).toMatchObject({status:'invalid'});
  });
  it('does not conceal a contradiction between reported operation and blocked modeled dependencies',()=>{
    const m={...map,nodes:map.nodes.map(n=>n.id==='local-records'?{...n,requires:[['provider']]}:n)};
    const sc={...scenario,mapHash:hashOperationalDependencyMap(m)};
    const pr=projectOperationalDisruption(m,sc);
    if(pr.status!=='hypothetical')throw Error('fixture');
    const p={...plan,mapHash:sc.mapHash,scenarioHash:pr.scenarioHash};
    const obs=[a,b].map(o=>({...o,planHash:hashSuccessionPlan(p)}));
    expect(inspectSuccessionExercise(m,sc,p,manifest,payloads,obs))
      .toMatchObject({services:[{reading:'reported_model_conflict'},{reading:'reported_model_conflict'}]});
  });
});
