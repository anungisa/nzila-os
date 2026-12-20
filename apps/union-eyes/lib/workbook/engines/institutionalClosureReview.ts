/**
 * C01.4 — closure document consistency, not an institutional closure decision.
 * All references and independently expected inventory commitments must be resolved
 * by an authorized institutional store before use. No content authenticity,
 * stabilization effectiveness, export or authority is established here.
 */
import { createHash } from 'node:crypto';
import { inspectInstitutionalDelivery, type DeliveryScope, type DeliveryRecord,
  type ArtifactKind, type DeliveryArtifactReading } from './institutionalDeliveryRegister';

export const CLOSURE_REVIEW_VERSION='1.0.0';
export interface ClosurePriority {readonly id:string;readonly actionRef:string}
export interface DeferredItem {readonly id:string;readonly reasonRef:string;readonly ownerRoleRef:string;readonly reviewDate:string}
export type Disposition='reported_stabilized'|'deferred'|'not_assessed'|'declined';
export interface ClosureItem {readonly id:string;readonly disposition:Disposition;readonly evidenceRef:string|null}
export interface HandoverPin {readonly kind:ArtifactKind;readonly artifactId:string;readonly revision:number;
  readonly contentHash:string;readonly headHash:string}
export interface ClosureMinute {
  readonly mode:'phase3_close'|'early_exit';
  readonly declaredDate:string;
  readonly inventoryHash:string;
  readonly items:readonly ClosureItem[];
  readonly handover:readonly HandoverPin[];
}
export interface ClosureItemReading extends ClosureItem {
  readonly reviewStatus:'scheduled'|'due_or_overdue'|null;
  readonly deferral:Readonly<DeferredItem>|null;
}
type Reading='recorded_closure_with_deferrals'|'recorded_closure_without_deferrals'|
  'recorded_early_exit'|'closure_not_adopted'|'closure_reference_gaps';
export type ClosureInspection=
  | {readonly status:'invalid';readonly reason:'invalid_delivery'|'invalid_minute'|'inventory_mismatch'|
      'plan_mismatch'|'deferral_mismatch'|'handover_mismatch'|'minute_mismatch';
      readonly closureAuthorized:false;readonly publicationAuthorized:false;readonly stabilizationVerified:false;readonly embeddingRequired:false}
  | {readonly status:'reported';readonly reading:Reading;readonly items:readonly ClosureItemReading[];
      readonly closureAuthorized:false;readonly publicationAuthorized:false;readonly stabilizationVerified:false;readonly embeddingRequired:false};
