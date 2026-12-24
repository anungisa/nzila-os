/** The words of the equity self-identification form and of the totals drawn from it. */
type Words = readonly [en: string, fr: string]

export const GENDER_WORDS: Readonly<Record<string, Words>> = {
  woman: ['Woman', 'Femme'], man: ['Man', 'Homme'], non_binary: ['Non-binary', 'Personne non binaire'], two_spirit: ['Two-Spirit', 'Personne bispirituelle'],
  another_identity: ['Another identity', 'Autre identité'], prefer_not_to_say: ['Prefer not to say', 'Je préfère ne pas répondre'],
}
export const INDIGENOUS_WORDS: Readonly<Record<string, Words>> = { first_nations: ['First Nations', 'Premières Nations'], inuit: ['Inuit', 'Inuit'], metis: ['Métis', 'Métis'] }
export const YES_NO_QUESTIONS: Readonly<Record<'racialized' | 'personWithDisability' | 'lgbtq2Plus', Words>> = {
  racialized: ['I am a racialized person', 'Je suis une personne racisée'],
  personWithDisability: ['I am a person with a disability', 'Je suis une personne en situation de handicap'],
  lgbtq2Plus: ['I am part of a 2SLGBTQI+ community', 'Je fais partie d’une communauté 2ELGBTQI+'],
}
export const TOTAL_WORDS: ReadonlyArray<readonly [field: string, words: Words]> = [
  ['totalMembers', ['People who chose to share', 'Personnes ayant choisi de déclarer']], ['womenCount', ['Women', 'Femmes']], ['menCount', ['Men', 'Hommes']],
  ['nonBinaryCount', ['Non-binary, Two-Spirit or another identity', 'Non binaires, bispirituelles ou autre identité']], ['genderNotDisclosed', ['Gender not stated', 'Genre non précisé']],
  ['visibleMinorityCount', ['Racialized people', 'Personnes racisées']], ['indigenousCount', ['Indigenous people', 'Personnes autochtones']],
  ['personsWithDisabilitiesCount', ['People with a disability', 'Personnes en situation de handicap']], ['lgbtq2PlusCount', ['2SLGBTQI+ people', 'Personnes 2ELGBTQI+']],
]
