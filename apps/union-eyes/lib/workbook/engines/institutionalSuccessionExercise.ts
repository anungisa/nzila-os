/**
 * C01.3 — institutional succession exercise inspection. No personal score,
 * independently verified recovery, authority grant, or operational instruction.
 * Role identifiers are process dependencies, not employee surveillance records.
 */
import { createHash } from 'node:crypto';
import { projectOperationalResources, type OperationalDependencyMap, type DisruptionScenario,
  type Availability } from './operationalDependencyExercise';
import { inspectInstitutionalArchive, type InstitutionalManifest, type ArchivePayload,
  type ArtifactKind } from './institutionalArchive';
import type { ExerciseObjective, ExercisePlan } from './operationalExerciseObservation';

export const SUCCESSION_EXERCISE_VERSION='1.0.0';
const REQUIRED_KINDS:readonly ArtifactKind[]=Object.freeze(['readme','decision_history','evidence_index',
  'dependency_map','exercise_records','stabilization_records','governing_instruments']);
export interface SuccessionPlan {
  readonly mapHash:string;
  readonly scenarioHash:string;
  readonly manifestHash:string;
  readonly consentRef:string;
  readonly authorityRef:string;
  readonly protocolRef:string;
  readonly excludedRoleIds:readonly string[];
  readonly excludedProviderIds:readonly string[];
  readonly successorRoleId:string;
  readonly objectives:readonly ExerciseObjective[];
}
type Completion='reported_completed'|'reported_incomplete'|'not_exercised'|'refused'|'unknown';
type Independence='reported_absent'|'reported_used'|'unknown'|'refused';
type Authority='reported_established'|'reported_unestablished'|'unknown'|'refused';
export interface SuccessionObservation {
  readonly planHash:string;
  readonly serviceId:string;
  readonly mode:ExercisePlan['mode'];
  readonly reconstruction:Completion;
  readonly operation:Completion;
  readonly excludedDependencies:Independence;
  readonly authority:Authority;
  readonly interruptionMinutes:number|null;
  readonly reconstructionEvidenceRef:string|null;
  readonly operationEvidenceRef:string|null;
  readonly independenceEvidenceRef:string|null;
  readonly authorityEvidenceRef:string|null;
}
type Reading='incomplete'|'reported_dependency_used'|'reported_incomplete'|'reported_model_conflict'|
  'reported_outside_objective'|'reported_within_objective';
export interface SuccessionServiceReading {
  readonly serviceId:string;
  readonly projected:Availability;
  readonly successorAvailability:Availability;
  readonly maxInterruptionMinutes:number;
  readonly observation:Readonly<SuccessionObservation>|null;
  readonly reading:Reading;
}
export type SuccessionInspection=
  | {readonly status:'invalid';readonly reason:'invalid_projection'|'invalid_plan'|'invalid_archive'|'invalid_observation';
      readonly restorationVerified:false;readonly independentlyVerified:false;readonly transitionAuthorized:false}
  | {readonly status:'reported';readonly planHash:string;readonly archiveIntegrity:'bytes_match';
      readonly services:readonly SuccessionServiceReading[];
      readonly restorationVerified:false;readonly independentlyVerified:false;readonly transitionAuthorized:false};

