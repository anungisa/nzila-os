import {
  SAGE_CANONICAL_BILINGUAL_VOCABULARY,
  SAGE_CLEAR_PILLAR_VOCABULARY_FR,
  SAGE_CLEAR_PILLARS,
  assertBilingualSemanticParity,
  resolveAuthorizationFromLabel,
} from '@nzila/sage-core'
import type { CivicShellLocale } from './constants'
import { CIVIC_NAV_IDS, type CivicNavId } from './navigation'
import { CIVIC_PERSONA_IDS } from './personas'

export type CivicMessages = {
  productName: string
  fictionalBanner: string
  goLive: string
  skipToContent: string
  language: string
  help: string
  helpBody: string
  choosePersona: string
  choosePersonaLead: string
  continueOnboarding: string
  enterWorkspace: string
  home: string
  onboardingTitle: string
  onboardingLead: string
  mandate: string
  noMandate: string
  cannot: string
  empty: string
  emptyQuestions: string
  emptyEvidence: string
  emptyReviews: string
  emptyDecisions: string
  emptyReports: string
  permissionDenied: string
  missingOperator: string
  missingMandate: string
  missingClassification: string
  restrictedWithheld: string
  unclassifiedRefused: string
  questionsTitle: string
  questionsLead: string
  evidenceTitle: string
  evidenceLead: string
  reviewsTitle: string
  reviewsLead: string
  decisionsTitle: string
  decisionsLead: string
  continuityTitle: string
  continuityLead: string
  reportsTitle: string
  reportsLead: string
  settingsTitle: string
  settingsLead: string
  configuration: string
  portability: string
  noClearScore: string
  clearAddsScore: string
  humanOwnsConclusion: string
  provenance: string
  classification: string
  available: string
  pending: string
  nav: Record<CivicNavId, string>
  personas: Record<(typeof CIVIC_PERSONA_IDS)[number], string>
  actions: {
    adopt: string
    decline: string
    defer: string
    challenge: string
    review: string
    export: string
    withdraw_consent: string
  }
  pillars: Record<(typeof SAGE_CLEAR_PILLARS)[number], string>
}

const ACTION_EN = Object.fromEntries(
  SAGE_CANONICAL_BILINGUAL_VOCABULARY.map((term) => [term.authorizationId, term.enCa]),
) as CivicMessages['actions']
const ACTION_FR = Object.fromEntries(
  SAGE_CANONICAL_BILINGUAL_VOCABULARY.map((term) => [term.authorizationId, term.frCa]),
) as CivicMessages['actions']

