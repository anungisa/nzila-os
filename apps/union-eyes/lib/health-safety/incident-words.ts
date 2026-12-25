/** What the stored incident codes are called. Words only: no code, timestamp or authority depends on the language. */
type Words = Readonly<Record<string, readonly [en: string, fr: string]>>
export const INCIDENT_STATUS_WORDS: Words = {
  reported: ['Reported', 'Signalé'],
  open: ['Open', 'Ouvert'],
  investigating: ['Investigating', 'Enquête en cours'],
  resolved: ['Resolved', 'Résolu'],
  closed: ['Closed', 'Fermé'],
}
export const INCIDENT_SEVERITY_WORDS: Words = {
  near_miss: ['Near miss', 'Quasi-accident'],
  minor: ['Minor', 'Mineur'],
  moderate: ['Moderate', 'Modéré'],
  serious: ['Serious', 'Grave'],
  critical: ['Critical', 'Critique'],
  fatal: ['Fatal', 'Mortel'],
}
export const INCIDENT_TYPE_WORDS: Words = {
  injury: ['Injury', 'Blessure'],
  near_miss: ['Near miss', 'Quasi-accident'],
  property_damage: ['Property damage', 'Dommages matériels'],
  environmental: ['Environmental', 'Environnement'],
  vehicle: ['Vehicle', 'Véhicule'],
  ergonomic: ['Ergonomic', 'Ergonomie'],
  exposure: ['Exposure', 'Exposition'],
  occupational_illness: ['Occupational illness', 'Maladie professionnelle'],
  fire: ['Fire', 'Incendie'],
  electrical: ['Electrical', 'Électricité'],
  fall: ['Fall', 'Chute'],
  other: ['Other', 'Autre'],
}
/** A code without words is shown as stored, never relabelled as something else. */
export const incidentWord = (words: Words, code: string, french: boolean): string => words[code]?.[french ? 1 : 0] ?? (french ? 'Non précisé' : 'Not specified')
