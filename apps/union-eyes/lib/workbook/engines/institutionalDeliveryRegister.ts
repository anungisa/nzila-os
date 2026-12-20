/**
 * C01.4 — canonical delivery register and structural adoption history.
 * No finding, closure, publication, legal authority, role assignment or
 * access grant is established by an artifact hash or a supplied history.
 * The fixed inventory is a visibility aid, not mandatory phase progression.
 */
import { createHash } from 'node:crypto';
import { inspectDecisionLineage, inspectReconstructionCoverage,
  type DecisionSubject, type DecisionEvent, type DecisionCheckpoint,
  type DecisionSourceStatus, type ReconstructionGap, type DecisionState
} from '../../icra/traceability/decisionLineage';

export const DELIVERY_REGISTER_VERSION='1.0.0';
type Phase='recognition'|'mapping'|'stabilization'|'infrastructure';
type Role='facilitator'|'sponsor'|'institution'|'governance_liaison'|'governance_body';
const CATALOG=[
  ['institutional_reading_note','recognition','facilitator','sponsor'],
  ['recognition_statement','recognition','facilitator','sponsor'],
  ['continuity_map','mapping','facilitator','institution'],
  ['stewardship_density_register','mapping','facilitator','institution'],
  ['governance_interpretation_register','mapping','facilitator','governance_liaison'],
  ['stabilization_pathway_document','stabilization','facilitator','institution'],
  ['redistribution_register','stabilization','facilitator','institution'],
  ['deferred_items_list','stabilization','facilitator','institution'],
  ['governance_continuity_plan','stabilization','facilitator','governance_body'],
  ['closure_minute','stabilization','facilitator','sponsor'],
  ['successor_briefing_package','infrastructure','institution','institution'],
  ['institutional_archive_index','infrastructure','institution','institution'],
] as const satisfies readonly (readonly [string,Phase,Role,Role])[];
export type ArtifactKind=typeof CATALOG[number][0];
export interface DeliveryScope{
  readonly institutionId:string;
  readonly assessmentId:string;
  readonly workbookId:string;
  readonly engagementRef:string;
}
export interface DeliveryArtifact{
  readonly kind:ArtifactKind;
  readonly artifactId:string;
  readonly revision:number;
  readonly contentHash:string;
  readonly evidenceBundleHash:string;
}
export interface DeliveryRecord{
  readonly artifact:DeliveryArtifact;
  readonly events:readonly DecisionEvent[];
  readonly checkpoint:DecisionCheckpoint;
  readonly inventory:readonly DecisionSourceStatus[];
}
export type ArtifactReading='not_supplied'|'draft'|'recorded_adoption'|'recorded_adoption_with_reference_gaps'|
  'recorded_decline'|'recorded_deferral'|'recorded_dispute'|'recorded_withdrawal'|'recorded_supersession';
export interface DeliveryArtifactReading{
  readonly kind:ArtifactKind;
  readonly phase:Phase;
  readonly draftRole:Role;
  readonly adoptionRole:Role;
  readonly artifactId:string|null;
  readonly revision:number|null;
  readonly contentHash:string|null;
  readonly subjectHash:string|null;
  readonly headHash:string|null;
  readonly reading:ArtifactReading;
  readonly referenceGaps:readonly ReconstructionGap[];
}
export type DeliveryInspection=
  | {readonly status:'invalid';readonly reason:'invalid_scope'|'invalid_record'|'invalid_lineage'|'invalid_inventory';
    readonly authorityVerified:false;readonly publicationAuthorized:false;readonly closureAuthorized:false}
  | {readonly status:'reported';readonly artifacts:readonly DeliveryArtifactReading[];
    readonly closure:{readonly minute:ArtifactReading;readonly governancePlan:ArtifactReading;readonly deferralList:ArtifactReading;
      readonly declaredClosed:false;readonly embeddingRequired:false};
    readonly authorityVerified:false;readonly publicationAuthorized:false;readonly closureAuthorized:false};
