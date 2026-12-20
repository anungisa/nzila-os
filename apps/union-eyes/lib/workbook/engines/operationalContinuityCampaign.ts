/**
 * C01.3 — bounded portfolio of declared disruption exercises.
 * A declared scope is not an independently approved or exhaustive scenario inventory.
 * A reported measurement is not a real-world survival prediction or an OCI score.
 */
import { createHash } from 'node:crypto';
import {
  projectOperationalDisruption, type OperationalDependencyMap, type DependencyKind,
  type Availability, type ProjectedService, type OperationalDisruptionProjection,
} from './operationalDependencyExercise';
import {
  inspectExerciseObservations, type ExerciseObjective, type ExercisePlan, type ExerciseObservation,
  type ExerciseResult,
} from './operationalExerciseObservation';

export const CONTINUITY_CAMPAIGN_VERSION = '1.0.0';
const FAMILIES = ['financial','technology','records','stewardship','supplier','communications','combined'] as const;
export type ScenarioFamily = typeof FAMILIES[number];
export interface CampaignScenario {
  readonly id: string;
  readonly family: ScenarioFamily;
  readonly unavailable: readonly string[];
}
export interface ContinuityCampaign {
  readonly mapHash: string;
  readonly consentRef: string;
  readonly objectiveAuthorityRef: string;
  readonly objectives: readonly ExerciseObjective[];
  readonly scenarios: readonly CampaignScenario[];
}
export interface CampaignRun {
  readonly campaignHash: string;
  readonly scenarioId: string;
  readonly plan: ExercisePlan;
  readonly observations: readonly ExerciseObservation[];
}
type Projection = Extract<OperationalDisruptionProjection, {status:'hypothetical'}>;
export interface CampaignServiceObservation {
  readonly serviceId: string;
  readonly projected: Availability;
  readonly observation: ExerciseResult['outcome'];
  readonly interruptionMinutes: number | null;
  readonly maxInterruptionMinutes: number;
  readonly evidenceRef: string | null;
}
export interface CampaignScenarioReading {
  readonly id: string;
  readonly family: ScenarioFamily;
  readonly scenarioHash: string;
  readonly mode: ExercisePlan['mode'] | null;
  readonly services: readonly CampaignServiceObservation[];
}
type ServiceReading = 'reported_objective_miss' | 'incomplete' | 'reported_within_all_declared_objectives';
export type CampaignInspection =
  | {readonly status:'invalid';readonly reason:'invalid_map'|'invalid_campaign'|'invalid_run'|'reused_evidence';
      readonly independentlyVerified:false;readonly publicationAuthorized:false}
  | {readonly status:'reported';readonly campaignHash:string;readonly mapHash:string;
      readonly baseline:readonly ProjectedService[];
      readonly families:readonly {readonly family:ScenarioFamily;readonly declared:number}[];
      readonly scenarios:readonly CampaignScenarioReading[];
      readonly serviceReadings:readonly {readonly serviceId:string;readonly reading:ServiceReading}[];
      readonly independentlyVerified:false;readonly publicationAuthorized:false};

