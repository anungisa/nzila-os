import { WORKBOOK_FRAMEWORK_COPY } from './workbook-framework-copy';
/** Deterministic export prose; free-text holder and document fields bypass this catalog. */
export const WORKBOOK_COPY = {
  "Continuity is broadly distributed. Loss of any single carrier would not interrupt institutional memory.": "La continuité est largement répartie. La perte d’un détenteur ne romprait pas la mémoire institutionnelle.",
  "Continuity is reasonably balanced, with manageable concentration risk in a few load-bearing roles.": "La continuité est raisonnablement équilibrée, avec un risque de concentration maîtrisable dans quelques rôles porteurs.",
  "Continuity is concentrated in a small number of carriers. Departure of any one would expose the institution.": "La continuité est concentrée chez quelques détenteurs. Le départ de l’un d’eux exposerait l’institution.",
  "Continuity is fragile. Several institution-critical responsibilities are carried by individuals without identified successors.": "La continuité est fragile. Plusieurs responsabilités critiques pour l’institution reposent sur des personnes sans relève identifiée.",
  "Continuity is in a critical state. The institution would not absorb the loss of one or more current carriers without rupture.": "La continuité est critique. L’institution n’absorberait pas sans rupture la perte d’un ou de plusieurs détenteurs actuels.",
  "No memory holders have been recorded yet. The cartography will begin when carriers are added.": "Aucun détenteur de mémoire n’est encore enregistré. La cartographie commencera lorsque des détenteurs seront ajoutés.",
  "Stewardship density stands at {0} across {1} mapped carrier{2} — {3}.": "La densité d’intendance est de {0} pour {1} détenteur(s) cartographié(s) — {3}.",
  "{0} institution-critical responsibility{1} currently mapped. ": "{0} responsabilité(s) critique(s) pour l’institution sont cartographiées. ",
  "{0} of these carry no identified successor. ": "{0} de ces responsabilités n’ont aucune relève identifiée. ",
  "{0} load-bearing role{1} {2} also mapped": "{0} rôle(s) porteur(s) sont également cartographiés",
  "; {0} without successor.": "; {0} sans relève.",
  "No load-bearing or institution-critical concentrations have been recorded.": "Aucune concentration dans un rôle porteur ou critique pour l’institution n’est enregistrée.",
  "The continuity landscape is read across five axes — stewardship density, successor readiness, governance coherence, operational surface, and dependency concentration. Overall posture is {0}.": "Le paysage de continuité est lu selon cinq axes : densité d’intendance, préparation de la relève, cohérence de gouvernance, portée opérationnelle et concentration des dépendances. La posture globale est {0}.",
  "Of {0} mapped precedent{1}, {2} remain living in current practice, {3} are observed, {4} are fading, and {5} are lapsed. Aggregate interpretation drift across governance domains is {6}.": "Sur {0} précédent(s) cartographié(s), {2} restent vivants dans la pratique, {3} sont observés, {4} s’estompent et {5} sont caducs. La dérive d’interprétation agrégée des domaines de gouvernance est de {6}.",
  "Onboarding fragility and reconstruction burden read together: {0} role{1} critical onboarding fragility, and aggregate reconstruction burden across breakpoints stands at {2}.": "La fragilité de l’intégration et le fardeau de reconstruction sont lus ensemble : {0} rôle(s) présentent une fragilité critique de l’intégration, et le fardeau moyen de reconstruction aux points de rupture est de {2}.",
  "Across {0} modernization initiative{1}, {2} are continuity-safe and {3} are continuity-eroding. {4} compound modernization–governance gap{5} {6} recorded.": "Sur {0} initiative(s) de modernisation, {2} préservent la continuité et {3} l’érodent. {4} écart(s) composé(s) de modernisation et de gouvernance sont enregistrés.",
  "Modernization signals": "Signaux de modernisation",
  "{0} stabilization move{1} {2} sequenced; {3} redistribution target{4} cross carriers, processes, and lineage. {5}": "{0} mesure(s) de stabilisation sont ordonnées; {3} cible(s) de redistribution couvrent les détenteurs, processus et lignées. {5}",
  "First move: {0}": "Première mesure : {0}",
  "No stabilization moves required at this time.": "Aucune mesure de stabilisation n’est actuellement requise.",
  "Composite continuity posture is {0} (index {1}). Stewardship facet {2}, governance {3}, breakpoint {4}, modernization {5}, lineage {6}.": "La posture composite de continuité est {0} (indice {1}). Dimensions : intendance {2}, gouvernance {3}, points de rupture {4}, modernisation {5}, lignée {6}.",
  "{0} redistribution target{1} identified across carriers, processes, and lineage entries. Reciprocity terms {2}.": "{0} cible(s) de redistribution identifiées parmi les détenteurs, les processus et les lignées. Les conditions de réciprocité {2}.",
  "remain to be ratified before redistribution begins": "restent à ratifier avant le début de la redistribution",
  "Redistribution signals": "Signaux de redistribution",
  "{0} precedent{1} read across the institution's lineage surface; living-lineage share is {2}. Governance ratification {3}.": "{0} précédent(s) lus dans la lignée institutionnelle; la part de lignée vivante est de {2}. La ratification de gouvernance {3}.",
  "Landscape signals": "Signaux du paysage",
  "Lineage signals": "Signaux de lignée",
  "Breakpoint signals": "Signaux de rupture",
  "Roadmap signals": "Signaux de feuille de route",
  "Cross-module signals": "Signaux intermodules",
  "Recovery signals": "Signaux de rétablissement",
  "are ratified": "sont ratifiées",
  "remains pending": "reste en attente",
  "is committed": "est engagée"
};
export const WORKBOOK_ENGINE_COPY: readonly (readonly [string,string])[] = [
  [
    "{0} institution-critical responsibility {1} by a carrier without an identified successor.",
    "{0} responsabilité(s) critique(s) pour l’institution reposent sur un détenteur sans relève identifiée."
  ],
  [
    "{0} load-bearing carrier{1} {2} no identified successor.",
    "{0} détenteur(s) de rôle porteur n’ont aucune relève identifiée."
  ],
  [
    "{0} long-tenure carrier{1} (15+ years) without identified successor concentrate{2} institutional memory in a single dependency.",
    "{0} détenteur(s) de longue ancienneté (15 ans et plus), sans relève identifiée, concentrent la mémoire institutionnelle dans une dépendance unique."
  ],
  [
    "Only {0} continuity carrier{1} named. A broader carrier base typically surfaces hidden dependencies.",
    "Seuls {0} détenteur(s) de continuité sont nommés. Une base plus large révèle généralement les dépendances cachées."
  ],
  [
    "Stewardship appears reasonably distributed across the named carriers.",
    "L’intendance semble raisonnablement répartie entre les détenteurs nommés."
  ],
  [
    "{0} continuity axes show fragile or critical posture. Multi-axis fragility typically compounds during transitions.",
    "{0} axe(s) de continuité présentent une posture fragile ou critique. La fragilité sur plusieurs axes s’amplifie généralement pendant les transitions."
  ],
  [
    "A significant share of institutional dependencies concentrate on a small number of carriers.",
    "Une part importante des dépendances institutionnelles repose sur un petit nombre de détenteurs."
  ],
  [
    "Governance practice diverges measurably from governance design across the named bodies.",
    "Les pratiques de gouvernance divergent sensiblement de leur conception dans les instances nommées."
  ],
  [
    "{0} operational process{1} undocumented and single-carrier.",
    "{0} processus opérationnel(s) ne sont pas documentés et reposent sur un seul détenteur."
  ],
  [
    "{0} node{1} would sever a load-bearing dependency if removed.",
    "La suppression de {0} nœud(s) romprait une dépendance porteuse."
  ],
  [
    "The continuity landscape appears broadly distributed across the named axes. Periodic review remains appropriate.",
    "Le paysage de continuité semble largement réparti entre les axes nommés. Un examen périodique reste approprié."
  ],
  [
    "{0} of {1} precedents are no longer carried in practice.",
    "{0} des {1} précédents ne sont plus portés dans la pratique."
  ],
  [
    "Interpretation of governance design diverges measurably from documented design.",
    "L’interprétation de la gouvernance diverge sensiblement de sa conception documentée."
  ],
  [
    "{0} governance domain{1} show{2} contradictory interpretation.",
    "{0} domaine(s) de gouvernance présentent une interprétation contradictoire."
  ],
  [
    "{0} founding-era precedent{1} {2} no longer routinely carried in practice.",
    "{0} précédent(s) fondateur(s) ne sont plus régulièrement portés dans la pratique."
  ],
  [
    "Governance lineage appears living, observed in practice, and broadly aligned with design.",
    "La lignée de gouvernance semble vivante, observée dans la pratique et globalement alignée sur sa conception."
  ],
  [
    "{0} continuity breakpoint{1} in a configuration where continuity is most likely to fail quietly on the next transition.",
    "{0} point(s) de rupture présentent une configuration susceptible de causer une défaillance discrète à la prochaine transition."
  ],
  [
    "{0} breakpoint{1} severe reconstruction burden if a continuity break occurs.",
    "{0} point(s) de rupture présentent un lourd fardeau de reconstruction en cas de rupture de continuité."
  ],
  [
    "{0} role{1} critically fragile onboarding; new carriers cannot absorb practice fast enough to prevent quiet continuity failure.",
    "{0} rôle(s) présentent une intégration extrêmement fragile; les nouveaux détenteurs ne peuvent assimiler les pratiques assez vite pour éviter une rupture discrète."
  ],
  [
    "Named breakpoints appear broadly distributed with no acute single-point fragility.",
    "Les points de rupture semblent répartis sans fragilité aiguë à point unique."
  ],
  [
    "{0} modernization initiative{1} configured in a way that displaces existing practice without lineage capture.",
    "{0} initiative(s) de modernisation remplacent les pratiques existantes sans préserver leur lignée."
  ],
  [
    "{0} initiative{1} not been reviewed by a governance body.",
    "{0} initiative(s) n’ont pas été examinées par une instance de gouvernance."
  ],
  [
    "{0} initiative{1} no operational traceability across the modernization.",
    "{0} initiative(s) n’offrent aucune traçabilité opérationnelle à travers la modernisation."
  ],
  [
    "{0} initiative{1} a compound gap — neither continuity engagement nor governance review is in place.",
    "{0} initiative(s) présentent un écart composé : ni engagement de continuité ni examen de gouvernance."
  ],
  [
    "Modernization initiatives are broadly continuity-aware, governance-reviewed, and traceable. Continue periodic review.",
    "Les initiatives tiennent globalement compte de la continuité, sont examinées par la gouvernance et sont traçables. Poursuivre les examens périodiques."
  ],
  [
    "Institution-critical carriers without identified successors are present; successor identification is the first stabilization move.",
    "Des détenteurs critiques pour l’institution n’ont aucune relève identifiée; l’identification de la relève est la première mesure de stabilisation."
  ],
  [
    "Single-carrier undocumented processes concentrate operational fragility; broaden practice and capture lineage together.",
    "Les processus non documentés à détenteur unique concentrent la fragilité; élargir la pratique tout en préservant sa lignée."
  ],
  [
    "Aggregate governance design-practice drift is acute; governance review is a near-term stabilization move.",
    "La dérive globale entre conception et pratique de gouvernance est aiguë; l’examen de gouvernance est une mesure de stabilisation à court terme."
  ],
  [
    "Onboarding is critically fragile for one or more roles; strengthen written practice and shadowing in the next 90 days.",
    "L’intégration est extrêmement fragile pour au moins un rôle; renforcer les pratiques écrites et le jumelage dans les 90 prochains jours."
  ],
  [
    "Lapsed precedents are present; reconstruct interpretation while institutional memory remains accessible.",
    "Des précédents sont caducs; reconstruire leur interprétation pendant que la mémoire reste accessible."
  ],
  [
    "Mapping is underway and stabilization candidates are identified; the institution is positioned to enter the Stabilization phase.",
    "La cartographie est en cours et les mesures de stabilisation sont identifiées; l’institution peut entrer dans la phase de stabilisation."
  ],
  [
    "Stabilization is ratified; the institution is positioned to embed continuity practice into operating rhythm.",
    "La stabilisation est ratifiée; l’institution peut intégrer la continuité à son rythme opérationnel."
  ],
  [
    "Continuity carriers are concentrated on a small set of stewards; broaden carriers with ratified reciprocity to preserve originating standing.",
    "La continuité repose sur un petit groupe de responsables; élargir les détenteurs avec une réciprocité ratifiée pour préserver la reconnaissance d’origine."
  ],
  [
    "Single-carrier undocumented processes carry continuity exposure; broaden practice and capture lineage together with the originating steward present.",
    "Des processus non documentés à détenteur unique sont exposés; élargir la pratique et préserver la lignée avec le responsable d’origine."
  ],
  [
    "Lapsed precedents are present; reconstruct interpretation while institutional memory remains accessible.",
    "Des précédents sont caducs; reconstruire leur interprétation pendant que la mémoire reste accessible."
  ],
  [
    "No redistribution targets surfaced; recognition continuation under Product 1 or Product 2 deepening is the institutionally honest next step.",
    "Aucune cible de redistribution n’est relevée; poursuivre la reconnaissance du produit 1 ou approfondir le produit 2 constitue l’étape institutionnellement appropriée."
  ],
  [
    "Redistribution targets are present without ratified reciprocity terms; ratify reciprocity before any broadening sequence begins.",
    "Les cibles de redistribution n’ont pas de conditions de réciprocité ratifiées; ratifier la réciprocité avant tout élargissement."
  ],
  [
    "Reciprocity is ratified and broadening candidates are sequenced; the redistribution playbook is positioned to open.",
    "La réciprocité est ratifiée et les élargissements sont ordonnés; le guide de redistribution peut être ouvert."
  ],
  [
    "No lineage surface is yet present; recognition continuation under Product 1 or Product 2 deepening is the institutionally honest next step.",
    "Aucune lignée n’est encore présente; poursuivre la reconnaissance du produit 1 ou approfondir le produit 2 constitue l’étape institutionnellement appropriée."
  ],
  [
    "Lapsed precedents are present; reconstruct interpretation through secondary sources while institutional memory remains accessible.",
    "Des précédents sont caducs; reconstruire l’interprétation à partir de sources secondaires pendant que la mémoire reste accessible."
  ],
  [
    "Interpretation drift across governance domains is present; codify a governance-receivable interpretation matrix and bring it to ratification.",
    "Une dérive d’interprétation existe entre les domaines; codifier une matrice recevable par la gouvernance et la soumettre à ratification."
  ],
  [
    "Living lineage carries a majority share; recovery work is positioned to consolidate the existing record rather than reconstruct from absence.",
    "La lignée vivante est majoritaire; le rétablissement peut consolider le dossier existant plutôt que reconstruire à partir d’une absence."
  ],
  [
    "Recovery material is present without governance-body commitment to ratification; defer codification until the governance body commits or close the recovery as a Product 2 deepening.",
    "Des éléments de rétablissement existent sans engagement de ratification; différer la codification jusqu’à cet engagement ou terminer par un approfondissement du produit 2."
  ],
  [
    "No governance precedents have been named yet — the lineage module will populate as precedents are surfaced.",
    "Aucun précédent de gouvernance n’est encore nommé; le module de lignée se remplira à mesure que les précédents seront identifiés."
  ],
  [
    "No modernization initiatives have been named yet — the alignment module will populate as initiatives are surfaced.",
    "Aucune initiative de modernisation n’est encore nommée; le module d’alignement se remplira à mesure que les initiatives seront identifiées."
  ],
  [
    "{0} of {1} initiatives are configured in a way that may erode institutional continuity.",
    "{0} des {1} initiatives sont configurées d’une façon qui peut éroder la continuité institutionnelle."
  ],
  [
    "{0} of {1} initiatives are continuity-safe; modernization is broadly carrying institutional practice forward.",
    "{0} des {1} initiatives préservent la continuité; la modernisation prolonge globalement les pratiques institutionnelles."
  ],
  [
    "{0} of {1} initiatives show compound continuity gaps; governance and continuity engagement both warrant attention.",
    "{0} des {1} initiatives présentent des écarts composés; la gouvernance et l’engagement de continuité nécessitent une attention particulière."
  ],
  [
    "{0} initiatives reviewed; modernization alignment is observed but uneven across the named initiatives.",
    "{0} initiatives examinées; l’alignement de la modernisation est observé, mais inégal."
  ],
  [
    "No breakpoints have been named yet — the breakpoint register will populate as continuity carriers and processes are surfaced.",
    "Aucun point de rupture n’est encore nommé; le registre se remplira lorsque les détenteurs et les processus seront identifiés."
  ],
  [
    "The most exposed breakpoint sits at {0}; {1} {2}",
    "Le point de rupture le plus exposé se situe à {0}; {1} {2}"
  ],
  [
    "Institution is in the {0} phase of the OCI Method.",
    "L’institution se situe dans la phase {0} de la méthode OCI."
  ],
  [
    "First stabilization move: {0}",
    "Première mesure de stabilisation : {0}"
  ],
  [
    "Redistribution plan covers {0} targets across carriers, processes, and lineage.",
    "Le plan de redistribution couvre {0} cibles parmi les détenteurs, processus et lignées."
  ],
  [
    "{0} roadmap signals recorded.",
    "{0} signaux de feuille de route enregistrés."
  ],
  [
    "{0} cross-module continuity signals recorded.",
    "{0} signaux intermodules de continuité enregistrés."
  ],
  [
    "No redistribution targets surfaced; recognition continuation is the institutionally honest next step.",
    "Aucune cible de redistribution n’est relevée; poursuivre la reconnaissance constitue l’étape institutionnellement appropriée."
  ],
  [
    "Redistribution plan covers {0} targets: {1} carrier backup, {2} process broadening, {3} lineage capture.",
    "Le plan couvre {0} cibles : {1} relèves de détenteur, {2} élargissements de processus et {3} collectes de lignée."
  ],
  [
    "{0} redistribution signals recorded.",
    "{0} signaux de redistribution enregistrés."
  ],
  [
    "No lineage surface is yet present; recognition continuation is the institutionally honest next step.",
    "Aucune lignée n’est encore présente; poursuivre la reconnaissance constitue l’étape institutionnellement appropriée."
  ],
  [
    "Lineage surface: {0} precedents across {1} interpretation cells.",
    "Lignée : {0} précédents répartis dans {1} cellules d’interprétation."
  ],
  [
    "Survivability share: living {0}, observed {1}, fading {2}, lapsed {3}.",
    "Répartition de la survie : vivants {0}, observés {1}, en déclin {2}, caducs {3}."
  ],
  [
    "{0} recovery signals recorded.",
    "{0} signaux de rétablissement enregistrés."
  ],
  [
    "Operational continuity is stable. Periodic mapping is sufficient.",
    "La continuité opérationnelle est stable. Une cartographie périodique est suffisante."
  ],
  [
    "Operational continuity is observed in a few facets. Targeted attention is warranted.",
    "La continuité opérationnelle est observée dans quelques dimensions. Une attention ciblée est justifiée."
  ],
  [
    "Operational continuity is concentrated across multiple facets. {0} stabilization moves are candidates for the next 90 days.",
    "La continuité opérationnelle est concentrée dans plusieurs dimensions. {0} mesures de stabilisation sont proposées pour les 90 prochains jours."
  ],
  [
    "Operational continuity is fragile across multiple facets. Stabilization is the priority phase; {0} moves are sequenced.",
    "La continuité opérationnelle est fragile dans plusieurs dimensions. La stabilisation est prioritaire; {0} mesures sont ordonnées."
  ],
  [
    "Operational continuity is critical across multiple facets. Stabilization is required; {0} moves are sequenced and governance ratification should accompany them.",
    "La continuité opérationnelle est critique dans plusieurs dimensions. La stabilisation est nécessaire; {0} mesures sont ordonnées et devraient être ratifiées par la gouvernance."
  ],
  [
    "Operational continuity posture is recorded.",
    "La posture de continuité opérationnelle est enregistrée."
  ],
  [
    "Stewardship density is concentrated and onboarding is critically fragile in one or more roles; institutional survivability depends on a small number of carriers with no resilient route in.",
    "La densité d’intendance est concentrée et l’intégration est extrêmement fragile pour au moins un rôle; la survie institutionnelle dépend de quelques détenteurs sans parcours d’entrée résilient."
  ],
  [
    "Modernization initiatives are displacing carriers while lineage is lapsing; continuity erosion compounds across the two surfaces.",
    "Les initiatives de modernisation remplacent les détenteurs pendant que la lignée devient caduque; l’érosion de continuité se cumule entre les deux."
  ],
  [
    "Governance design-practice drift is acute and reconstruction burden is high; the institution would carry a substantial cost to restore practice if current carriers became unavailable.",
    "La dérive de gouvernance est aiguë et le fardeau de reconstruction élevé; l’institution devrait assumer un coût important si les détenteurs actuels devenaient indisponibles."
  ],
  [
    "Mapping is complete and acute continuity breakpoints are present; stabilization is the next required phase.",
    "La cartographie est complète et présente des points de rupture aigus; la stabilisation est la prochaine phase nécessaire."
  ],
  [
    "Continuity landscape is healthy at the carrier level, but lineage is fading; capture lineage now while the institution is well-stewarded.",
    "La continuité est saine au niveau des détenteurs, mais la lignée s’estompe; recueillir cette lignée pendant que l’intendance institutionnelle reste solide."
  ],
  [
    "Stabilization is underway without a documented governance review; ratification should accompany the stabilization moves.",
    "La stabilisation est en cours sans examen documenté de gouvernance; les mesures devraient être accompagnées d’une ratification."
  ]
];
const TERMS:Record<string,string> = {distributed:'répartie',balanced:'équilibrée',concentrated:'concentrée',fragile:'fragile',critical:'critique',observed:'observée',stable:'stable', 'continuity critical':'continuité critique', 'continuity fragile':'continuité fragile', 'continuity concentrated':'continuité concentrée', 'continuity observed':'continuité observée', 'continuity stable':'continuité stable', routine:'Courant', important:'Important', criticality:'criticité', load_bearing:'rôle porteur', institution_critical:'critique pour l’institution', note:'note',observation:'observation',warning:'avertissement', '7_15y':'7 à 15 ans','15y_plus':'15 ans et plus','0_3y':'0 à 3 ans','3_7y':'3 à 7 ans', Recognition:'Reconnaissance', Mapping:'Cartographie', Stabilization:'Stabilisation', Embedding:'Intégration'};
export function workbookTerm(value:string,locale:string):string {
 if(locale!=='fr-CA')return value;
 if(/^-?\d+\.\d{2}$/.test(value))return new Intl.NumberFormat('fr-CA',{minimumFractionDigits:2,maximumFractionDigits:2}).format(Number(value));
 return TERMS[value] ?? WORKBOOK_FRAMEWORK_COPY.find(([en])=>en.toLowerCase()===value.toLowerCase())?.[1] ?? WORKBOOK_COPY[value as keyof typeof WORKBOOK_COPY] ?? value;
}
export function workbookCopy(key: keyof typeof WORKBOOK_COPY,locale:string,values:unknown[]=[]):string {
 const template=locale==='fr-CA'?WORKBOOK_COPY[key]:key;
 return template.replace(/\{(\d+)\}/g,(_,i:string)=>workbookTerm(String(values[Number(i)]??''),locale));
}
const escapePattern = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const patterns = [...WORKBOOK_ENGINE_COPY, ...WORKBOOK_FRAMEWORK_COPY].map(([en, fr]) => ({
  expression: new RegExp('^' + en.split(/\{\d+\}/).map(escapePattern).join('([\\s\\S]*?)') + '$'), fr,
}));
export function workbookProductText(text:string,locale:string, depth = 0):string {
 if (depth > 8) return text;
 if(locale!=='fr-CA')return text;
 const direct=workbookTerm(text,locale);if(direct!==text)return direct;
 for(const {expression,fr} of patterns){const match=expression.exec(text);if(match)return fr.replace(/\{(\d+)\}/g,(_,i:string)=>workbookProductText(match[Number(i)+1]??'',locale,depth+1));}
 const parts=text.split(/(?<=\.) /);
 return parts.length>1?parts.map(part=>workbookProductText(part,locale,depth+1)).join(' '):text;
}