export const CIVIC_MESSAGES: Record<CivicShellLocale, CivicMessages> = {
  'en-CA': {
    productName: 'CIVIC',
    fictionalBanner: 'FICTIONAL demonstration records only. Not a live institution. CIVIC_PRODUCT_GO_LIVE = NO_GO.',
    goLive: 'Public launch remains unauthorized.',
    skipToContent: 'Skip to main content',
    language: 'Language',
    help: 'Contextual assistance',
    helpBody:
      'This workspace is a protected C1 development shell. Choose a fictional operator, complete onboarding, then use Questions, Evidence, Reviews, Decisions, Continuity, Reports, and Settings. Missing mandate or classification fails closed.',
    choosePersona: 'Choose a fictional demonstration operator',
    choosePersonaLead:
      'C1 permits fictional demonstration operators only. This is not live authentication and does not admit private demonstration or public use.',
    continueOnboarding: 'Continue onboarding',
    enterWorkspace: 'Enter persona home',
    home: 'Persona home',
    onboardingTitle: 'Onboarding',
    onboardingLead: 'Read what this persona can do, what it cannot do, and where to start.',
    mandate: 'Mandate',
    noMandate: 'No attested mandate is bound to this operator.',
    cannot: 'This persona cannot',
    empty: 'Nothing is available for this view.',
    emptyQuestions: 'No institutional questions are open for this fictional office.',
    emptyEvidence: 'No classified sources are visible to this operator.',
    emptyReviews: 'No review packages are waiting.',
    emptyDecisions: 'No decisions are waiting for this operator.',
    emptyReports: 'No executive package is ready. A brief cannot be built from counts alone.',
    permissionDenied: 'Permission denied',
    missingOperator: 'No fictional operator is selected. The shell fails closed.',
    missingMandate: 'A consequential action requires an effective attested mandate.',
    missingClassification: 'Evidence without a classification is refused.',
    restrictedWithheld: 'Restricted evidence is withheld from this operator.',
    unclassifiedRefused: 'Unclassified intake cannot be used as institutional evidence.',
    questionsTitle: 'Questions and institutional objectives',
    questionsLead: 'CLEAR questions organize evidence for human review. They do not score or bind the institution.',
    evidenceTitle: 'Evidence and source provenance',
    evidenceLead: 'Each source keeps locator, owner, digest, custody, and classification. Receipt is not acceptance.',
    reviewsTitle: 'CLEAR interpretation and review',
    reviewsLead: 'Interpretations remain drafts until a mandated human adopts them. CLEAR adds no score.',
    decisionsTitle: 'Human decisions and accountability',
    decisionsLead: 'Only a mandated human can adopt. Facilitator, system, and admin roles cannot substitute.',
    continuityTitle: 'Institutional continuity and succession',
    continuityLead: 'A successor sees authorized prior reasons, what changed, and what remains contested.',
    reportsTitle: 'Executive reporting',
    reportsLead: 'An executive brief answers mandate, resources, outcomes, contest, and next decision. It does not authorize.',
    settingsTitle: 'Administration and settings',
    settingsLead: 'Configuration, official languages, portability, and exit. Constitutional invariants cannot be overridden.',
    configuration: 'Configuration',
    portability: 'Portability and exit',
    noClearScore: 'CLEAR adds no score',
    clearAddsScore: 'false',
    humanOwnsConclusion: 'The department owns the conclusion. Human review is required.',
    provenance: 'Provenance',
    classification: 'Classification',
    available: 'Available',
    pending: 'Pending',
    nav: {
      questions: 'Questions',
      evidence: 'Evidence',
      reviews: 'Reviews',
      decisions: 'Decisions',
      continuity: 'Continuity',
      reports: 'Reports',
      settings: 'Settings',
    },
    personas: {
      'PERSONA-01': 'Sponsor',
      'PERSONA-02': 'Steward',
      'PERSONA-03': 'Governance liaison',
      'PERSONA-04': 'Facilitator',
      'PERSONA-05': 'Program/service owner',
      'PERSONA-06': 'Records custodian',
      'PERSONA-07': 'Legal',
      'PERSONA-08': 'Privacy/ATIP',
      'PERSONA-09': 'HR',
      'PERSONA-10': 'Equity/accessibility/official languages',
      'PERSONA-11': 'IT/security',
      'PERSONA-12': 'Audit/evaluation',
      'PERSONA-13': 'Board/oversight',
      'PERSONA-14': 'External invited reviewer',
      'PERSONA-15': 'Acting/delegated officer',
      'PERSONA-16': 'Successor',
      'PERSONA-17': 'Tenant administrator',
      'PERSONA-18': 'Nzila support',
      'PERSONA-19': 'System actor',
    },
    actions: ACTION_EN,
    pillars: {
      continuity: 'Continuity',
      legitimacy: 'Legitimacy',
      evidence: 'Evidence',
      accountability: 'Accountability',
      readiness: 'Readiness',
    },
  },
  'fr-CA': {
    productName: 'CIVIC',
    fictionalBanner:
      'Dossiers de démonstration FICTIFS seulement. Ce n’est pas une institution réelle. CIVIC_PRODUCT_GO_LIVE = NO_GO.',
    goLive: 'Le lancement public demeure non autorisé.',
    skipToContent: 'Aller au contenu principal',
    language: 'Langue',
    help: 'Aide contextuelle',
    helpBody:
      'Cet espace est un environnement de développement C1 protégé. Choisissez un opérateur fictif, terminez l’accueil, puis utilisez Questions, Preuves, Examens, Décisions, Continuité, Rapports et Paramètres. Un mandat ou une classification manquants entraînent un refus.',
    choosePersona: 'Choisir un opérateur de démonstration fictif',
    choosePersonaLead:
      'C1 permet seulement des opérateurs de démonstration fictifs. Ce n’est pas une authentification réelle et cela n’admet ni démonstration privée ni usage public.',
    continueOnboarding: 'Poursuivre l’accueil',
    enterWorkspace: 'Entrer dans l’accueil du rôle',
    home: 'Accueil du rôle',
    onboardingTitle: 'Accueil',
    onboardingLead: 'Lisez ce que ce rôle peut faire, ce qu’il ne peut pas faire, et par où commencer.',
    mandate: 'Mandat',
    noMandate: 'Aucun mandat attesté n’est lié à cet opérateur.',
    cannot: 'Ce rôle ne peut pas',
    empty: 'Rien n’est disponible pour cette vue.',
    emptyQuestions: 'Aucune question institutionnelle n’est ouverte pour ce bureau fictif.',
    emptyEvidence: 'Aucune source classifiée n’est visible pour cet opérateur.',
    emptyReviews: 'Aucun dossier d’examen n’est en attente.',
    emptyDecisions: 'Aucune décision n’attend cet opérateur.',
    emptyReports: 'Aucun dossier de direction n’est prêt. Un mémoire ne peut pas être établi à partir de seuls dénombrements.',
    permissionDenied: 'Permission refusée',
    missingOperator: 'Aucun opérateur fictif n’est sélectionné. L’environnement refuse l’accès.',
    missingMandate: 'Une action conséquente exige un mandat attesté en vigueur.',
    missingClassification: 'Une preuve sans classification est refusée.',
    restrictedWithheld: 'La preuve restreinte est retenue pour cet opérateur.',
    unclassifiedRefused: 'Un dépôt non classifié ne peut pas servir de preuve institutionnelle.',
    questionsTitle: 'Questions et objectifs institutionnels',
    questionsLead:
      'Les questions CLEAR organisent la preuve pour l’examen humain. Elles n’attribuent aucun score et ne lient pas l’institution.',
    evidenceTitle: 'Preuves et provenance des sources',
    evidenceLead:
      'Chaque source conserve le localisateur, le responsable, l’empreinte, la garde et la classification. Un reçu n’est pas une acceptation.',
    reviewsTitle: 'Interprétation CLEAR et examen',
    reviewsLead:
      'Les interprétations demeurent des brouillons jusqu’à l’adoption par un humain mandaté. CLEAR n’ajoute aucun score.',
    decisionsTitle: 'Décisions humaines et responsabilisation',
    decisionsLead:
      'Seul un humain mandaté peut adopter. Les rôles de facilitateur, de système ou d’administrateur ne peuvent pas s’y substituer.',
    continuityTitle: 'Continuité institutionnelle et succession',
    continuityLead:
      'Un successeur voit les motifs antérieurs autorisés, ce qui a changé et ce qui demeure contesté.',
    reportsTitle: 'Rapports de direction',
    reportsLead:
      'Un mémoire de direction répond au mandat, aux ressources, aux résultats, à la contestation et à la prochaine décision. Il n’autorise rien.',
    settingsTitle: 'Administration et paramètres',
    settingsLead:
      'Configuration, langues officielles, portabilité et sortie. Les invariants constitutionnels ne peuvent pas être contournés.',
    configuration: 'Configuration',
    portability: 'Portabilité et sortie',
    noClearScore: 'CLEAR n’ajoute aucun score',
    clearAddsScore: 'false',
    humanOwnsConclusion: 'Le ministère ou l’organisme demeure responsable de la conclusion. L’examen humain est requis.',
    provenance: 'Provenance',
    classification: 'Classification',
    available: 'Disponible',
    pending: 'En attente',
    nav: {
      questions: 'Questions',
      evidence: 'Preuves',
      reviews: 'Examens',
      decisions: 'Décisions',
      continuity: 'Continuité',
      reports: 'Rapports',
      settings: 'Paramètres',
    },
    personas: {
      'PERSONA-01': 'Parrain ou marraine',
      'PERSONA-02': 'Intendant ou intendante',
      'PERSONA-03': 'Agent ou agente de liaison en gouvernance',
      'PERSONA-04': 'Facilitateur ou facilitatrice',
      'PERSONA-05': 'Responsable de programme ou de service',
      'PERSONA-06': 'Gardien ou gardienne des documents',
      'PERSONA-07': 'Juridique',
      'PERSONA-08': 'Protection des renseignements / AIPRP',
      'PERSONA-09': 'Ressources humaines',
      'PERSONA-10': 'Équité, accessibilité et langues officielles',
      'PERSONA-11': 'TI et sécurité',
      'PERSONA-12': 'Audit et évaluation',
      'PERSONA-13': 'Conseil ou surveillance',
      'PERSONA-14': 'Examinateur externe invité',
      'PERSONA-15': 'Titulaire intérimaire ou délégué',
      'PERSONA-16': 'Successeur ou successeure',
      'PERSONA-17': 'Administrateur ou administratrice du locataire',
      'PERSONA-18': 'Soutien Nzila',
      'PERSONA-19': 'Acteur système',
    },
    actions: ACTION_FR,
    pillars: { ...SAGE_CLEAR_PILLAR_VOCABULARY_FR },
  },
}

