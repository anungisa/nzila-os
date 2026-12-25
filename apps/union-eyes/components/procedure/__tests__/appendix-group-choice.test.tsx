// @vitest-environment jsdom
/** A case records its bargaining group from the governing register, so a cohort is chosen, never typed from memory. */
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'

const m = vi.hoisted(() => ({ locale: 'en-CA' }))
vi.mock('next-intl', () => ({ useLocale: () => m.locale }))
import { AppendixGroupChoice } from '../appendix-register-fields'

afterEach(cleanup)
const rule = {
  appendixGroups: [{ appendixRef: 'Appendix A', bargainingGroups: ['inside', 'library'] }],
  appendixDecisions: [{ kind: 'cohort', bargainingGroup: 'library', cohort: 'library/before-2010', appendixRef: 'Appendix A', effectiveFrom: '2027-06-01', sourceReference: 'Synthetic letter' }],
} as never
const options = () => screen.getAllByRole('option').map((o) => o.textContent)

it('offers the registered groups and cohorts, and keeps an earlier value that is not registered visible as such', () => {
  m.locale = 'en-CA'
  render(<AppendixGroupChoice rule={rule} label="Bargaining group reference" value="transit" />)
  expect(options()).toEqual(['Choose…', 'transit (not in the appendix register)', 'inside', 'library', 'library/before-2010 (cohort of library)'])
  expect(screen.getByRole('combobox', { name: 'Bargaining group reference' })).toHaveValue('transit')
})

it('says the same in French', () => {
  m.locale = 'fr-CA'
  render(<AppendixGroupChoice rule={rule} label="Unité" value="library" />)
  expect(options()).toEqual(['Choisir…', 'inside', 'library', 'library/before-2010 (cohorte de library)'])
})
