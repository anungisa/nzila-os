/**
 * C01.3 — sequential recovery of scenario-disabled resources. A declared method
 * and duration are hypotheses; never an execution instruction or verified recovery.
 * Restoring a resource removes only its scenario failure, not its baseline or
 * intrinsic dependency requirements. Reuse the validated AND/OR projection.
 */
import { createHash } from 'node:crypto';
import { projectOperationalResources, type OperationalDependencyMap, type DisruptionScenario,
  type Availability } from './operationalDependencyExercise';
import type { ExerciseObjective } from './operationalExerciseObservation';

export const RECOVERY_SEQUENCE_VERSION='1.0.0';
export interface RecoveryStep {
  readonly id:string;
  readonly resourceId:string;
  readonly requires:readonly string[];
  readonly durationMinutes:number;
  readonly dependsOn:readonly string[];
  readonly methodRef:string;
}
export interface RecoveryPlan {
  readonly mapHash:string;
  readonly scenarioHash:string;
  readonly authorityRef:string;
  readonly consentRef:string;
  readonly objectives:readonly ExerciseObjective[];
  readonly steps:readonly RecoveryStep[];
}
export interface RecoveryStepReading {
  readonly id:string;
  readonly resourceId:string;
  readonly status:'projected_restored'|'blocked'|'unestablished';
  readonly elapsedMinutes:number;
  readonly unavailablePrerequisites:readonly string[];
  readonly unknownPrerequisites:readonly string[];
  readonly incompleteSteps:readonly string[];
}
export interface RecoveryServiceReading {
  readonly serviceId:string;
  readonly initialAvailability:Availability;
  readonly finalAvailability:Availability;
  readonly projectedRecoveryMinutes:number|null;
  readonly maxInterruptionMinutes:number;
  readonly reading:'projected_within_objective'|'projected_outside_objective'|'unestablished';
}
export type RecoveryInspection =
  | {readonly status:'invalid';readonly reason:'invalid_projection'|'invalid_plan';readonly independentlyVerified:false;readonly executionAuthorized:false}
  | {readonly status:'hypothetical';readonly planHash:string;readonly elapsedMinutes:number;
      readonly steps:readonly RecoveryStepReading[];readonly services:readonly RecoveryServiceReading[];
      readonly independentlyVerified:false;readonly executionAuthorized:false};

