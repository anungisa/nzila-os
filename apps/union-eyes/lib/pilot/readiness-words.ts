/**
 * The French of what the pilot readiness assessment says. The assessment (lib/pilot/readiness-assessment.ts) and the continuity profile
 * (lib/institutional-legitimacy.ts) write English sentences and derive recommendations from them, so the page words them here. The test
 * walks the answers a person can give and fails on a sentence this table does not hold.
 */
const FRENCH: Record<string, string> = {
  // Overall level
  ready: 'Prêt',
  'mostly-ready': 'Presque prêt',
  'needs-preparation': 'Préparation nécessaire',
  'not-ready': 'Pas encore prêt',
  '2-3 weeks': '2 à 3 semaines',
  '3-4 weeks': '3 à 4 semaines',
  '4-6 weeks': '4 à 6 semaines',
  '6-8 weeks': '6 à 8 semaines',
  // Strengths
  'Pilot scope supports meaningful evidence while remaining operationally manageable': 'La portée du pilote permet de recueillir des preuves utiles tout en restant gérable',
  'Pilot scope is manageable and representative for early continuity validation': 'La portée du pilote est gérable et représentative pour une première validation de la continuité',
  'Clear pain points motivate continuity investment and governance prioritization': 'Des difficultés claires justifient d’investir dans la continuité et de prioriser la gouvernance',
  'Documented challenges provide clear modernization and governance targets': 'Des difficultés documentées donnent des cibles claires de modernisation et de gouvernance',
  'Leadership sponsorship and resources support governable deployment pacing': 'L’appui de la direction et les ressources permettent un déploiement au rythme maîtrisé',
  'Leadership support is present with room to strengthen cross-team governance alignment.': 'La direction appuie le projet; l’alignement de la gouvernance entre les équipes peut encore être renforcé.',
  'Technical support and data access indicate strong conditions for implementation reliability': 'Le soutien technique et l’accès aux données créent de bonnes conditions pour une mise en œuvre fiable',
  'Technical foundation is adequate for pilot with targeted onboarding support.': 'La base technique convient à un pilote, avec un accompagnement ciblé à l’arrivée.',
  'Focused jurisdiction and sector profile supports controlled rollout governance.': 'Un seul territoire et peu de secteurs facilitent un déploiement contrôlé.',
  'Moderate complexity provides meaningful governance coordination signals during pilot.': 'Une complexité modérée donnera des signaux utiles sur la coordination de la gouvernance pendant le pilote.',
  'Clear and measurable goals support pilot success interpretation.': 'Des objectifs clairs et mesurables aident à juger de la réussite du pilote.',
  'Goals are present; refine governance and continuity success measures for stronger clarity.': 'Des objectifs sont établis; précisez les mesures de réussite en matière de gouvernance et de continuité.',
  // Areas to address
  'Large membership suggests phased rollout sequencing and stronger governance checkpoints': 'Un effectif nombreux appelle un déploiement par phases et des points de contrôle de gouvernance renforcés',
  'Small membership. Consider shared learning pathways with partner institutions.': 'Effectif restreint. Envisagez un apprentissage partagé avec des organisations partenaires.',
  'Data migration and change management required from existing system.': 'Il faudra migrer les données du système actuel et accompagner le changement.',
  'Current challenges are not yet fully articulated. Discovery may be needed before pilot alignment.': 'Les difficultés actuelles ne sont pas encore bien décrites. Une phase d’exploration pourrait être nécessaire avant le pilote.',
  'Leadership sponsorship appears limited. Pilot stability improves with explicit governance sponsorship.': 'L’appui de la direction semble limité. Un pilote est plus stable lorsque la gouvernance le parraine explicitement.',
  'Staff unfamiliar with digital tools. Plan intensive training and enablement.': 'Le personnel connaît peu les outils numériques. Prévoyez une formation et un accompagnement soutenus.',
  'Multi-jurisdiction complexity is high. Begin with constrained deployment boundaries.': 'Le nombre de provinces et territoires rend le projet complexe. Commencez par un déploiement aux limites étroites.',
  'Limited goals defined. Define pilot success indicators before deployment activation.': 'Peu d’objectifs sont définis. Établissez les indicateurs de réussite du pilote avant le déploiement.',
  'Too many goals. Prioritize near-term outcomes to keep pilot scope governable.': 'Les objectifs sont trop nombreux. Priorisez les résultats à court terme pour garder une portée maîtrisée.',
  // Recommendations
  'Readiness profile supports pilot launch with standard governance checkpoints': 'Le profil de préparation permet de lancer le pilote avec les points de contrôle de gouvernance habituels',
  'Schedule organizational kickoff and continuity review within 1 week': 'Planifier la rencontre de démarrage et la revue de continuité d’ici une semaine',
  'Address highlighted readiness gaps before full pilot activation': 'Combler les lacunes de préparation signalées avant d’activer tout le pilote',
  'Complete continuity and governance preparation phase (2-3 weeks)': 'Terminer la phase de préparation de la continuité et de la gouvernance (2 à 3 semaines)',
  'Run a bounded discovery phase before pilot commitment': 'Mener une phase d’exploration délimitée avant de s’engager dans un pilote',
  'Build executive governance sponsorship and cross-team continuity alignment': 'Obtenir l’appui de la direction et aligner les équipes sur la continuité',
  'Schedule governance alignment meeting with executive sponsors': 'Planifier une rencontre d’alignement de la gouvernance avec la direction qui parraine le projet',
  'Document deployment confidence case with continuity and oversight criteria': 'Documenter les raisons d’aller de l’avant, avec des critères de continuité et de supervision',
  'Plan phased onboarding enablement for pilot teams': 'Prévoir un accompagnement par phases pour les équipes pilotes',
  'Identify internal implementation champions for continuity support': 'Désigner à l’interne des personnes-ressources pour soutenir la continuité',
  'Use phased rollout by department or region with stabilization checkpoints': 'Déployer par service ou par région, avec des points de contrôle de stabilisation',
  'Begin with a single jurisdiction and expand through governance-reviewed milestones': 'Commencer par une seule province ou un seul territoire, puis élargir par jalons revus par la gouvernance',
  // Continuity profile
  Foundational: 'Fondations à établir',
  Developing: 'En développement',
  Stabilizing: 'En stabilisation',
  'Operationally Mature': 'Maturité opérationnelle',
  'Foundational readiness: begin with assessment and continuity review before broad pilot activation.': 'Commencer par l’évaluation et la revue de continuité avant d’activer un pilote étendu.',
  'Developing readiness: proceed with a constrained pilot scope and governance-mapped checkpoints.': 'Aller de l’avant avec un pilote de portée restreinte et des points de contrôle liés à la gouvernance.',
  'Stabilizing readiness: organization is positioned for controlled pilot alignment and operational adoption.': 'L’organisation est en bonne position pour un pilote contrôlé et une adoption opérationnelle.',
  'Operationally mature readiness: organization can proceed with phased adoption and stabilization planning.': 'L’organisation peut planifier une adoption par phases et la stabilisation.',
  'Continuity Fragility': 'Fragilité de la continuité',
  'Governance Coherence': 'Cohérence de la gouvernance',
  'Onboarding Resilience': 'Résilience de l’accueil',
  'Operational Fragmentation': 'Fragmentation opérationnelle',
  'Organizational Memory Risk': 'Risque pour la mémoire organisationnelle',
  'Current context supports a stable continuity pilot start.': 'Le contexte actuel permet un départ stable du pilote.',
  'Pilot should include explicit continuity safeguards in early phases.': 'Le pilote devrait prévoir des garde-fous de continuité explicites dès les premières phases.',
  'Leadership sponsorship supports governed pilot decision cadence.': 'L’appui de la direction permet une cadence de décision bien encadrée.',
  'Governance alignment should be reinforced before expansion phases.': 'L’alignement de la gouvernance devrait être renforcé avant d’élargir le pilote.',
  'Pilot goals are clear enough to support reliable onboarding protocols.': 'Les objectifs du pilote sont assez clairs pour établir un accueil fiable.',
  'Refine onboarding expectations and success boundaries for pilot teams.': 'Précisez les attentes liées à l’accueil et les critères de réussite des équipes pilotes.',
  'Operational surface is focused, supporting controlled rollout pacing.': 'Le champ des opérations est ciblé, ce qui facilite un déploiement au rythme contrôlé.',
  'Use phased activation to avoid cross-jurisdiction coordination strain.': 'Procédez par phases pour ne pas alourdir la coordination entre les provinces et territoires.',
  'Initial scope supports practical memory capture and transfer routines.': 'La portée initiale permet d’établir des routines pratiques pour consigner et transférer la mémoire.',
  'Add explicit memory capture checkpoints to pilot operating plans.': 'Ajoutez au plan du pilote des points de contrôle où consigner la mémoire.',
  // Executive outputs
  'Continuity posture appears durable across planned transitions.': 'La continuité semble pouvoir durer à travers les transitions prévues.',
  'Continuity posture is stabilizing with clear safeguards in place.': 'La continuité se stabilise, avec des garde-fous clairs en place.',
  'Continuity posture is emerging and should remain scoped during early rollout.': 'La continuité commence à s’établir; gardez une portée limitée au début du déploiement.',
  'Operational continuity appears influenced by concentrated organizational knowledge across a limited set of coordination pathways.': 'La continuité opérationnelle semble dépendre d’un savoir concentré dans quelques parcours de coordination.',
  'Governance resilience is strongest when review pathways remain explicit during pilot and rollout transitions.': 'La gouvernance est la plus résiliente lorsque les parcours de revue restent explicites pendant le pilote et le déploiement.',
  'Onboarding stability improves when continuity expectations are documented before expansion phases begin.': 'L’accueil est plus stable lorsque les attentes de continuité sont documentées avant l’élargissement.',
  'Current operating system is not fully specified.': 'Le système actuel n’est pas entièrement précisé.',
  'Leadership support and operating patterns show strong governance alignment.': 'L’appui de la direction et les façons de faire montrent un bon alignement de la gouvernance.',
  'Governance alignment is present, but review checkpoints must stay explicit during rollout.': 'La gouvernance est alignée, mais les points de contrôle doivent rester explicites pendant le déploiement.',
  'Governance alignment should be strengthened before broader deployment.': 'L’alignement de la gouvernance devrait être renforcé avant un déploiement plus large.',
  'Proceed with phased adoption and keep evidence packs in the operating record.': 'Adopter par phases et conserver les dossiers de preuves dans les registres.',
  'Use a constrained pilot to build continuity discipline and capture proof.': 'Mener un pilote restreint pour établir de bonnes pratiques de continuité et recueillir des preuves.',
  'Start with continuity assessment and governance mapping before broader activation.': 'Commencer par l’évaluation de continuité et la cartographie de gouvernance avant d’élargir l’activation.',
  'Run a bounded pilot with clear stabilization checkpoints.': 'Mener un pilote délimité, avec des points de contrôle de stabilisation clairs.',
  'Proceed with rollout and keep review windows open.': 'Procéder au déploiement et garder des périodes de revue.',
  'Move to organizational stabilization and keep the proof trail for future transitions.': 'Passer à la stabilisation de l’organisation et conserver les preuves pour les transitions futures.',
};

const LEVEL_NAMES: Record<string, string> = {
  ready: 'Ready', 'mostly-ready': 'Mostly ready', 'needs-preparation': 'Needs preparation', 'not-ready': 'Not ready yet',
};

/** One sentence, level or duration of the assessment in the page's language. What the person typed is repeated as typed. */
export function readinessText(text: string, locale: string): string {
  if (!locale.startsWith('fr')) return LEVEL_NAMES[text] ?? text;
  const system = /^Current system noted: (.+)$/s.exec(text);
  if (system) return `Système actuel\u00a0: ${system[1]}`;
  const span = /^Scope spans (\d+) jurisdiction\(s\) and (\d+) sector\(s\)\.$/.exec(text);
  if (span) return `Provinces et territoires visés\u00a0: ${span[1]}; secteurs visés\u00a0: ${span[2]}.`;
  return FRENCH[text] ?? text;
}