const ref=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function exact(v:unknown,keys:readonly string[]):boolean{
  return v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
}
function instant(v:unknown):boolean{
  if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v))return false;
  const n=Date.parse(v);return Number.isFinite(n)&&new Date(n).toISOString()===v;
}
export function hashDeliveryArtifact(scope:DeliveryScope,artifact:DeliveryArtifact):string{
  return createHash('sha256').update(JSON.stringify([DELIVERY_REGISTER_VERSION,'delivery-artifact',
    scope.institutionId,scope.assessmentId,scope.workbookId,scope.engagementRef,
    artifact.kind,artifact.artifactId,artifact.revision,artifact.contentHash,artifact.evidenceBundleHash])).digest('hex');
}
const readings:Readonly<Record<DecisionState,ArtifactReading>>={
  draft:'draft',adopted:'recorded_adoption',declined:'recorded_decline',deferred:'recorded_deferral',
  disputed:'recorded_dispute',withdrawn:'recorded_withdrawal',superseded:'recorded_supersession',
};
function refuse(reason:Extract<DeliveryInspection,{status:'invalid'}>['reason']):DeliveryInspection{
  return Object.freeze({status:'invalid',reason,authorityVerified:false,publicationAuthorized:false,closureAuthorized:false});
}
/** One declared current artifact version per canonical slot. Historical version
 * discovery, trusted checkpoint loading, competent actor checks and content
 * interpretation are separate runtime responsibilities. */
export function inspectInstitutionalDelivery(scope:DeliveryScope,records:readonly DeliveryRecord[],asOf:string):DeliveryInspection{
  if(!exact(scope,['institutionId','assessmentId','workbookId','engagementRef'])||
    ![scope.institutionId,scope.assessmentId,scope.workbookId,scope.engagementRef].every(ref)||!instant(asOf))return refuse('invalid_scope');
  if(!Array.isArray(records)||records.length>CATALOG.length)return refuse('invalid_record');
  const seenIds=new Set<string>();
  const byKind=new Map<ArtifactKind,{record:DeliveryRecord;reading:ArtifactReading;gaps:readonly ReconstructionGap[]}>();
  for(const record of records as readonly DeliveryRecord[]){
    if(!exact(record,['artifact','events','checkpoint','inventory'])||
      !exact(record.artifact,['kind','artifactId','revision','contentHash','evidenceBundleHash']))return refuse('invalid_record');
    const a=record.artifact;
    if(!CATALOG.some(row=>row[0]===a.kind)||byKind.has(a.kind)||!ref(a.artifactId)||seenIds.has(a.artifactId)||
      !Number.isSafeInteger(a.revision)||a.revision<1||!hash(a.contentHash)||!hash(a.evidenceBundleHash)||
      !Array.isArray(record.events)||record.events.length>1000||!Array.isArray(record.inventory)||record.inventory.length>5001)
      return refuse('invalid_record');
    const subject:DecisionSubject={institutionId:scope.institutionId,assessmentId:scope.assessmentId,
      candidateHash:hashDeliveryArtifact(scope,a),evidenceBundleHash:a.evidenceBundleHash};
    const lineage=inspectDecisionLineage(subject,record.events,record.checkpoint,asOf);
    if(lineage.status==='invalid')return refuse('invalid_lineage');
    const coverage=inspectReconstructionCoverage(subject,record.events,record.checkpoint,asOf,record.inventory);
    if(coverage.status==='invalid')return refuse('invalid_inventory');
    const reading:ArtifactReading=lineage.state==='adopted'&&coverage.status==='reference_gaps'
      ?'recorded_adoption_with_reference_gaps':readings[lineage.state];
    byKind.set(a.kind,{record,reading,gaps:coverage.gaps});seenIds.add(a.artifactId);
  }
  const artifacts=Object.freeze(CATALOG.map(([kind,phase,draftRole,adoptionRole]):DeliveryArtifactReading=>{
    const entry=byKind.get(kind);
    const a=entry?.record.artifact;
    const subject:DecisionSubject|undefined=a?{institutionId:scope.institutionId,assessmentId:scope.assessmentId,
      candidateHash:hashDeliveryArtifact(scope,a),evidenceBundleHash:a.evidenceBundleHash}:undefined;
    // Subject hash is redundant with validated first-event binding; omit for
    // drafts with no event rather than suggest an independently stored anchor.
    return Object.freeze({kind,phase,draftRole,adoptionRole,artifactId:a?.artifactId??null,revision:a?.revision??null,
      contentHash:a?.contentHash??null,subjectHash:subject?entry?.record.events[0]?.subjectHash??null:null,
      headHash:entry?.record.checkpoint.headHash??null,reading:entry?.reading??'not_supplied',
      referenceGaps:entry?.gaps??Object.freeze([])});
  }));
  const slot=(kind:ArtifactKind):ArtifactReading=>artifacts.find(a=>a.kind===kind)!.reading;
  return Object.freeze({status:'reported',artifacts,
    closure:Object.freeze({minute:slot('closure_minute'),governancePlan:slot('governance_continuity_plan'),
      deferralList:slot('deferred_items_list'),declaredClosed:false,embeddingRequired:false}),
    authorityVerified:false,publicationAuthorized:false,closureAuthorized:false});
}
