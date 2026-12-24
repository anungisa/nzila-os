/**
 * What the authority kernel's codes are called on a screen, in English and in French. authority-words.test.ts holds the table to the kernel's own
 * vocabularies, so a code added there without words here fails the test instead of reaching a reader as an identifier.
 */
import { codeWords } from '@/lib/client/code-labels'

type Words = readonly [en: string, fr: string]

export const AUTHORITY_WORDS: Readonly<Record<string, Words>> = {
  // Instruments and domains
  mandate: ['Mandate', 'Mandat'], delegation: ['Delegation', 'Délégation'], supervisory: ['Supervision mandate', 'Mandat de supervision'],
  financial: ['Finance', 'Finances'], emergency_access: ['Emergency access', 'Accès d’urgence'],
  executive_office: ['Executive office', 'Fonction exécutive'], governance_review: ['Governance review', 'Examen de gouvernance'],
  case_assignment: ['Case assignment', 'Attribution de dossier'], recusal: ['Recusal', 'Récusation'], case_scope: ['Case scope', 'Portée du dossier'],
  policy: ['Policy', 'Politique'], interpretation: ['Interpretation', 'Interprétation'],
  // What an approval is about
  rule_adoption: ['Adoption of a rule', 'Adoption d’une règle'], steward_appointment: ['Steward appointment', 'Nomination de délégué'],
  instrument_version: ['Version of an instrument', 'Version d’un instrument'], trusteeship: ['Trusteeship', 'Tutelle'], trusteeship_end: ['End of a trusteeship', 'Fin d’une tutelle'],
  parent_trusteeship: ['Trusteeship by the parent organization', 'Tutelle par l’organisation affiliée'], payment: ['Payment', 'Paiement'],
  // Operations
  issue: ['Issue', 'Attribuer'], amend: ['Amend', 'Modifier'], suspend: ['Suspend', 'Suspendre'], revoke: ['Revoke', 'Révoquer'], lift: ['Lift', 'Lever'],
  // States
  draft: ['Draft', 'Ébauche'], active: ['Active', 'Actif'], suspended: ['Suspended', 'Suspendu'], revoked: ['Revoked', 'Révoqué'], retired: ['Retired', 'Retiré'], expired: ['Expired', 'Expiré'],
  open: ['Open', 'Ouvert'], satisfied: ['Approved by all required', 'Approuvé par toutes les personnes requises'], approved: ['Approved', 'Approuvé'], rejected: ['Rejected', 'Refusé'],
  withdrawn: ['Withdrawn', 'Retiré'], cancelled: ['Cancelled', 'Annulé'], proposed: ['Proposed', 'Proposé'], ended: ['Ended', 'Terminé'], inactive: ['Inactive', 'Inactif'], superseded: ['Superseded', 'Remplacé'],
  // Capacities
  member: ['Member', 'Membre'], steward: ['Steward', 'Délégué syndical'], chief_steward: ['Chief steward', 'Délégué en chef'], alternate_steward: ['Alternate steward', 'Délégué suppléant'],
  officer: ['Officer', 'Dirigeant'], executive: ['Executive', 'Exécutif'], financial_officer: ['Financial officer', 'Responsable des finances'], trustee: ['Trustee', 'Syndic'],
  auditor: ['Auditor', 'Vérificateur'], governance_reviewer: ['Governance reviewer', 'Examinateur de la gouvernance'], privacy_officer: ['Privacy officer', 'Responsable de la protection des renseignements personnels'],
  // Resources
  case: ['Case', 'Dossier'], financial_transaction: ['Financial transaction', 'Opération financière'], member_financial_record: ['Member financial record', 'Dossier financier d’un membre'],
  approval_request: ['Approval request', 'Demande d’approbation'], workaid_matter: ['WorkAid matter', 'Dossier WorkAid'], message_thread: ['Conversation', 'Conversation'],
  message_retention: ['Conversation retention', 'Conservation des conversations'], council_election: ['Council election', 'Élection du conseil'],
  // Powers of a mandate
  read: ['Read', 'Consulter'], assign: ['Assign', 'Attribuer des dossiers'], monitor: ['Monitor', 'Surveiller'], approve: ['Approve', 'Approuver'], view: ['View', 'Voir'], prepare: ['Prepare', 'Préparer'],
  execute: ['Carry out', 'Exécuter'], reconcile: ['Reconcile', 'Rapprocher'], audit: ['Audit', 'Vérifier'], comment: ['Comment', 'Commenter'], read_internal: ['Read internal notes', 'Consulter les notes internes'],
  write_notes: ['Write notes', 'Rédiger des notes'], draft_action: ['Draft an action', 'Préparer une mesure'], upload_evidence: ['Add evidence', 'Ajouter des preuves'], modify_document: ['Change a document', 'Modifier un document'],
  process_ocr: ['Extract text from a document', 'Extraire le texte d’un document'], read_third_party_restricted: ['Read restricted third-party material', 'Consulter les documents restreints de tiers'],
  access_evidence: ['See the evidence of a review', 'Consulter les preuves d’un examen'], issue_finding: ['Issue a finding', 'Formuler une constatation'],
  request_corrective_action: ['Request corrective action', 'Demander une mesure corrective'], place_legal_hold: ['Place a legal hold', 'Imposer une conservation légale'],
  release_legal_hold: ['Release a legal hold', 'Lever une conservation légale'], adopt_retention: ['Adopt a retention period', 'Adopter une période de conservation'],
  read_retention_policy: ['Read the retention policy', 'Consulter la politique de conservation'],
  'equity:disclosure:grant': ['Authorize a person to read equity totals', 'Autoriser une personne à consulter les totaux sur l’équité'],
  // Actions a delegation names
  'proof:inspect': ['Inspect proof records', 'Examiner les preuves consignées'], 'proof:recover': ['Recover proof records', 'Récupérer les preuves consignées'],
  'case:read': ['Read a case', 'Consulter un dossier'], 'case:read_own_submission': ['Read what they submitted', 'Consulter ses propres documents déposés'], 'case:submit_own_evidence': ['Submit their own evidence', 'Déposer ses propres preuves'],
  'case:read_internal': ['Read internal case notes', 'Consulter les notes internes du dossier'], 'case:read_third_party_restricted': ['Read restricted third-party case material', 'Consulter les documents restreints de tiers au dossier'],
  'case:read_privileged': ['Read privileged case material', 'Consulter les documents privilégiés du dossier'], 'case:comment': ['Comment on a case', 'Commenter un dossier'], 'case:write_notes': ['Write case notes', 'Rédiger des notes au dossier'],
  'case:draft_action': ['Draft a case action', 'Préparer une mesure au dossier'], 'case:upload_evidence': ['Add case evidence', 'Ajouter des preuves au dossier'], 'case:modify_document': ['Change a case document', 'Modifier un document du dossier'],
  'case:process_ocr': ['Extract text from a case document', 'Extraire le texte d’un document du dossier'], 'case:disclose_to_member': ['Disclose case material to the member', 'Communiquer des documents du dossier au membre'],
  'case:export_sealed_evidence': ['Export sealed evidence', 'Exporter des preuves scellées'], 'case:close': ['Close a case', 'Fermer un dossier'], 'case:transition': ['Move a case to another stage', 'Faire passer un dossier à une autre étape'],
  'case:assign': ['Assign a case', 'Attribuer un dossier'], 'case:sign_on_behalf': ['Sign a case document on the office holder’s behalf', 'Signer un document du dossier au nom du titulaire'],
  'finance:view': ['View financial records', 'Voir les dossiers financiers'], 'finance:prepare': ['Prepare a transaction', 'Préparer une opération'], 'finance:approve': ['Approve a transaction', 'Approuver une opération'],
  'finance:execute': ['Carry out a transaction', 'Exécuter une opération'], 'finance:reconcile': ['Reconcile accounts', 'Rapprocher les comptes'], 'finance:audit': ['Audit financial records', 'Vérifier les dossiers financiers'],
  'governance:approve': ['Approve a governance request', 'Approuver une demande de gouvernance'], 'governance:supersede_certified_result': ['Supersede a certified result', 'Remplacer un résultat certifié'],
  'review:monitor': ['Monitor under a review', 'Surveiller dans le cadre d’un examen'], 'review:access_evidence': ['See the evidence of a review', 'Consulter les preuves d’un examen'], 'review:issue_finding': ['Issue a review finding', 'Formuler une constatation d’examen'],
  'review:request_corrective_action': ['Request corrective action after a review', 'Demander une mesure corrective après un examen'], 'review:enforce': ['Enforce a review finding', 'Faire respecter une constatation d’examen'],
  'review:verify_remediation': ['Verify that a finding was corrected', 'Vérifier la correction d’une constatation'],
  'workaid:refer': ['Refer a WorkAid matter', 'Orienter un dossier WorkAid'], 'workaid:receive_disclosure': ['Receive a WorkAid disclosure', 'Recevoir une communication WorkAid'], 'workaid:read_counsel_material': ['Read counsel’s material', 'Consulter les documents de l’avocat'],
  'message:read': ['Read a conversation', 'Consulter une conversation'], 'message:reply': ['Reply in a conversation', 'Répondre dans une conversation'], 'message:close': ['Close a conversation', 'Fermer une conversation'], 'message:archive': ['Archive a conversation', 'Archiver une conversation'],
  'message:place_legal_hold': ['Place a legal hold on a conversation', 'Imposer la conservation légale d’une conversation'], 'message:release_legal_hold': ['Release the legal hold on a conversation', 'Lever la conservation légale d’une conversation'],
  'message:adopt_retention': ['Adopt a retention period for conversations', 'Adopter une période de conservation des conversations'], 'message:read_retention_policy': ['Read the retention policy for conversations', 'Consulter la politique de conservation des conversations'],
  // Powers over the platform itself, carried only by a platform_staff mandate
  platform_staff: ['Platform staff', 'Personnel de la plateforme'],
  'platform.user_directory.read': ['Read the platform’s user directory', 'Consulter le répertoire des utilisateurs de la plateforme'],
  'platform.member_activity.read': ['Read member activity totals', 'Consulter les totaux d’activité des membres'],
  'platform.stats.read': ['Read platform statistics', 'Consulter les statistiques de la plateforme'],
  'platform.pilot_fixture.manage': ['Manage demonstration data of a pilot', 'Gérer les données de démonstration d’un projet pilote'],
  'platform.pilot.manage': ['Manage pilots', 'Gérer les projets pilotes'],
  'platform.organization_directory.read': ['Read the organization directory', 'Consulter le répertoire des organisations'],
  'platform.database_health.read': ['Read database health', 'Consulter l’état de la base de données'],
  'platform.database.maintain': ['Maintain the database', 'Entretenir la base de données'],
  'platform.feature_flags.manage': ['Manage feature settings', 'Gérer les paramètres des fonctions'],
  'platform.jobs.manage': ['Manage background jobs', 'Gérer les tâches d’arrière-plan'],
  'platform.email_suppressions.manage': ['Manage blocked email addresses', 'Gérer les adresses courriel bloquées'],
  'platform.user_directory.manage': ['Manage the platform’s user directory', 'Gérer le répertoire des utilisateurs de la plateforme'],
  'platform.document_backfill.manage': ['Manage the processing of earlier documents', 'Gérer le traitement des documents antérieurs'],
  'platform.ai_cache.manage': ['Manage stored AI answers', 'Gérer les réponses d’IA conservées'],
  'platform.organization.manage': ['Manage organizations', 'Gérer les organisations'],
  'platform.icra_review.manage': ['Manage continuity assessment reviews', 'Gérer les examens d’évaluation de la continuité'],
  'platform.queue.read': ['Read the job queue', 'Consulter la file des tâches'],
  'platform.auth_diagnostics.run': ['Run sign-in diagnostics', 'Lancer les diagnostics de connexion'],
  'platform.marketing_content.publish': ['Publish public site content', 'Publier le contenu du site public'],
  'platform.cba_dataset.curate': ['Curate the agreement data set', 'Tenir à jour l’ensemble de données des conventions'],
  // Why an instrument has no effect now
  PRINCIPAL_NOT_AUTHENTICATED: ['the person is not signed in', 'la personne n’est pas connectée'], PRINCIPAL_MISMATCH: ['it names another person', 'il désigne une autre personne'], FOREIGN_TENANT: ['it belongs to another organization', 'il relève d’une autre organisation'],
  NOT_AN_ACTIVE_MEMBER: ['the holder is not an active member', 'le titulaire n’est pas un membre actif'], RESOURCE_FACTS_MISSING: ['the facts it rests on are missing', 'les faits sur lesquels il repose sont absents'],
  RESOURCE_FACTS_MISMATCH: ['the facts it rests on do not match', 'les faits sur lesquels il repose ne concordent pas'], FACTS_CONTRADICTORY: ['the facts it rests on contradict each other', 'les faits sur lesquels il repose se contredisent'],
  NO_SOURCE_OF_AUTHORITY: ['no source of authority', 'aucune source de pouvoir'], CAPACITY_NOT_ELIGIBLE: ['the holder’s capacity is not eligible', 'la qualité du titulaire n’est pas admissible'],
  ACTION_NOT_COVERED: ['the action is not covered', 'l’acte n’est pas visé'], OUT_OF_SCOPE: ['outside its scope', 'hors de sa portée'], INSTRUMENT_INVALID: ['the instrument is not valid', 'l’instrument n’est pas valide'],
  INSTRUMENT_EXPIRED_OR_REVOKED: ['not in its period, or withdrawn', 'hors de sa période, ou retiré'], NOT_ACCEPTED: ['not yet accepted by the holder', 'pas encore accepté par le titulaire'],
  NO_ACTIVE_ISSUANCE_RULE: ['no active issuance rule', 'aucune règle d’attribution active'], EXCEEDS_RULE_CEILING: ['beyond what the rule allows', 'au-delà de ce que permet la règle'], APPROVAL_NOT_SATISFIED: ['approval is not complete', 'l’approbation n’est pas complète'],
  RECUSED: ['the person is recused', 'la personne est récusée'], ADVERSE_PARTY: ['the person is an adverse party', 'la personne est une partie adverse'], PRIVILEGED_MATTER: ['the matter is privileged', 'le dossier est privilégié'],
  COUNSEL_CONTROLLED: ['counsel controls the material', 'l’avocat contrôle les documents'], CLASSIFICATION_EXCEEDS_MANDATE: ['the classification is beyond the mandate', 'la classification dépasse le mandat'],
  SELF_APPROVAL: ['a person cannot approve their own request', 'une personne ne peut approuver sa propre demande'], SEGREGATION_OF_DUTIES: ['duties must stay with different people', 'les tâches doivent revenir à des personnes différentes'],
  ALREADY_DECIDED: ['already decided', 'déjà tranché'], STATE_NOT_ELIGIBLE: ['its state does not allow it', 'son état ne le permet pas'], NOT_ELIGIBLE_APPROVER: ['not an eligible approver', 'personne non admissible à approuver'],
  AMOUNT_EXCEEDS_LIMIT: ['the amount is over the limit', 'le montant dépasse la limite'], CURRENCY_MISMATCH: ['the currency does not match', 'la devise ne concorde pas'], INVALID_AMOUNT: ['the amount is not valid', 'le montant n’est pas valide'],
  DELEGATION_INVALID: ['the delegation is not valid', 'la délégation n’est pas valide'], CONSENT_REQUIRED: ['consent is required', 'un consentement est requis'], CONSENT_SCOPE_EXCEEDED: ['beyond the consent given', 'au-delà du consentement donné'],
  DISCLOSURE_NOT_ISSUED_BY_COUNSEL: ['counsel did not issue the disclosure', 'la communication ne vient pas de l’avocat'],
}

/** The words of a code. One the table does not hold (a customer's own power name) is shown in its own words, never as an identifier. */
export function authorityWords(code: string, french: boolean): string {
  const words = AUTHORITY_WORDS[code] ?? AUTHORITY_WORDS[code.toLowerCase()]
  return words ? words[french ? 1 : 0] : codeWords(code.replaceAll(':', ' '))
}