export function messagesFor(locale: CivicShellLocale): CivicMessages {
  return CIVIC_MESSAGES[locale]
}

export function bilingualKeyParity(): string[] {
  const en = CIVIC_MESSAGES['en-CA']
  const fr = CIVIC_MESSAGES['fr-CA']
  const missing: string[] = []
  const walk = (left: unknown, right: unknown, path: string) => {
    if (typeof left === 'string') {
      if (typeof right !== 'string' || !right.trim()) missing.push(path)
      return
    }
    if (left && typeof left === 'object') {
      for (const key of Object.keys(left as object)) {
        walk(
          (left as Record<string, unknown>)[key],
          right && typeof right === 'object' ? (right as Record<string, unknown>)[key] : undefined,
          path ? `${path}.${key}` : key,
        )
      }
    }
  }
  walk(en, fr, '')
  return missing
}

export function assertCivicBilingualParity(): void {
  assertBilingualSemanticParity()
  const missing = bilingualKeyParity()
  if (missing.length) {
    throw new Error(`Missing bilingual keys: ${missing.join(', ')}`)
  }
  for (const locale of ['en-CA', 'fr-CA'] as const) {
    const messages = CIVIC_MESSAGES[locale]
    for (const id of CIVIC_NAV_IDS) {
      if (!messages.nav[id]) throw new Error(`Missing nav label ${locale} ${id}`)
    }
    for (const id of CIVIC_PERSONA_IDS) {
      if (!messages.personas[id]) throw new Error(`Missing persona label ${locale} ${id}`)
    }
    for (const term of SAGE_CANONICAL_BILINGUAL_VOCABULARY) {
      const label = locale === 'en-CA' ? term.enCa : term.frCa
      if (messages.actions[term.authorizationId] !== label) {
        throw new Error(`Action label drift for ${term.authorizationId} in ${locale}`)
      }
      if (resolveAuthorizationFromLabel(locale, label) !== term.authorizationId) {
        throw new Error(`Semantic authorization mismatch for ${label}`)
      }
    }
  }
}
