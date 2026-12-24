/** The words of every code the voting administration screen can show. voting-administration.test.tsx holds the tables to the lists the server accepts. */
import type { DecisionOutcome } from '@/lib/voting/decision-rule'
import type { RESOLUTION_BASES, VOTER_LIST_STATES } from '@/lib/voting/eligibility-resolution-contract'
import type { VOTING_MEETING_TYPES, VOTING_SESSION_TYPES } from '@/lib/voting/session-input'

type Words = readonly [en: string, fr: string]

export const SESSION_TYPE_WORDS: Readonly<Record<(typeof VOTING_SESSION_TYPES)[number], Words>> = {
  convention: ['Convention vote', 'Vote de congrès'], ratification: ['Ratification of an agreement', 'Ratification d’une entente'], special_vote: ['Special vote', 'Vote spécial'],
  election: ['Election', 'Élection'], strike_authorization: ['Strike vote', 'Vote de grève'], bylaw_amendment: ['By-law amendment', 'Modification des statuts et règlements'],
  policy: ['Policy vote', 'Vote sur une politique'], pulse_check: ['Consultation', 'Consultation'],
}
export const MEETING_TYPE_WORDS: Readonly<Record<(typeof VOTING_MEETING_TYPES)[number], Words>> = {
  convention: ['Convention', 'Congrès'], ratification: ['Ratification meeting', 'Assemblée de ratification'], emergency: ['Emergency meeting', 'Assemblée d’urgence'], special: ['Special', 'Extraordinaire'],
  general_membership: ['General membership meeting', 'Assemblée générale des membres'], annual_general_meeting: ['Annual general meeting', 'Assemblée générale annuelle'],
  special_meeting: ['Special meeting', 'Assemblée extraordinaire'], executive_board: ['Executive board', 'Conseil exécutif'],
}
export const STATUS_WORDS: Readonly<Record<string, Words>> = {
  draft: ['In preparation', 'En préparation'], active: ['Open', 'Ouvert'], paused: ['Paused', 'Suspendu'], closed: ['Closed', 'Clos'], cancelled: ['Cancelled', 'Annulé'],
}
export const OUTCOME_WORDS: Readonly<Record<DecisionOutcome, Words>> = {
  carried: ['Carried', 'Adopté'], not_carried: ['Not carried: the required share was not reached', 'Rejeté : la part exigée n’est pas atteinte'],
  tie_referred: ['Tie: referred to the adopted procedure', 'Égalité : renvoi à la procédure adoptée'], tie_runoff_required: ['Tie: a runoff is required', 'Égalité : un second tour est requis'],
  no_quorum: ['No decision: quorum was not met', 'Aucune décision : le quorum n’est pas atteint'], acclaimed: ['Acclaimed, unopposed', 'Élu par acclamation, sans opposition'],
  no_adopted_rule: ['No decision: no decision rule was adopted for this vote', 'Aucune décision : aucune règle de décision n’a été adoptée pour ce vote'], no_votes: ['No votes were cast', 'Aucun vote exprimé'],
}
export const VOTER_STATE_WORDS: Readonly<Record<(typeof VOTER_LIST_STATES)[number], Words>> = {
  undecided: ['To be decided', 'À trancher'], eligible: ['May vote', 'Peut voter'], not_eligible: ['May not vote', 'Ne peut pas voter'],
}
export const BASIS_WORDS: Readonly<Record<(typeof RESOLUTION_BASES)[number], Words>> = {
  fact_confirmed: ['The missing fact was confirmed', 'Le fait manquant a été confirmé'], attendance_confirmed: ['Attendance was confirmed', 'La présence a été confirmée'],
  approved_variation: ['An approved exception applies', 'Une exception approuvée s’applique'],
}