function ref(value:unknown):value is string {
  return typeof value==='string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
}
function digest(value:unknown):value is string {
  return typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
}
function exact(value:unknown,keys:readonly string[]):boolean {
  return value!==null && typeof value==='object' && !Array.isArray(value)
    && Object.keys(value).length===keys.length && keys.every(k=>Object.hasOwn(value,k));
}
function domain(kind:DependencyKind):Exclude<ScenarioFamily,'combined'>|null {
  switch(kind){
    case 'finance':return 'financial';
    case 'technology':return 'technology';
    case 'records':return 'records';
    case 'role':case 'authority':return 'stewardship';
    case 'supplier':return 'supplier';
    case 'communications':return 'communications';
    default:return null;
  }
}
/** Call after validating the declaration. Exact ordered scope, no inferred authority. */
export function hashContinuityCampaign(c:ContinuityCampaign):string {
  return createHash('sha256').update(JSON.stringify([
    CONTINUITY_CAMPAIGN_VERSION,'campaign',c.mapHash,c.consentRef,c.objectiveAuthorityRef,
    c.objectives.map(o=>[o.serviceId,o.maxInterruptionMinutes]),
    c.scenarios.map(s=>[s.id,s.family,[...s.unavailable].sort()]),
  ])).digest('hex');
}
function refuse(reason:Extract<CampaignInspection,{status:'invalid'}>['reason']):CampaignInspection {
  return Object.freeze({status:'invalid',reason,independentlyVerified:false,publicationAuthorized:false});
}
function matchesObjectives(a:readonly ExerciseObjective[], b:ReadonlyMap<string,number>):boolean {
  if(!Array.isArray(a)||a.length!==b.size)return false;
  const seen=new Set<string>();
  for(const o of a){
    if(!exact(o,['serviceId','maxInterruptionMinutes']) || !b.has(o.serviceId) ||
      seen.has(o.serviceId) || o.maxInterruptionMinutes!==b.get(o.serviceId))return false;
    seen.add(o.serviceId);
  }
  return true;
}
export function inspectContinuityCampaign(
  map:OperationalDependencyMap,campaign:ContinuityCampaign,runs:readonly CampaignRun[],
):CampaignInspection {
  if(!exact(campaign,['mapHash','consentRef','objectiveAuthorityRef','objectives','scenarios']) ||
    !digest(campaign.mapHash)||!ref(campaign.consentRef)||!ref(campaign.objectiveAuthorityRef)||
    !Array.isArray(campaign.scenarios)||campaign.scenarios.length<1||campaign.scenarios.length>32||
    !Array.isArray(campaign.objectives)||campaign.objectives.length>500)return refuse('invalid_campaign');
  const baseline=projectOperationalDisruption(map,{mapHash:campaign.mapHash,unavailable:[]});
  if(baseline.status!=='hypothetical')return refuse('invalid_map');
  if(campaign.objectives.length!==baseline.services.length)return refuse('invalid_campaign');
  const ids=new Set(baseline.services.map(s=>s.id));
  const objectives=new Map<string,number>();
  for(const o of campaign.objectives as readonly ExerciseObjective[]){
    if(!exact(o,['serviceId','maxInterruptionMinutes'])||!ids.has(o.serviceId)||objectives.has(o.serviceId)||
      !Number.isSafeInteger(o.maxInterruptionMinutes)||o.maxInterruptionMinutes<0)return refuse('invalid_campaign');
    objectives.set(o.serviceId,o.maxInterruptionMinutes);
  }
  const kinds=new Map(map.nodes.map(n=>[n.id,n.kind]));
  const scenarios=new Map<string,{declaration:CampaignScenario;projection:Projection}>();
  const fingerprints=new Set<string>();
  for(const s of campaign.scenarios as readonly CampaignScenario[]){
    if(!exact(s,['id','family','unavailable'])||!ref(s.id)||scenarios.has(s.id)||!FAMILIES.includes(s.family)||
      !Array.isArray(s.unavailable)||s.unavailable.length<1||s.unavailable.length>kinds.size||
      ![...s.unavailable].every(ref))return refuse('invalid_campaign');
    const domains=new Set(s.unavailable.map(id=>domain(kinds.get(id)!)));
    if(domains.has(null)||(s.family==='combined'?domains.size<2:domains.size!==1||!domains.has(s.family)))
      return refuse('invalid_campaign');
    const p=projectOperationalDisruption(map,{mapHash:campaign.mapHash,unavailable:s.unavailable});
    if(p.status!=='hypothetical'||fingerprints.has(p.scenarioHash))return refuse('invalid_campaign');
    fingerprints.add(p.scenarioHash);
    scenarios.set(s.id,{declaration:s,projection:p});
  }
  const campaignHash=hashContinuityCampaign(campaign);
  if(!Array.isArray(runs)||runs.length>scenarios.size)return refuse('invalid_run');
  const readings=new Map<string,Extract<ReturnType<typeof inspectExerciseObservations>,{status:'reported'}>>();
  const evidenceOwners=new Map<string,string>();
  for(const run of runs as readonly CampaignRun[]){
    if(!exact(run,['campaignHash','scenarioId','plan','observations'])||run.campaignHash!==campaignHash||
      !scenarios.has(run.scenarioId)||readings.has(run.scenarioId)||
      !exact(run.plan,['scenarioHash','consentRef','objectiveAuthorityRef','mode','objectives'])||
      run.plan.consentRef!==campaign.consentRef||run.plan.objectiveAuthorityRef!==campaign.objectiveAuthorityRef||
      !matchesObjectives(run.plan.objectives,objectives))return refuse('invalid_run');
    const {declaration}=scenarios.get(run.scenarioId)!;
    const reading=inspectExerciseObservations(map,{mapHash:campaign.mapHash,unavailable:declaration.unavailable},run.plan,run.observations);
    if(reading.status!=='reported')return refuse('invalid_run');
    for(const o of reading.results){
      if(o.evidenceRef===null)continue;
      const owner=evidenceOwners.get(o.evidenceRef);
      if(owner!==undefined&&owner!==run.scenarioId)return refuse('reused_evidence');
      evidenceOwners.set(o.evidenceRef,run.scenarioId);
    }
    readings.set(run.scenarioId,reading);
  }
  const results:CampaignScenarioReading[]=[];
  for(const {declaration:s,projection:p} of scenarios.values()){
    const reading=readings.get(s.id);
    const byService=new Map(reading?.results.map(o=>[o.serviceId,o])??[]);
    results.push(Object.freeze({id:s.id,family:s.family,scenarioHash:p.scenarioHash,mode:reading?.mode??null,
      services:Object.freeze(p.services.map(service=>{
        const o=byService.get(service.id);
        return Object.freeze({serviceId:service.id,projected:service.availability,observation:o?.outcome??'missing',
          interruptionMinutes:o?.interruptionMinutes??null,evidenceRef:o?.evidenceRef??null,
          maxInterruptionMinutes:objectives.get(service.id)!});
      }))}));
  }
  const serviceReadings=baseline.services.map(service=>{
    const outcomes=results.map(s=>({mode:s.mode,outcome:s.services.find(o=>o.serviceId===service.id)!.observation}));
    let reading:ServiceReading='incomplete';
    if(outcomes.some(o=>o.mode==='controlled_exercise'&&o.outcome==='reported_outside_objective'))reading='reported_objective_miss';
    else if(outcomes.every(o=>o.mode==='controlled_exercise'&&o.outcome==='reported_within_objective'))reading='reported_within_all_declared_objectives';
    return Object.freeze({serviceId:service.id,reading});
  });
  return Object.freeze({status:'reported',campaignHash,mapHash:baseline.mapHash,baseline:baseline.services,
    families:Object.freeze(FAMILIES.map(family=>Object.freeze({family,declared:results.filter(r=>r.family===family).length}))),
    scenarios:Object.freeze(results),serviceReadings:Object.freeze(serviceReadings),
    independentlyVerified:false,publicationAuthorized:false});
}
