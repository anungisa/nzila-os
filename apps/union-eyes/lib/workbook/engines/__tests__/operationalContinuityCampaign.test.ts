import { describe, expect, it } from 'vitest';
import { hashOperationalDependencyMap, projectOperationalDisruption, type OperationalDependencyMap } from '../operationalDependencyExercise';
import { hashExercisePlan, type ExerciseObservation, type ExercisePlan } from '../operationalExerciseObservation';
import { hashContinuityCampaign, inspectContinuityCampaign, type ContinuityCampaign, type CampaignRun } from '../operationalContinuityCampaign';

const map: OperationalDependencyMap = {institutionId:'institution-a',workbookId:'workbook-a',nodes:[
  {id:'bank',kind:'finance',baseline:'available',complete:true,requires:[]},
  {id:'cash',kind:'finance',baseline:'available',complete:true,requires:[['steward']]},
  {id:'steward',kind:'role',baseline:'available',complete:true,requires:[]},
  {id:'cloud',kind:'technology',baseline:'available',complete:true,requires:[]},
  {id:'manual',kind:'records',baseline:'unknown',complete:false,requires:[]},
  {id:'procurement',kind:'service',baseline:'available',complete:true,requires:[['bank','cash'],['cloud','manual']]},
  {id:'payroll',kind:'service',baseline:'available',complete:true,requires:[['bank'],['steward']]},
]};
const mapHash=hashOperationalDependencyMap(map);
const campaign: ContinuityCampaign={mapHash,consentRef:'consent-a',objectiveAuthorityRef:'authority-a',
  objectives:[{serviceId:'payroll',maxInterruptionMinutes:60},{serviceId:'procurement',maxInterruptionMinutes:120}],
  scenarios:[
    {id:'bank-disruption',family:'financial',unavailable:['bank']},
    {id:'steward-loss',family:'stewardship',unavailable:['steward']},
    {id:'combined-loss',family:'combined',unavailable:['bank','steward','cloud']},
  ]};
