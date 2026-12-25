/** The assessment of a pilot request is written in English; the French page words every sentence it can say. */
import { describe, expect, it } from 'vitest'
import { buildContinuityReadinessProfile } from '@/lib/institutional-legitimacy'
import { calculateReadinessScore } from '../readiness-assessment'
import { readinessText } from '../readiness-words'
import type { PilotApplicationInput } from '@/types/marketing'

const pick = <T,>(...values: T[]) => values
const list = (count: number, word: string) => Array.from({ length: count }, (_, i) => `${word} ${i}`)

/** Every sentence reached by the answers a person can give on the form. */
function said(): Set<string> {
  const sentences = new Set<string>()
  for (const memberCount of pick(50, 300, 1000, 4000, 8000))
    for (const [currentSystem, challenges] of pick<[string | undefined, string[]]>([undefined, ['Manual tracking']], ['Legacy CRM', ['Manual tracking']], ['Legacy CRM', ['slow']], [undefined, []], ['Legacy CRM', list(9, 'slow')]))
      for (const responses of pick<Record<string, unknown>>(
        { executiveSponsor: true, staffCommitment: 'high', budgetApproved: true, hasITSupport: true, staffTechComfort: 'high', leadershipSupport: 'yes', modules: list(3, 'm') },
        { executiveSponsor: true, leadershipSupport: 'unsure', modules: list(1, 'm') },
        { staffTechComfort: 'low', modules: [] },
      ))
        for (const places of [1, 2, 4])
          for (const goals of pick(['x'], ['Reduce delays', 'b', 'c'], ['a', 'b', 'c'], list(7, 'g'))) {
            const application = { memberCount, currentSystem, challenges, responses, goals, jurisdictions: list(places, 'p'), sectors: list(places, 's') } as unknown as PilotApplicationInput
            const { score: _score, supportLevel: _supportLevel, ...result } = calculateReadinessScore(application)
            const profile = buildContinuityReadinessProfile(application)
            const visit = (value: unknown): void => {
              if (typeof value === 'string') sentences.add(value)
              else if (value && typeof value === 'object') Object.values(value).forEach(visit)
            }
            visit(result)
            visit(profile)
          }
  return sentences
}

describe('the words of the readiness assessment', () => {
  it('has the French of every sentence the assessment can say', () => {
    const sentences = [...said()]
    expect(sentences.length).toBeGreaterThan(70)
    expect(sentences.filter((sentence) => readinessText(sentence, 'fr-CA') === sentence)).toEqual([])
  })

  it('names the level in words in English, and keeps what the person typed', () => {
    expect(readinessText('mostly-ready', 'en-CA')).toBe('Mostly ready')
    expect(readinessText('mostly-ready', 'fr-CA')).toBe('Presque prêt')
    expect(readinessText('Current system noted: Legacy CRM', 'fr-CA')).toBe('Système actuel\u00a0: Legacy CRM')
    expect(readinessText('Scope spans 2 jurisdiction(s) and 3 sector(s).', 'fr-CA')).toBe('Provinces et territoires visés\u00a0: 2; secteurs visés\u00a0: 3.')
  })
})