const ref=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);
function exact(v:unknown,keys:readonly string[]):boolean{
  return v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
}
function list(v:unknown,max:number):v is readonly string[]{
  return Array.isArray(v)&&v.length<=max&&[...v].every(ref)&&new Set(v).size===v.length;
}
export function hashRecoveryPlan(p:RecoveryPlan):string {
  return createHash('sha256').update(JSON.stringify([RECOVERY_SEQUENCE_VERSION,'recovery',p.mapHash,p.scenarioHash,
    p.authorityRef,p.consentRef,p.objectives.map(o=>[o.serviceId,o.maxInterruptionMinutes]),
    p.steps.map(s=>[s.id,s.resourceId,[...s.requires].sort(),s.durationMinutes,[...s.dependsOn].sort(),s.methodRef])
  ])).digest('hex');
}
function refuse(reason:'invalid_projection'|'invalid_plan'):RecoveryInspection{
  return Object.freeze({status:'invalid',reason,independentlyVerified:false,executionAuthorized:false});
}
export function inspectOperationalRecovery(map:OperationalDependencyMap,scenario:DisruptionScenario,plan:RecoveryPlan):RecoveryInspection {
  const initial=projectOperationalResources(map,scenario);
  if(initial.status!=='hypothetical')return refuse('invalid_projection');
  if(!exact(plan,['mapHash','scenarioHash','authorityRef','consentRef','objectives','steps'])||
    plan.mapHash!==initial.mapHash||plan.scenarioHash!==initial.scenarioHash||
    !ref(plan.authorityRef)||!ref(plan.consentRef)||!Array.isArray(plan.objectives)||
    plan.objectives.length!==initial.services.length||!Array.isArray(plan.steps)||plan.steps.length>100)return refuse('invalid_plan');
  const serviceIds=new Set(initial.services.map(s=>s.id));
  const objectives=new Map<string,number>();
  for(const o of plan.objectives as readonly ExerciseObjective[]){
    if(!exact(o,['serviceId','maxInterruptionMinutes'])||!serviceIds.has(o.serviceId)||objectives.has(o.serviceId)||
      !Number.isSafeInteger(o.maxInterruptionMinutes)||o.maxInterruptionMinutes<0)return refuse('invalid_plan');
    objectives.set(o.serviceId,o.maxInterruptionMinutes);
  }
  const resources=new Set(initial.resources.map(n=>n.id));
  const failed=new Set(scenario.unavailable);
  const targets=new Set<string>(),declared=new Set<string>();
  let durationTotal=0;
  for(const s of plan.steps as readonly RecoveryStep[]){
    if(!exact(s,['id','resourceId','requires','durationMinutes','dependsOn','methodRef'])||
      !ref(s.id)||declared.has(s.id)||!failed.has(s.resourceId)||targets.has(s.resourceId)||
      !ref(s.methodRef)||!list(s.requires,100)||s.requires.length===0||
      s.requires.some(id=>!resources.has(id)||id===s.resourceId)||
      !list(s.dependsOn,100)||s.dependsOn.some(id=>!declared.has(id))||
      !Number.isSafeInteger(s.durationMinutes)||s.durationMinutes<1||s.durationMinutes>525600)return refuse('invalid_plan');
    durationTotal+=s.durationMinutes;
    if(durationTotal>525600)return refuse('invalid_plan');
    targets.add(s.resourceId);declared.add(s.id);
  }
  let current=initial,elapsed=0;
  const complete=new Set<string>();
  const firstAvailable=new Map(initial.services.filter(s=>s.availability==='available').map(s=>[s.id,0]));
  const steps:RecoveryStepReading[]=[];
  for(const s of plan.steps as readonly RecoveryStep[]){
    const availability=new Map(current.resources.map(n=>[n.id,n.availability]));
    const unavailable=s.requires.filter(id=>availability.get(id)==='unavailable');
    const unknown=s.requires.filter(id=>availability.get(id)==='unknown');
    const incomplete=s.dependsOn.filter(id=>!complete.has(id));
    let status:RecoveryStepReading['status']='blocked';
    if(!unavailable.length&&!incomplete.length){
      if(unknown.length)status='unestablished';
      else {
        const remaining=[...failed].filter(id=>id!==s.resourceId);
        const trial=projectOperationalResources(map,{mapHash:initial.mapHash,unavailable:remaining});
        if(trial.status!=='hypothetical')return refuse('invalid_projection');
        const target=trial.resources.find(n=>n.id===s.resourceId)!.availability;
        if(target==='unknown')status='unestablished';
        else if(target==='available'){
          status='projected_restored';elapsed+=s.durationMinutes;
          failed.delete(s.resourceId);complete.add(s.id);current=trial;
          for(const service of current.services)if(service.availability==='available'&&!firstAvailable.has(service.id))
            firstAvailable.set(service.id,elapsed);
        }
      }
    }
    steps.push(Object.freeze({id:s.id,resourceId:s.resourceId,status,elapsedMinutes:elapsed,
      unavailablePrerequisites:Object.freeze(unavailable),unknownPrerequisites:Object.freeze(unknown),
      incompleteSteps:Object.freeze(incomplete)}));
  }
  const final=new Map(current.services.map(s=>[s.id,s.availability]));
  const services=initial.services.map((s):RecoveryServiceReading=>{
    const minutes=firstAvailable.get(s.id)??null,max=objectives.get(s.id)!;
    return Object.freeze({serviceId:s.id,initialAvailability:s.availability,finalAvailability:final.get(s.id)!,
      projectedRecoveryMinutes:minutes,maxInterruptionMinutes:max,
      reading:minutes===null?'unestablished':minutes<=max?'projected_within_objective':'projected_outside_objective'});
  });
  return Object.freeze({status:'hypothetical',planHash:hashRecoveryPlan(plan),elapsedMinutes:elapsed,
    steps:Object.freeze(steps),services:Object.freeze(services),independentlyVerified:false,executionAuthorized:false});
}
