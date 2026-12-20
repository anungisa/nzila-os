import React from 'react';
import type { DeliveryView, DeliveryAudience } from '../../lib/workbook/institutionalDeliveryView';
import type { ArtifactKind, ArtifactReading, DeliveryArtifactReading } from '../../lib/workbook/engines/institutionalDeliveryRegister';

type Locale='en-CA'|'fr-CA';
type Pair=readonly [string,string];
const roles:Record<DeliveryAudience,Pair>={
  facilitator:['Facilitator','Facilitateur ou facilitatrice'],
  sponsor:['Executive sponsor','Cadre dirigeant responsable'],
  steward:['Continuity steward','Responsable de la continuité'],
  governance_liaison:['Governance liaison','Liaison avec la gouvernance'],
  governance_body:['Governance body','Instance de gouvernance'],
  witness:['Institutional witness','Témoin institutionnel'],
  successor:['Successor','Personne assurant la relève'],
  independent_reviewer:['Independent reviewer','Responsable de la révision indépendante'],
};
const guidance:Record<DeliveryAudience,Pair>={
  facilitator:['Prepare drafts and preserve institutional choices.','Préparer les projets et préserver les choix institutionnels.'],
  sponsor:['Consider recognition, deferrals and closure.','Examiner la reconnaissance, les reports et la clôture.'],
  steward:['Document operational memory and continuity arrangements.','Documenter la mémoire opérationnelle et les dispositions de continuité.'],
  governance_liaison:['Bring institutional interpretations to the competent governance body.','Soumettre les interprétations institutionnelles à l’instance de gouvernance compétente.'],
  governance_body:['Consider the continuity plan through the institution’s own procedures.','Examiner le plan de continuité selon les procédures de l’institution.'],
  witness:['Observe only within the agreed scope.','Observer uniquement dans le périmètre convenu.'],
  successor:['Review the handover material for independent operation.','Examiner les documents de passation en vue d’un fonctionnement autonome.'],
  independent_reviewer:['Examine recorded decisions and evidence limitations.','Examiner les décisions consignées et les limites des éléments probants.'],
};
const phases:Record<DeliveryArtifactReading['phase'],Pair>={
  recognition:['Recognition','Reconnaissance'],mapping:['Mapping','Cartographie'],
  stabilization:['Stabilization','Stabilisation'],infrastructure:['Infrastructure','Infrastructure'],
};
const artifacts:Record<ArtifactKind,Pair>={
  institutional_reading_note:['Institutional reading note','Note de lecture institutionnelle'],
  recognition_statement:['Recognition statement','Énoncé de reconnaissance'],
  continuity_map:['Continuity map','Carte de continuité'],
  stewardship_density_register:['Stewardship density register','Registre de concentration des responsabilités'],
  governance_interpretation_register:['Governance interpretation register','Registre d’interprétation de la gouvernance'],
  stabilization_pathway_document:['Stabilization pathway','Parcours de stabilisation'],
  redistribution_register:['Redistribution register','Registre de redistribution'],
  deferred_items_list:['Deferred items list','Liste des éléments reportés'],
  governance_continuity_plan:['Governance continuity plan','Plan de continuité de la gouvernance'],
  closure_minute:['Closure minute','Procès-verbal de clôture'],
  successor_briefing_package:['Successor briefing package','Dossier de passation'],
  institutional_archive_index:['Institutional archive index','Index des archives institutionnelles'],
};
const states:Record<ArtifactReading,Pair>={
  not_supplied:['Not supplied','Non fourni'],draft:['Draft — not adopted','Projet — non adopté'],
  recorded_adoption:['Recorded adoption','Adoption consignée'],
  recorded_adoption_with_reference_gaps:['Recorded adoption — references incomplete','Adoption consignée — références incomplètes'],
  recorded_decline:['Recorded decline','Refus consigné'],recorded_deferral:['Recorded deferral','Report consigné'],
  recorded_dispute:['Recorded dispute','Contestation consignée'],recorded_withdrawal:['Recorded withdrawal','Retrait consigné'],
  recorded_supersession:['Recorded supersession','Remplacement consigné'],
};
/** Read-only candidate. No route, commands, fetches, role switches, or grant inference. */
export function InstitutionalDeliveryPanel({locale,view}:{readonly locale:Locale;readonly view:DeliveryView}){
  const fr=locale==='fr-CA',l=fr?1:0;
  const notice=fr?'Cette vue ne confère aucun droit d’accès ni pouvoir décisionnel.':
    'This view does not establish access or decision authority.';
  if(view.status==='unavailable')return <section lang={locale} className="rounded-lg border border-stone-300 bg-white p-6 text-stone-900">
    <h2 className="text-lg font-medium">{fr?'Documents institutionnels':'Institutional material'}</h2>
    <p className="mt-3">{fr?'Cette vue n’est pas disponible.':'This view is unavailable.'}</p></section>;
  return <section lang={locale} className="space-y-6 rounded-lg border border-stone-300 bg-white p-6 text-stone-900">
    <header className="space-y-2"><h2 className="text-xl font-medium">{roles[view.audience][l]}</h2>
      <p className="text-sm text-stone-700">{guidance[view.audience][l]}</p>
      <p className="text-sm text-stone-700">{notice}</p>
      <p className="text-sm text-stone-700">{fr?'Les décisions consignées ne constituent pas une vérification indépendante.':
        'Recorded decisions are not independently verified.'}</p></header>
    {view.artifacts.length===0?<p>{fr?'Aucun document dans cette vue.':'No material in this view.'}</p>:
      (Object.keys(phases) as DeliveryArtifactReading['phase'][]).map(phase=>{
        const rows=view.artifacts.filter(a=>a.phase===phase);
        if(!rows.length)return null;
        return <div key={phase} className="space-y-2"><h3 className="text-base font-medium">{phases[phase][l]}</h3>
          <ul className="divide-y divide-stone-200 rounded-md border border-stone-200">
            {rows.map(a=><li key={a.kind} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-3">
              <span className="text-sm font-medium">{artifacts[a.kind][l]}</span>
              <span className="text-sm text-stone-700">{states[a.reading][l]}</span>
            </li>)}
          </ul></div>;
      })}
  </section>;
}
