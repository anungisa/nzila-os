import { describe, expect, it } from 'vitest'
import { assertCivicBilingualParity, bilingualKeyParity, CIVIC_MESSAGES } from '../lib/messages'
import { parseLocale } from '../lib/i18n'

describe('en-CA/fr-CA bilingual keys', () => {
  it('keeps complete key parity and SAGE semantic authorization parity', () => {
    expect(bilingualKeyParity()).toEqual([])
    expect(() => assertCivicBilingualParity()).not.toThrow()
  })

  it('defaults unknown locales to en-CA and accepts fr-CA', () => {
    expect(parseLocale('fr-CA')).toBe('fr-CA')
    expect(parseLocale('en-US')).toBe('en-CA')
  })

  it('translates navigation and permission states in both official languages', () => {
    expect(CIVIC_MESSAGES['en-CA'].nav.evidence).toBe('Evidence')
    expect(CIVIC_MESSAGES['fr-CA'].nav.evidence).toBe('Preuves')
    expect(CIVIC_MESSAGES['fr-CA'].permissionDenied).toMatch(/refus/i)
    expect(CIVIC_MESSAGES['en-CA'].actions.adopt).toBe('Adopt')
    expect(CIVIC_MESSAGES['fr-CA'].actions.adopt).toBe('Adopter')
  })
})
