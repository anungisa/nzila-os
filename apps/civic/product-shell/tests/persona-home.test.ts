import { describe, expect, it } from 'vitest'
import { assertNineteenPersonas, CIVIC_PERSONAS, personaById } from '../lib/personas'
import { resolveSession } from '../lib/session'

describe('persona-specific home and onboarding', () => {
  it('registers exactly the 19 D10 persona categories', () => {
    assertNineteenPersonas()
    expect(CIVIC_PERSONAS).toHaveLength(19)
    expect(CIVIC_PERSONAS.map((persona) => persona.categoryEn)).toEqual([
      'Sponsor',
      'Steward',
      'Governance liaison',
      'Facilitator',
      'Program/service owner',
      'Records custodian',
      'Legal',
      'Privacy/ATIP',
      'HR',
      'Equity/accessibility/official languages',
      'IT/security',
      'Audit/evaluation',
      'Board/oversight',
      'External invited reviewer',
      'Acting/delegated officer',
      'Successor',
      'Tenant administrator',
      'Nzila support',
      'System actor',
    ])
  })

  it('gives each persona a distinct landing focus and onboarding text', () => {
    const focuses = new Set(CIVIC_PERSONAS.map((persona) => persona.homeFocusEn))
    expect(focuses.size).toBe(19)
    for (const persona of CIVIC_PERSONAS) {
      expect(persona.onboardingEn.length).toBeGreaterThan(20)
      expect(persona.onboardingFr.length).toBeGreaterThan(20)
      expect(persona.primaryHref.startsWith('/')).toBe(true)
    }
  })

  it('resolves a selected fictional operator and fails closed otherwise', () => {
    expect(resolveSession('PERSONA-01').status).toBe('ready')
    expect(resolveSession(null).status).toBe('missing-operator')
    expect(resolveSession('PERSONA-99').status).toBe('unknown-operator')
    expect(personaById('PERSONA-16')?.primaryHref).toBe('/continuity')
  })
})
