/** What a reason of the rights determination says to the person it concerns. rights-words.test.ts holds this to every reason the policy evaluator can give. */
type Words = readonly [en: string, fr: string]

const FACT: Readonly<Record<string, Words>> = {
  represented_worker: ['represented worker', 'travailleur représenté'], membership_card: ['membership card', 'carte d’adhésion'], standing: ['standing', 'situation de membre en règle'],
  representation_rights: ['representation rights', 'droits de représentation'], democratic_rights: ['democratic rights', 'droits démocratiques'],
  membership_status: ['membership status', 'statut d’adhésion'], membership_category: ['membership category', 'catégorie d’adhésion'],
}

const VALUE: Readonly<Record<string, Words>> = {
  represented: ['represented', 'représenté'], not_represented: ['not represented', 'non représenté'], unknown: ['unknown', 'inconnu'], recorded: ['recorded', 'consigné'], not_recorded: ['not recorded', 'non consigné'],
  withdrawn: ['withdrawn', 'retiré'], in_standing: ['in good standing', 'en règle'], exception_recorded: ['exception recorded', 'exception consignée'], not_in_standing: ['not in good standing', 'pas en règle'],
  restricted: ['restricted', 'restreint'], requires_review: ['requires review', 'à examiner'], pending: ['pending', 'en attente'], active: ['active', 'actif'], on_leave: ['on leave', 'en congé'], layoff: ['laid off', 'mis à pied'],
  suspended: ['suspended', 'suspendu'], inactive: ['inactive', 'inactif'], retired: ['retired', 'retraité'], regular: ['regular', 'régulier'], student: ['student', 'étudiant'], term: ['term', 'durée déterminée'],
  casual: ['casual', 'occasionnel'], workforce_adjusted: ['workforce adjusted', 'touché par un réaménagement des effectifs'], terminated: ['ended', 'terminé'], full_time: ['full-time', 'temps plein'], part_time: ['part-time', 'temps partiel'],
  seasonal: ['seasonal', 'saisonnier'], temporary: ['temporary', 'temporaire'], contract: ['contract', 'contractuel'], probationary: ['probationary', 'en probation'],
}

const REASON: Readonly<Record<string, (about: string, value: string) => Words>> = {
  NO_ADOPTED_RIGHTS_POLICY: () => ['No rights policy has been adopted.', 'Aucune politique de droits n’a été adoptée.'],
  ADOPTED_RIGHTS_POLICY_INVALID: () => ['The adopted policy could not be read.', 'La politique adoptée n’a pas pu être lue.'],
  RIGHT_NOT_CONFERRED_BY_POLICY: () => ['The policy does not grant this right.', 'La politique n’accorde pas ce droit.'],
  FACT_MISSING: (about) => [`Not recorded yet: ${about}.`, `Pas encore consigné : ${about}.`],
  FACT_CONFLICT: (about) => [`The records disagree: ${about}.`, `Les dossiers se contredisent : ${about}.`],
  FACT_UNKNOWN: (about) => [`Recorded as unknown: ${about}.`, `Consigné comme inconnu : ${about}.`],
  FACT_REQUIRES_REVIEW: (about) => [`Waiting for review: ${about}.`, `En attente d’examen : ${about}.`],
  FACT_NOT_SATISFIED: (about, value) => [`The policy does not admit this: ${about}, ${value}.`, `La politique n’admet pas ceci : ${about}, ${value}.`],
  NO_BARGAINING_UNIT_EMPLOYMENT: () => ['No employment in a bargaining unit is recorded.', 'Aucun emploi dans une unité de négociation n’est consigné.'],
  EMPLOYMENT_STATUS_UNKNOWN: () => ['The employment status is not recorded.', 'La situation d’emploi n’est pas consignée.'],
  BARGAINING_UNIT_EMPLOYMENT_NOT_ACTIVE: () => ['The employment in the bargaining unit is not active.', 'L’emploi dans l’unité de négociation n’est pas actif.'],
  EMPLOYMENT_STATUS_NOT_ADMITTED: (_about, value) => [`The policy does not admit this employment status: ${value}.`, `La politique n’admet pas cette situation d’emploi : ${value}.`],
  NO_ACTIVE_EMPLOYMENT_FOR_TYPE: () => ['No active employment is recorded.', 'Aucun emploi actif n’est consigné.'],
  EMPLOYMENT_TYPE_UNKNOWN: () => ['The type of employment is not recorded.', 'Le type d’emploi n’est pas consigné.'],
  EMPLOYMENT_TYPE_NOT_ADMITTED: (_about, value) => [`The policy does not admit this type of employment: ${value}.`, `La politique n’admet pas ce type d’emploi : ${value}.`],
  ATTESTATION_REQUIRED: (about) => [`A person must confirm: ${about}.`, `Une personne doit confirmer : ${about}.`],
  ATTESTATION_NOT_HELD: (about) => [`Not confirmed: ${about}.`, `Non confirmé : ${about}.`],
}

export const RIGHTS_REASON_CODES = Object.keys(REASON)

const plain = (code: string) => code.replace(/_/g, ' ')
const wordIn = (table: Readonly<Record<string, Words>>, code: string, french: boolean) => table[code]?.[french ? 1 : 0] ?? plain(code)

/** `FACT_NOT_SATISFIED:standing=withdrawn` as a sentence. The organization's own names (an attestation) are shown in its words. */
export function rightsReason(reason: string, french: boolean): string {
  const [code, rest = ''] = [reason.split(':')[0], reason.split(':').slice(1).join(':')]
  const [about, value = about] = rest.split('=')
  const values = value.split('|').map((v) => wordIn(VALUE, v, french)).join(', ')
  const words = REASON[code]?.(wordIn(FACT, about, french), values)
  return words ? words[french ? 1 : 0] : french ? 'Une condition de la politique n’est pas remplie.' : 'A condition of the policy is not met.'
}
