// @vitest-environment jsdom
/**
 * The proof page says what it shows: its examples are illustrations, in the language of the reader. The old page headed them
 * "Real pilot examples" and drew the bodies in English on the French address.
 */
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as legitimacy from '@/lib/institutional-legitimacy'

// Every tab at once: the page's text is what is judged here, not the tabs.
vi.mock('@/components/ui/tabs', () => {
  const Plain = ({ children }: { children?: ReactNode }) => <div>{children}</div>
  return { Tabs: Plain, TabsList: Plain, TabsTrigger: Plain, TabsContent: Plain }
})
vi.mock('@/components/marketing/MarketingHeroSection', () => ({ MarketingHeroSection: ({ heading, description }: { heading: ReactNode; description: ReactNode }) => <header>{heading}{description}</header> }))

import ProofPage from './page'

afterEach(cleanup)
const open = async (locale: string) => {
  render(await ProofPage({ params: Promise.resolve({ locale }) }))
  return document.body.textContent ?? ''
}

const stringsOf = (value: unknown): string[] => typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(stringsOf) : []

describe('the examples are illustrations', () => {
  it.each([
    ['en-CA', 'Illustrative pilot examples', /simulations, written to illustrate how a pilot could unfold.*do not describe pilots that took place/, /real pilot|real organization|based on real/i],
    ['fr-CA', 'Exemples de pilotes, à titre d’illustration', /simulations, rédigées pour illustrer.*ne décrivent pas des pilotes qui ont eu lieu/, /pilotes réels|organisation réelle|modèles réels/i],
  ])('says so on %s', async (locale, heading, note, claim) => {
    const text = await open(locale)
    expect(screen.getByRole('heading', { name: heading })).toBeInTheDocument()
    expect(text).toMatch(note)
    expect(text).not.toMatch(claim)
  })

  it('labels the simulations in both languages', async () => {
    await open('en-CA')
    expect(screen.getByText('Pilot simulation artifacts')).toBeInTheDocument()
    cleanup()
    await open('fr-CA')
    expect(screen.getByText('Artefacts de simulation pilote')).toBeInTheDocument()
  })
})

describe('the French page is in French', () => {
  const TABLES = [
    'deploymentWalkthrough', 'pilotSimulationArtifacts', 'operationalContinuitySimulationArtifacts', 'executiveScenarioModels', 'deploymentTimelines',
    'organizationalMaturitySnapshots', 'executiveDashboardSignals', 'institutionalBeforeAfterMap', 'institutionalRolloutSimulationFlow',
  ] as const

  it.each(TABLES)('draws the French of %s and none of its English', async (name) => {
    const text = await open('fr-CA')
    const french = stringsOf(legitimacy[name]['fr-CA'])
    expect(french.length).toBe(stringsOf(legitimacy[name]['en-CA']).length)
    expect(french.filter((words) => !text.includes(words))).toEqual([])
    // A one-word heading can be the same in both languages (Coordination).
    expect(stringsOf(legitimacy[name]['en-CA']).filter((words) => words.includes(' ') && text.includes(words))).toEqual([])
  })

  it('keeps its accents', async () => {
    const text = await open('fr-CA')
    expect(text).toContain('ont hérité de griefs')
    expect(text).toContain('sont restés dans les seuils')
    expect(text).toContain('Améliorations organisationnelles')
    expect(text).not.toMatch(/Gerer|Ameliorations|apres\b|Reduction de|Derive de|fragmentee|sont restes/)
  })
})