const ref=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const MAX_ITEMS=500;
function exact(v:unknown,keys:readonly string[]):boolean{
  return v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
}
function date(v:unknown):v is string{
  if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;
  const n=Date.parse(v+'T00:00:00.000Z');
  return Number.isFinite(n)&&new Date(n).toISOString().slice(0,10)===v;
}
function digest(scope:DeliveryScope,kind:string,value:unknown):string{
  return createHash('sha256').update(JSON.stringify([CLOSURE_REVIEW_VERSION,kind,scope.institutionId,
    scope.assessmentId,scope.workbookId,scope.engagementRef,value])).digest('hex');
}
/** These encodings pin structured document contents, not arbitrary rendered PDF bytes. */
export function hashClosureInventory(scope:DeliveryScope,ids:readonly string[]):string{
  return digest(scope,'inventory',[...ids].sort());
}
export function hashContinuityPlanContent(scope:DeliveryScope,p:readonly ClosurePriority[]):string{
  return digest(scope,'governance-plan',p.map(i=>[i.id,i.actionRef]));
}
export function hashDeferralContent(scope:DeliveryScope,d:readonly DeferredItem[]):string{
  return digest(scope,'deferral-list',d.map(i=>[i.id,i.reasonRef,i.ownerRoleRef,i.reviewDate]));
}
export function hashClosureMinuteContent(scope:DeliveryScope,m:ClosureMinute):string{
  return digest(scope,'closure-minute',[m.mode,m.declaredDate,m.inventoryHash,m.items.map(i=>[i.id,i.disposition,i.evidenceRef]),
    m.handover.map(p=>[p.kind,p.artifactId,p.revision,p.contentHash,p.headHash])]);
}
const limits={closureAuthorized:false,publicationAuthorized:false,stabilizationVerified:false,embeddingRequired:false} as const;
function refuse(reason:Extract<ClosureInspection,{status:'invalid'}>['reason']):ClosureInspection{
  return Object.freeze({status:'invalid',reason,...limits});
}
function adopted(a:DeliveryArtifactReading):boolean{
  return a.reading==='recorded_adoption'||a.reading==='recorded_adoption_with_reference_gaps';
}
export function inspectInstitutionalClosure(scope:DeliveryScope,records:readonly DeliveryRecord[],
  priorities:readonly ClosurePriority[]|null,deferrals:readonly DeferredItem[]|null,
  minute:ClosureMinute,expectedInventoryHash:string,asOf:string):ClosureInspection{
  const delivery=inspectInstitutionalDelivery(scope,records,asOf);
  if(delivery.status!=='reported')return refuse('invalid_delivery');
  if(!exact(minute,['mode','declaredDate','inventoryHash','items','handover'])||
    !['phase3_close','early_exit'].includes(minute.mode)||!date(minute.declaredDate)||minute.declaredDate>asOf.slice(0,10)||
    !hash(expectedInventoryHash)||minute.inventoryHash!==expectedInventoryHash||
    !Array.isArray(minute.items)||minute.items.length>MAX_ITEMS||
    !Array.isArray(minute.handover)||minute.handover.length>11)return refuse('invalid_minute');
  const items=new Map<string,ClosureItem>();
  for(const i of minute.items as readonly ClosureItem[]){
    if(!exact(i,['id','disposition','evidenceRef'])||!ref(i.id)||items.has(i.id)||
      !['reported_stabilized','deferred','not_assessed','declined'].includes(i.disposition)||
      (i.disposition==='reported_stabilized'?!ref(i.evidenceRef):i.evidenceRef!==null)||
      (minute.mode==='phase3_close'&&i.disposition==='not_assessed'))return refuse('invalid_minute');
    items.set(i.id,i);
  }
  if(hashClosureInventory(scope,[...items.keys()])!==expectedInventoryHash)return refuse('inventory_mismatch');
  if(minute.mode==='phase3_close'&&!items.size)return refuse('inventory_mismatch');
  const byKind=new Map(delivery.artifacts.map(a=>[a.kind,a]));
  const plan=byKind.get('governance_continuity_plan')!,deferred=byKind.get('deferred_items_list')!,
    closure=byKind.get('closure_minute')!;
  if(priorities===null){
    if(minute.mode==='phase3_close'||adopted(plan)||[...items.values()].some(i=>i.disposition==='reported_stabilized'))
      return refuse('plan_mismatch');
  }else{
    if(!Array.isArray(priorities)||priorities.length!==items.size||!adopted(plan))return refuse('plan_mismatch');
    const seen=new Set<string>();
    for(const p of priorities as readonly ClosurePriority[]){
      if(!exact(p,['id','actionRef'])||!items.has(p.id)||seen.has(p.id)||!ref(p.actionRef))return refuse('plan_mismatch');
      seen.add(p.id);
    }
    if(plan.contentHash!==hashContinuityPlanContent(scope,priorities))return refuse('plan_mismatch');
  }
  const deferredIds=new Set([...items.values()].filter(i=>i.disposition==='deferred').map(i=>i.id));
  const byDeferred=new Map<string,Readonly<DeferredItem>>();
  if(deferrals===null){
    if(deferredIds.size||adopted(deferred))return refuse('deferral_mismatch');
  }else{
    if(!Array.isArray(deferrals)||deferrals.length!==deferredIds.size||!adopted(deferred))return refuse('deferral_mismatch');
    for(const d of deferrals as readonly DeferredItem[]){
      if(!exact(d,['id','reasonRef','ownerRoleRef','reviewDate'])||!deferredIds.has(d.id)||byDeferred.has(d.id)||
        !ref(d.reasonRef)||!ref(d.ownerRoleRef)||!date(d.reviewDate)||d.reviewDate<minute.declaredDate)return refuse('deferral_mismatch');
      byDeferred.set(d.id,Object.freeze({...d}));
    }
    if(deferred.contentHash!==hashDeferralContent(scope,deferrals))return refuse('deferral_mismatch');
  }
  // Exact handover inventory of currently recorded adopted slots. A structural
  // adoption with source gaps is retained but cannot receive a clean reading.
  const retain=delivery.artifacts.filter(a=>a.kind!=='closure_minute'&&adopted(a));
  if(minute.handover.length!==retain.length)return refuse('handover_mismatch');
  const pinned=new Set<ArtifactKind>();
  for(const p of minute.handover as readonly HandoverPin[]){
    if(!exact(p,['kind','artifactId','revision','contentHash','headHash'])||p.kind==='closure_minute'||pinned.has(p.kind))
      return refuse('handover_mismatch');
    const a=byKind.get(p.kind);
    if(!a||!adopted(a)||!hash(p.headHash)||p.artifactId!==a.artifactId||p.revision!==a.revision||
      p.contentHash!==a.contentHash||p.headHash!==a.headHash)return refuse('handover_mismatch');
    pinned.add(p.kind);
  }
  if(closure.contentHash!==hashClosureMinuteContent(scope,minute))return refuse('minute_mismatch');
  const c=records.find(r=>r.artifact.kind==='closure_minute')!;
  if(adopted(closure)){
    const stamp=c.events.at(-1)!.recordedAt;
    if(stamp.slice(0,10)<minute.declaredDate)return refuse('minute_mismatch');
    for(const p of minute.handover as readonly HandoverPin[]){
      const r=records.find(r=>r.artifact.kind===p.kind)!;
      if(r.events.at(-1)!.recordedAt>stamp)return refuse('handover_mismatch');
    }
  }
  const reading:Reading=!adopted(closure)?'closure_not_adopted':
    closure.referenceGaps.length||retain.some(a=>a.referenceGaps.length)?'closure_reference_gaps':
    minute.mode==='early_exit'?'recorded_early_exit':deferredIds.size?'recorded_closure_with_deferrals':'recorded_closure_without_deferrals';
  const resultItems=Object.freeze([...items.values()].map((i):ClosureItemReading=>{
    const deferral=byDeferred.get(i.id)??null;
    return Object.freeze({...i,deferral,reviewStatus:deferral?(deferral.reviewDate<=asOf.slice(0,10)?'due_or_overdue':'scheduled'):null});
  }));
  return Object.freeze({status:'reported',reading,items:resultItems,...limits});
}