function run(id:string, mode:ExercisePlan['mode']='controlled_exercise',minutes=30):CampaignRun {
  const scenario=campaign.scenarios.find(s=>s.id===id)!;
  const projection=projectOperationalDisruption(map,{mapHash,unavailable:scenario.unavailable});
  if(projection.status!=='hypothetical')throw Error('bad fixture');
  const plan:ExercisePlan={scenarioHash:projection.scenarioHash,consentRef:campaign.consentRef,
    objectiveAuthorityRef:campaign.objectiveAuthorityRef,mode,objectives:campaign.objectives};
  const observations:ExerciseObservation[]=campaign.objectives.map(o=>({planHash:hashExercisePlan(plan),serviceId:o.serviceId,
    state:'measured',interruptionMinutes:minutes,evidenceRef:id+'-'+o.serviceId}));
  return {campaignHash:hashContinuityCampaign(campaign),scenarioId:id,plan,observations};
}
describe('OCI continuity campaign coverage without resilience scoring',()=>{
  it('keeps hypothetical projections and controlled reported observations separate',()=>{
    const result=inspectContinuityCampaign(map,campaign,[run('bank-disruption')]);
    expect(result).toMatchObject({status:'reported',independentlyVerified:false,publicationAuthorized:false,
      baseline:[{id:'payroll',availability:'available'},{id:'procurement',availability:'available'}],
      scenarios:[
        {id:'bank-disruption',mode:'controlled_exercise',services:[
          {serviceId:'payroll',projected:'unavailable',observation:'reported_within_objective'},
          {serviceId:'procurement',projected:'available',observation:'reported_within_objective'}]},
        {id:'steward-loss',mode:null,services:[{observation:'missing'},{observation:'missing'}]},
        {id:'combined-loss',mode:null,services:[{projected:'unavailable',observation:'missing'},{projected:'unavailable',observation:'missing'}]},
      ],
      serviceReadings:[{serviceId:'payroll',reading:'incomplete'},{serviceId:'procurement',reading:'incomplete'}]});
  });
  it('reports uncovered scenario families explicitly instead of treating them as inapplicable',()=>{
    expect(inspectContinuityCampaign(map,campaign,[])).toMatchObject({families:[
      {family:'financial',declared:1},{family:'technology',declared:0},{family:'records',declared:0},
      {family:'stewardship',declared:1},{family:'supplier',declared:0},{family:'communications',declared:0},
      {family:'combined',declared:1}]});
  });
  it('never substitutes tabletop or synthetic measurements for controlled observations',()=>{
    expect(inspectContinuityCampaign(map,campaign,[run('bank-disruption'),run('steward-loss','tabletop'),run('combined-loss','synthetic')]))
      .toMatchObject({serviceReadings:[{reading:'incomplete'},{reading:'incomplete'}]});
    expect(inspectContinuityCampaign(map,campaign,campaign.scenarios.map(s=>run(s.id))))
      .toMatchObject({serviceReadings:[{reading:'reported_within_all_declared_objectives'},{reading:'reported_within_all_declared_objectives'}],
        independentlyVerified:false,publicationAuthorized:false});
  });
  it('retains a controlled objective miss despite other missing results',()=>{
    expect(inspectContinuityCampaign(map,campaign,[run('bank-disruption','controlled_exercise',90)]))
      .toMatchObject({serviceReadings:[{serviceId:'payroll',reading:'reported_objective_miss'},{serviceId:'procurement',reading:'incomplete'}]});
  });
  it('retains refusals and missing observations even with an otherwise complete campaign',()=>{
    const a=run('bank-disruption');
    const changed:CampaignRun={...a,observations:[{...a.observations[0]!,state:'refused',interruptionMinutes:null,evidenceRef:null}]};
    expect(inspectContinuityCampaign(map,campaign,[changed,run('steward-loss'),run('combined-loss')]))
      .toMatchObject({serviceReadings:[{reading:'incomplete'},{reading:'incomplete'}],scenarios:[
        {services:[{observation:'refused'},{observation:'missing'}]}, {}, {}]});
  });
  it('refuses changed scope, objectives, consent, campaign hash and scenario substitution',()=>{
    const a=run('bank-disruption');
    for(const v of [{...a,campaignHash:'0'.repeat(64)},{...a,scenarioId:'steward-loss'},
      {...a,plan:{...a.plan,consentRef:'other'}},{...a,plan:{...a.plan,objectives:[{serviceId:'payroll',maxInterruptionMinutes:999}]}}])
      expect(inspectContinuityCampaign(map,campaign,[v])).toMatchObject({status:'invalid'});
    expect(inspectContinuityCampaign({...map,institutionId:'other'},campaign,[a])).toMatchObject({status:'invalid'});
  });
  it('refuses empty, duplicate, mislabeled, or single-domain combined scenarios',()=>{
    for(const scenarios of [[],[campaign.scenarios[0]!,campaign.scenarios[0]!],
      [campaign.scenarios[0]!,{...campaign.scenarios[0]!,id:'duplicate'}],
      [{id:'bad',family:'financial',unavailable:['cloud']}],
      [{id:'bad',family:'combined',unavailable:['bank','cash']}],
      [{id:'bad',family:'financial',unavailable:[]}]] as ContinuityCampaign['scenarios'][])
      expect(inspectContinuityCampaign(map,{...campaign,scenarios},[])).toMatchObject({status:'invalid'});
    const a=run('bank-disruption');
    expect(inspectContinuityCampaign(map,campaign,[a,a])).toMatchObject({status:'invalid'});
  });
  it('refuses sparse dependency and scenario arrays without throwing',()=>{
    const bad=structuredClone(map) as {nodes:{requires:string[][]}[]};
    bad.nodes[5]!.requires[0]=new Array<string>(1);
    const m=bad as unknown as OperationalDependencyMap;
    expect(projectOperationalDisruption(m,{mapHash:hashOperationalDependencyMap(m),unavailable:[]})).toMatchObject({status:'invalid'});
    expect(projectOperationalDisruption(map,{mapHash,unavailable:new Array<string>(1)})).toMatchObject({status:'invalid'});
    expect(inspectContinuityCampaign(map,{...campaign,scenarios:new Array(1)},[])).toMatchObject({status:'invalid'});
  });
  it('bounds total dependency edges before expensive projection',()=>{
    const ids=Array.from({length:100},(_,i)=>'r'+i);
    const nodes:OperationalDependencyMap['nodes']=[
      ...ids.map(id=>({id,kind:'technology' as const,baseline:'available' as const,complete:true,requires:[]})),
      ...Array.from({length:250},(_,i)=>({id:'s'+i,kind:'service' as const,baseline:'available' as const,complete:true,requires:[ids]})),
    ];
    const m={...map,nodes};
    expect(projectOperationalDisruption(m,{mapHash:hashOperationalDependencyMap(m),unavailable:[]})).toMatchObject({status:'invalid'});
  });
  it('does not count reused evidence references across different scenario runs as complete',()=>{
    const a=run('bank-disruption'),b=run('steward-loss');
    const reused={...b,observations:b.observations.map(o=>({...o,evidenceRef:a.observations[0]!.evidenceRef}))};
    expect(inspectContinuityCampaign(map,campaign,[a,reused,run('combined-loss')])).toMatchObject({status:'invalid'});
  });
});
