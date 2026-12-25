/** What each refusal of a governed matter says to the person who met it, in both languages. A refusal never shows its code as its sentence. */
import type { Words } from './definitions'

export const MATTER_REFUSALS: Readonly<Record<string, Words>> = {
  // Admission (rules.ts)
  UNKNOWN_ACT: ['This matter has no such act.', 'Ce dossier ne prévoit aucun acte de ce genre.'],
  MATTER_CLOSED: ['This matter is closed. It must be reopened by a decision first.', 'Ce dossier est fermé. Une décision doit d’abord le rouvrir.'],
  OUT_OF_SEQUENCE: ['An earlier step has not been recorded yet.', 'Une étape antérieure n’est pas encore consignée.'],
  EVIDENCE_REQUIRED: ['This act needs an evidence reference.', 'Cet acte exige une référence de preuve.'],
  HANDLER_REQUIRED: ['Only a handler of this matter may record this act.', 'Seule une personne responsable du dossier peut consigner cet acte.'],
  ROLE_CANNOT_RECORD: ['Your role on this matter does not record this step.', 'Votre rôle dans ce dossier ne permet pas de consigner cette étape.'],
  DECIDED_EARLIER: ['You decided this matter at an earlier stage, so someone else decides the appeal.', 'Vous avez tranché ce dossier à une étape antérieure : une autre personne doit trancher l’appel.'],
  INVALID_PAYLOAD: ['Some of the information is missing or not valid.', 'Certains renseignements sont manquants ou non valides.'],
  DECISION_AUTHORITY_NOT_ADOPTED: ['The organization has not adopted who decides this.', 'L’organisation n’a pas adopté qui prend cette décision.'],
  DECISION_MANDATE_REQUIRED: ['Name the mandate you decide under.', 'Indiquez le mandat en vertu duquel vous décidez.'],
  REMEDY_NOT_PERMITTED: ['The adopted policy does not permit every remedy named here.', 'La politique adoptée ne permet pas toutes les mesures de réparation indiquées.'],
  NOT_REOPENABLE: ['This matter is not closed.', 'Ce dossier n’est pas fermé.'],
  PRECONDITION_FAILED: ['A condition of this act is not met.', 'Une condition de cet acte n’est pas remplie.'],
  // Store (store.ts)
  UNKNOWN_MATTER_TYPE: ['Unknown matter type.', 'Type de dossier inconnu.'],
  MATTER_NOT_FOUND: ['Matter not found.', 'Dossier introuvable.'],
  OPERATION_REUSED: ['This operation already recorded something else.', 'Cette opération a déjà consigné autre chose.'],
  SUBJECT_REQUIRED: ['This matter concerns a named member.', 'Ce dossier concerne un membre désigné.'],
  HANDLER_OFFICE_REQUIRED: ['This kind of matter is opened by a steward or an officer. Ask one of them to open it.', 'Ce genre de dossier est ouvert par un délégué ou un dirigeant. Demandez à l’un d’eux de l’ouvrir.'],
  OWN_REQUEST_ONLY: ['A member opens this request only for themself.', 'Un membre présente cette demande uniquement pour son propre compte.'],
  INVALID_OPENING: ['Some of the information is missing or not valid.', 'Certains renseignements sont manquants ou non valides.'],
  NOT_AN_ACTIVE_MEMBER: ['A person named here is not an active member of this organization.', 'Une personne nommée ici n’est pas membre en règle de cette organisation.'],
  NOT_IN_ELIGIBILITY_SNAPSHOT: ['The delegate is not recorded eligible in that voter list.', 'La personne déléguée n’est pas inscrite comme admissible sur cette liste électorale.'],
  SELF_DECISION: ['The member a matter concerns cannot decide it.', 'Le membre concerné par un dossier ne peut pas le trancher.'],
  REPRESENTATIVE_DECISION: ['A person who represents someone in this matter cannot decide it.', 'Une personne qui représente quelqu’un dans ce dossier ne peut pas le trancher.'],
  DECISION_MANDATE_NOT_HELD: ['A current, accepted mandate with the adopted decision power is required.', 'Un mandat en vigueur et accepté, comportant le pouvoir de décision adopté, est requis.'],
  MATTER_CHANGED: ['The matter changed; reload before recording.', 'Le dossier a changé; rechargez-le avant de consigner un acte.'],
  SUBJECT_IS_PERMANENT: ['The member this matter concerns stays a party to it.', 'Le membre concerné par ce dossier en demeure partie.'],
  SELF_REVOCATION: ['Another handler ends your role on this matter.', 'Une autre personne responsable met fin à votre rôle dans ce dossier.'],
  NOT_A_PARTY: ['That person does not hold that role on this matter.', 'Cette personne n’occupe pas ce rôle dans ce dossier.'],
  ALREADY_A_PARTY: ['That person is already a party; end the current role first.', 'Cette personne est déjà partie au dossier; mettez d’abord fin à son rôle actuel.'],
  SUBJECT_IS_FIXED: ['Only the member the matter concerns is its subject.', 'Seul le membre concerné par le dossier en est le sujet.'],
  NOT_AN_OFFICE_OF_THE_SUBJECT: ['Each mandate named must be an office the member this matter concerns holds.', 'Chaque mandat indiqué doit être une fonction qu’occupe le membre concerné.'],
  OFFICE_STATE_CHANGED: ['An office named here changed state. Reload before recording.', 'L’état d’une fonction indiquée a changé. Rechargez le dossier avant de consigner un acte.'],
  // Records outside the matter (linked-records.ts)
  EQUITY_GRANT_NOT_LIVE: ['The equity monitoring grant named here is not a live grant of this organization.', 'L’autorisation de suivi de l’équité indiquée n’est pas en vigueur dans cette organisation.'],
  DELEGATION_NOT_LIVE: ['The delegation named here is not a live, accepted delegation of this organization.', 'La délégation indiquée n’est pas une délégation en vigueur et acceptée de cette organisation.'],
  DELEGATE_NOT_ON_COMMITTEE: ['The delegation is held by someone who is not on this committee.', 'La délégation est détenue par une personne qui ne siège pas à ce comité.'],
  POWER_NOT_DELEGATED: ['The delegation does not carry every power named here.', 'La délégation ne comporte pas tous les pouvoirs indiqués.'],
  DELEGATION_OUTLIVES_TERM: ['The delegation lasts longer than the committee’s term.', 'La délégation dépasse la durée du mandat du comité.'],
  COMMITTEE_POWERS_STILL_LIVE: ['End the powers delegated to this committee before closing it.', 'Mettez fin aux pouvoirs délégués à ce comité avant de fermer son dossier.'],
  SUCCESSOR_NOT_INSTALLED: ['The mandate named here is not an office the successor holds and has accepted.', 'Le mandat indiqué n’est pas une fonction que la personne successeure occupe et a acceptée.'],
  OFFICE_PREDATES_VACANCY: ['That mandate was issued before the vacancy was declared.', 'Ce mandat a été attribué avant la déclaration de la vacance.'],
  VACANCY_NOT_DECLARED: ['The office is vacant. Name its open, declared vacancy, to which you are a party.', 'La fonction est vacante. Indiquez sa vacance déclarée et ouverte, à laquelle vous êtes partie.'],
  VACANCY_ALREADY_FILLED: ['A nominee was already given the office under this vacancy. Declare a new vacancy to fill it again.', 'La fonction a déjà été attribuée à une personne candidate pour cette vacance. Déclarez une nouvelle vacance pour la pourvoir de nouveau.'],
  OFFICE_NEEDS_SUCCESSION: ['This office was held under the same instrument and is now vacant. Fill it through the office succession, under its declared vacancy.', 'Cette fonction était occupée en vertu du même instrument et elle est maintenant vacante. Pourvoyez-la par la succession, au titre de sa vacance déclarée.'],
  SUCCESSOR_NOT_NOMINATED: ['The successor was not nominated for this vacancy.', 'La personne successeure n’a pas été mise en candidature pour cette vacance.'],
}