const ref=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function exact(v:unknown,keys:readonly string[]):boolean{
  return v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
}
function list(v:unknown):v is readonly string[]{
  return Array.isArray(v)&&v.length>0&&v.length<=100&&[...v].every(ref)&&new Set(v).size===v.length;
}
function validEvidence(state:unknown,reported:readonly string[],other:readonly string[],evidence:unknown):boolean{
  return typeof state==='string'&&(reported.includes(state)?ref(evidence):other.includes(state)&&evidence===null);
}
export function hashSuccessionPlan(p:SuccessionPlan):string{
  return createHash('sha256').update(JSON.stringify([SUCCESSION_EXERCISE_VERSION,'succession',p.mapHash,p.scenarioHash,
    p.manifestHash,p.consentRef,p.authorityRef,p.protocolRef,[...p.excludedRoleIds].sort(),
    [...p.excludedProviderIds].sort(),p.successorRoleId,p.objectives.map(o=>[o.serviceId,o.maxInterruptionMinutes])
  ])).digest('hex');
}
function refuse(reason:Extract<SuccessionInspection,{status:'invalid'}>['reason']):SuccessionInspection{
  return Object.freeze({status:'invalid',reason,restorationVerified:false,independentlyVerified:false,transitionAuthorized:false});
}
export function inspectSuccessionExercise(map:OperationalDependencyMap,scenario:DisruptionScenario,plan:SuccessionPlan,
  manifest:InstitutionalManifest,payloads:readonly ArchivePayload[],observations:readonly SuccessionObservation[]):SuccessionInspection{
  const projection=projectOperationalResources(map,scenario);
  if(projection.status!=='hypothetical')return refuse('invalid_projection');
  if(!exact(plan,['mapHash','scenarioHash','manifestHash','consentRef','authorityRef','protocolRef','excludedRoleIds',
    'excludedProviderIds','successorRoleId','objectives'])||plan.mapHash!==projection.mapHash||
    plan.scenarioHash!==projection.scenarioHash||!hash(plan.manifestHash)||!ref(plan.consentRef)||!ref(plan.authorityRef)||
    !ref(plan.protocolRef)||!ref(plan.successorRoleId)||!list(plan.excludedRoleIds)||!list(plan.excludedProviderIds)||
    !Array.isArray(plan.objectives)||plan.objectives.length!==projection.services.length)return refuse('invalid_plan');
  const nodes=new Map(map.nodes.map(n=>[n.id,n.kind]));
  const disabled=new Set(scenario.unavailable);
  if(nodes.get(plan.successorRoleId)!=='role'||disabled.has(plan.successorRoleId)||
    plan.excludedRoleIds.some(id=>nodes.get(id)!=='role'||!disabled.has(id))||
    plan.excludedProviderIds.some(id=>!['technology','supplier','communications','records','finance'].includes(nodes.get(id)??'')||!disabled.has(id)))
    return refuse('invalid_plan');
  const objectives=new Map<string,number>(),services=new Set(projection.services.map(s=>s.id));
  for(const o of plan.objectives as readonly ExerciseObjective[]){
    if(!exact(o,['serviceId','maxInterruptionMinutes'])||!services.has(o.serviceId)||objectives.has(o.serviceId)||
      !Number.isSafeInteger(o.maxInterruptionMinutes)||o.maxInterruptionMinutes<0)return refuse('invalid_plan');
    objectives.set(o.serviceId,o.maxInterruptionMinutes);
  }
  const archive=inspectInstitutionalArchive(manifest,payloads,{institutionId:map.institutionId,workbookId:map.workbookId,
    manifestHash:plan.manifestHash,requiredKinds:REQUIRED_KINDS});
  if(archive.status!=='bytes_match')return refuse('invalid_archive');
  if(!Array.isArray(observations)||observations.length>services.size)return refuse('invalid_observation');
  const planHash=hashSuccessionPlan(plan);
  const byService=new Map<string,Readonly<SuccessionObservation>>();
  const evidence=new Set<string>();
  for(const o of observations as readonly SuccessionObservation[]){
    if(!exact(o,['planHash','serviceId','mode','reconstruction','operation','excludedDependencies','authority',
      'interruptionMinutes','reconstructionEvidenceRef','operationEvidenceRef','independenceEvidenceRef','authorityEvidenceRef'])||
      o.planHash!==planHash||!services.has(o.serviceId)||byService.has(o.serviceId)||
      !['synthetic','tabletop','controlled_exercise'].includes(o.mode)||
      !validEvidence(o.reconstruction,['reported_completed','reported_incomplete'],['not_exercised','refused','unknown'],o.reconstructionEvidenceRef)||
      !validEvidence(o.operation,['reported_completed','reported_incomplete'],['not_exercised','refused','unknown'],o.operationEvidenceRef)||
      !validEvidence(o.excludedDependencies,['reported_absent','reported_used'],['unknown','refused'],o.independenceEvidenceRef)||
      !validEvidence(o.authority,['reported_established','reported_unestablished'],['unknown','refused'],o.authorityEvidenceRef)||
      (o.operation==='reported_completed'?!(Number.isSafeInteger(o.interruptionMinutes)&&o.interruptionMinutes!>=0):
        o.interruptionMinutes!==null))return refuse('invalid_observation');
    for(const e of [o.reconstructionEvidenceRef,o.operationEvidenceRef,o.independenceEvidenceRef,o.authorityEvidenceRef]){
      if(e!==null){if(evidence.has(e))return refuse('invalid_observation');evidence.add(e);}
    }
    byService.set(o.serviceId,Object.freeze({...o}));
  }
  const successorAvailability=projection.resources.find(n=>n.id===plan.successorRoleId)!.availability;
  const readings=projection.services.map((s):SuccessionServiceReading=>{
    const o=byService.get(s.id)??null,max=objectives.get(s.id)!;
    let reading:Reading='incomplete';
    if(o?.mode==='controlled_exercise'){
      if(o.excludedDependencies==='reported_used')reading='reported_dependency_used';
      else if(o.reconstruction==='reported_incomplete'||o.operation==='reported_incomplete'||o.authority==='reported_unestablished')
        reading='reported_incomplete';
      else if(o.reconstruction==='reported_completed'&&o.operation==='reported_completed'&&
        o.excludedDependencies==='reported_absent'&&o.authority==='reported_established'){
        if(s.availability!=='available'||successorAvailability!=='available')reading='reported_model_conflict';
        else reading=o.interruptionMinutes!<=max?'reported_within_objective':'reported_outside_objective';
      }
    }
    return Object.freeze({serviceId:s.id,projected:s.availability,successorAvailability,
      maxInterruptionMinutes:max,observation:o,reading});
  });
  return Object.freeze({status:'reported',planHash,archiveIntegrity:'bytes_match',services:Object.freeze(readings),
    restorationVerified:false,independentlyVerified:false,transitionAuthorized:false});
}
