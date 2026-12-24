import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ACTIONS } from '@/lib/authority/ontology'
import { DEFAULT_ISSUANCE_TEMPLATES } from '@/lib/authority/issuance'
import { AUTHORITY_WORDS, authorityWords } from '../authority-words'

/** The reasons and mandate kinds are types, so they are read from their declarations. */
const members = (type: string): string[] => {
  const source = readFileSync('lib/authority/ontology.ts', 'utf8')
  const declaration = source.slice(source.indexOf(`export type ${type} =`))
  return [...declaration.slice(0, declaration.indexOf('\nexport ', 1)).matchAll(/\| '([A-Za-z_]+)'/g)].map((m) => m[1])
}

describe('the words for authority codes', () => {
  it('has words for every action and every reason the kernel can give', () => {
    const reasons = members('ReasonCode')
    expect(reasons.length).toBeGreaterThan(35)
    // An allow is not explained on a screen: an instrument in force says so.
    expect([...ACTIONS, ...reasons.filter((code) => !code.startsWith('ALLOWED_'))].filter((code) => !(code in AUTHORITY_WORDS))).toEqual([])
  })

  it('has words for every kind of mandate', () => {
    const kinds = members('MandateKind')
    expect(kinds).toContain('platform_staff')
    expect(kinds.filter((code) => !(code in AUTHORITY_WORDS))).toEqual([])
  })

  it('has words for everything the issuance rules name', () => {
    const named = DEFAULT_ISSUANCE_TEMPLATES.flatMap((rule) => [rule.domain, rule.operation, ...rule.issuerCapacities, ...(rule.allowedPowers ?? []), rule.issuerMandateKind, rule.issuerMandatePower])
    expect([...new Set(named.filter((code): code is string => Boolean(code)))].filter((code) => !(code in AUTHORITY_WORDS))).toEqual([])
  })

  it('says them in the reader’s language, never as a code', () => {
    expect(authorityWords('NOT_ACCEPTED', false)).toBe('not yet accepted by the holder')
    expect(authorityWords('case:sign_on_behalf', true)).toBe('Signer un document du dossier au nom du titulaire')
    for (const [code, [en, fr]] of Object.entries(AUTHORITY_WORDS)) for (const words of [en, fr]) expect(words, code).not.toMatch(/_|:\S/)
  })

  it('writes an unknown code in its own words', () => {
    expect(authorityWords('local_custom_power', false)).not.toContain('_')
  })
})