/** Refusals of the authority kernel's own lifecycle (lib/authority/store) that a person meets on a screen. */
export const AUTHORITY_REFUSALS: Readonly<Record<string, Words>> = {
  APPROVAL_TERMS_DIFFER: ['The approval was given for other terms than these. Issue the mandate as it was approved, or ask for a new approval.', 'L’approbation a été donnée pour d’autres modalités. Attribuez le mandat tel qu’il a été approuvé, ou demandez une nouvelle approbation.'],
  APPROVAL_TERMS_UNRECORDED: ['The terms of this mandate are not on record, so it cannot be approved. Ask for a new request.', 'Les modalités de ce mandat ne sont pas consignées; il ne peut donc pas être approuvé. Faites une nouvelle demande d’approbation.'],
}

const sentence = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? '' : '.'}`

/** The refusal as a sentence in each language: the specific condition that failed when there is one, else what the code means. */
export function refusalWords(code: string, detail?: string, detailFr?: string): { message: string; messageFr: string } {
  const [en, fr] = MATTER_REFUSALS[code] ?? AUTHORITY_REFUSALS[code] ?? MATTER_REFUSALS.PRECONDITION_FAILED
  return { message: detail && detailFr ? sentence(detail) : en, messageFr: detailFr ? sentence(detailFr) : fr }
}
