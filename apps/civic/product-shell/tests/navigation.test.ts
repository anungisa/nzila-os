import { describe, expect, it } from 'vitest'
import { CIVIC_NAV_IDS, CIVIC_NAV_ITEMS, CIVIC_SHELL_ROUTES, navItemsForPersona } from '../lib/navigation'
import { CIVIC_PERSONA_IDS } from '../lib/personas'

describe('CIVIC product-shell navigation', () => {
  it('exposes the D22 lean navigation set', () => {
    expect(CIVIC_NAV_IDS).toEqual([
      'questions',
      'evidence',
      'reviews',
      'decisions',
      'continuity',
      'reports',
      'settings',
    ])
    expect(CIVIC_NAV_ITEMS.map((item) => item.href)).toEqual([
      '/questions',
      '/evidence',
      '/reviews',
      '/decisions',
      '/continuity',
      '/reports',
      '/settings',
    ])
  })

  it('keeps the same lean navigation for every D10 persona', () => {
    for (const personaId of CIVIC_PERSONA_IDS) {
      expect(navItemsForPersona(personaId)).toHaveLength(7)
    }
  })

  it('covers persona home, onboarding, and configuration/exit routes', () => {
    expect(CIVIC_SHELL_ROUTES).toContain('/')
    expect(CIVIC_SHELL_ROUTES).toContain('/onboarding')
    expect(CIVIC_SHELL_ROUTES).toContain('/home')
    expect(CIVIC_SHELL_ROUTES).toContain('/settings/configuration')
    expect(CIVIC_SHELL_ROUTES).toContain('/settings/portability')
  })
})
