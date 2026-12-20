/**
 * Internal delivery orientation only. Never an authentication or authorization
 * boundary. The explicit scope must be derived from independently enforced
 * institutional access before any future route invokes this projection.
 * No raw identifiers or evidence references cross the presentation boundary.
 */
import { inspectInstitutionalDelivery, type DeliveryScope, type DeliveryRecord,
  type ArtifactKind, type ArtifactReading, type DeliveryArtifactReading } from './engines/institutionalDeliveryRegister';

export const DELIVERY_ROLES=Object.freeze(['facilitator','sponsor','steward','governance_liaison',
  'governance_body','witness','successor','independent_reviewer'] as const);
export type DeliveryAudience=typeof DELIVERY_ROLES[number];
export interface DeliveryViewGrant {
  readonly scope:DeliveryScope;
  readonly audience:DeliveryAudience;
  readonly allowedKinds:readonly ArtifactKind[];
}
export interface DeliveryViewArtifact {
  readonly kind:ArtifactKind;
  readonly phase:DeliveryArtifactReading['phase'];
  readonly reading:ArtifactReading;
  readonly hasReferenceGaps:boolean;
}
type Boundary={readonly accessAuthorized:false;readonly decisionAuthorized:false;readonly publicationAuthorized:false};
export type DeliveryView=
  | (Boundary & {readonly status:'unavailable'})
  | (Boundary & {readonly status:'reported';readonly audience:DeliveryAudience;readonly artifacts:readonly DeliveryViewArtifact[]});
const boundary={accessAuthorized:false,decisionAuthorized:false,publicationAuthorized:false} as const;
const all=['institutional_reading_note','recognition_statement','continuity_map','stewardship_density_register',
  'governance_interpretation_register','stabilization_pathway_document','redistribution_register','deferred_items_list',
  'governance_continuity_plan','closure_minute','successor_briefing_package','institutional_archive_index'] as const satisfies readonly ArtifactKind[];
const orientation:Readonly<Record<DeliveryAudience,readonly ArtifactKind[]>>={
  facilitator:all,sponsor:['institutional_reading_note','recognition_statement','governance_interpretation_register',
    'stabilization_pathway_document','deferred_items_list','governance_continuity_plan','closure_minute'],
  steward:['continuity_map','stewardship_density_register','stabilization_pathway_document','redistribution_register',
    'deferred_items_list','successor_briefing_package'],
  governance_liaison:['governance_interpretation_register','governance_continuity_plan','deferred_items_list','closure_minute'],
  governance_body:['recognition_statement','governance_interpretation_register','stabilization_pathway_document',
    'governance_continuity_plan','deferred_items_list','closure_minute'],
  witness:['recognition_statement','continuity_map','stabilization_pathway_document','closure_minute'],
  successor:['continuity_map','governance_continuity_plan','deferred_items_list','successor_briefing_package','institutional_archive_index'],
  independent_reviewer:all,
};
const ref=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);
function exact(v:unknown,keys:readonly string[]):boolean{
  return v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
}
const scopeKeys=['institutionId','assessmentId','workbookId','engagementRef'] as const;
function unavailable():DeliveryView{return Object.freeze({status:'unavailable',...boundary});}
export function buildInstitutionalDeliveryView(scope:DeliveryScope,records:readonly DeliveryRecord[],asOf:string,
  grant:DeliveryViewGrant):DeliveryView{
  if(!exact(scope,scopeKeys)||!scopeKeys.every(k=>ref(scope[k]))||
    !exact(grant,['scope','audience','allowedKinds'])||!exact(grant.scope,scopeKeys)||
    !scopeKeys.every(k=>grant.scope[k]===scope[k])||!DELIVERY_ROLES.includes(grant.audience)||
    !Array.isArray(grant.allowedKinds)||grant.allowedKinds.length>all.length||
    ![...grant.allowedKinds].every(k=>(all as readonly ArtifactKind[]).includes(k))||
    new Set(grant.allowedKinds).size!==grant.allowedKinds.length||!Array.isArray(records)||records.length>12)
    return unavailable();
  const allowed=new Set(grant.allowedKinds.filter((k:ArtifactKind)=>orientation[grant.audience].includes(k)));
  // Never inspect or reflect disallowed record contents. An authorized caller
  // must still fetch only authorized rows; this is not a substitute for RLS.
  const selected=(records as readonly DeliveryRecord[]).filter(r=>r&&r.artifact&&allowed.has(r.artifact.kind));
  const inspection=inspectInstitutionalDelivery(scope,selected,asOf);
  if(inspection.status!=='reported')return unavailable();
  const artifacts=Object.freeze(inspection.artifacts.filter(a=>allowed.has(a.kind)).map(a=>Object.freeze({
    kind:a.kind,phase:a.phase,reading:a.reading,hasReferenceGaps:a.referenceGaps.length>0,
  })));
  return Object.freeze({status:'reported',audience:grant.audience,artifacts,...boundary});
}
