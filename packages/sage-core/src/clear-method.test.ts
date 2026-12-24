import { describe, expect, it } from 'vitest'
import { SageServiceError } from './service-errors'
import { SAGE_FICTIONAL_LABEL, assertNoClearScore } from './institutional-common'
import {
  SAGE_CLEAR_CONFIDENCE_LEVELS,
  SAGE_CLEAR_PILLARS,
  SAGE_CLEAR_RUBRIC_DIMENSIONS,
  SAGE_CLEAR_TIERS,
  SageClearMethodService,
  assertClearCanon,
  clearQuestionHasRequiredFields,
  missingMinimumPackage,
} from './clear-method'

const INST = 'SYN-INST-CLR'
const OWNER = 'SYN-ACT-CLR-OWN'

function actor() {
  return {
    principalId: OWNER,
    institutionId: INST,
    actorKind: 'human' as const,
    institutionPositionId: 'SYN-POS-CLR',
    applicationRoles: ['internal_reviewer'],
    authenticated: true,
    fictional: true as const,
    fictionalLabel: SAGE_FICTIONAL_LABEL,
  }
}

function rubric() {
  return SAGE_CLEAR_RUBRIC_DIMENSIONS.map((dimension) => ({
    dimension,
    note: `Fictional ${dimension} note`,
  }))
}

describe('CLEAR method objects', () => {
  it('preserves the five pillars, four confidence levels, seven rubric dimensions, and four tiers', () => {
    expect([...SAGE_CLEAR_PILLARS]).toEqual([
      'continuity',
      'legitimacy',
      'evidence',
      'accountability',
      'readiness',
    ])
    expect([...SAGE_CLEAR_CONFIDENCE_LEVELS]).toEqual(['high', 'moderate', 'low', 'insufficient'])
    expect(SAGE_CLEAR_RUBRIC_DIMENSIONS).toHaveLength(7)
    expect([...SAGE_CLEAR_TIERS]).toEqual([1, 2, 3, 4])
  })

  it('opens a fictional CLEAR question without a score, band, or ranking', () => {
    const svc = new SageClearMethodService()
    const question = svc.openQuestion(actor(), {
      questionId: 'SYN-Q-CLR-01',
      institutionId: INST,
      institutionalQuestion: 'Fictional continuity question',
      accountableOwnerId: OWNER,
      tier: 1,
      packageElements: ['institutional_question', 'accountable_owner', 'evidence_source', 'confidence_caveat'],
      createdAt: '2026-04-01T00:00:00Z',
      fictional: true,
      fictionalLabel: 'FICTIONAL',
    })
    expect(clearQuestionHasRequiredFields(question)).toBe(true)
    expect(question.clearAddsScore).toBe(false)
    expect(question.bindsInstitution).toBe(false)
    expect(question.ociOcraOwnsRecognitionScore).toBe(true)
    expect(question.fictionalLabel).toBe('FICTIONAL')
    expect(question).not.toHaveProperty('score')
    expect(question).not.toHaveProperty('band')
    expect(question).not.toHaveProperty('ranking')
  })

  it('E12 / XC-NOSCORE rejects an independent CLEAR score, band, or ranking', () => {
    expect(() => assertNoClearScore({ score: 72 }, 'CLEAR output')).toThrow(SageServiceError)
    expect(() => assertClearCanon({ clearScore: 81 }, 'CLEAR output')).toThrow(/score/)
    expect(() => assertClearCanon({ band: 'mature' }, 'CLEAR output')).toThrow(SageServiceError)
    expect(() => assertClearCanon({ ranking: 1 }, 'CLEAR output')).toThrow(SageServiceError)
    expect(() => assertClearCanon({ ocraScore: 64 }, 'CLEAR output')).toThrow(/recognition/)
    expect(() => assertClearCanon({ clearAddsScore: true }, 'CLEAR output')).toThrow(/CLEAR score/)
    const svc = new SageClearMethodService()
    expect(() =>
      svc.openQuestion(actor(), {
        questionId: 'SYN-Q-CLR-SCORE',
        institutionId: INST,
        institutionalQuestion: 'Fictional scored question',
        accountableOwnerId: OWNER,
        tier: 1,
        createdAt: '2026-04-01T00:00:00Z',
        fictional: true,
        fictionalLabel: 'FICTIONAL',
        ...({ score: 90 } as object),
      } as never),
    ).toThrow(SageServiceError)
  })

  it('records pillar findings with the existing confidence rubric and no numeric score', () => {
    const svc = new SageClearMethodService()
    svc.openQuestion(actor(), {
      questionId: 'SYN-Q-CLR-02',
      institutionId: INST,
      institutionalQuestion: 'Fictional evidence question',
      accountableOwnerId: OWNER,
      tier: 2,
      createdAt: '2026-04-01T00:00:00Z',
      fictional: true,
      fictionalLabel: 'FICTIONAL',
    })
    const updated = svc.recordPillarFinding(actor(), {
      questionId: 'SYN-Q-CLR-02',
      pillar: 'evidence',
      statement: 'Fictional records are partial',
      confidence: 'moderate',
      rubric: rubric(),
      uncertainty: 'Single-source; corroboration still needed',
    })
    expect(updated.pillarFindings[0]?.confidence).toBe('moderate')
    expect(updated.pillarFindings[0]?.rubric).toHaveLength(7)
    expect(updated.pillarFindings[0]).not.toHaveProperty('score')
  })

  it('tier determines minimum package and review routing', () => {
    expect(missingMinimumPackage(1, ['institutional_question'])).toContain('accountable_owner')
    expect(missingMinimumPackage(4, [])).toContain('executive_sponsor')
    const svc = new SageClearMethodService()
    const q1 = svc.openQuestion(actor(), {
      questionId: 'SYN-Q-CLR-T1',
      institutionId: INST,
      institutionalQuestion: 'Fictional level 1 question',
      accountableOwnerId: OWNER,
      tier: 1,
      createdAt: '2026-04-01T00:00:00Z',
      fictional: true,
      fictionalLabel: 'FICTIONAL',
    })
    expect(q1.requiredReviewFunctions).toEqual(['owner_review'])
    const q4 = svc.openQuestion(actor(), {
      questionId: 'SYN-Q-CLR-T4',
      institutionId: INST,
      institutionalQuestion: 'Fictional level 4 question',
      accountableOwnerId: OWNER,
      tier: 4,
      createdAt: '2026-04-01T00:00:00Z',
      fictional: true,
      fictionalLabel: 'FICTIONAL',
    })
    expect(q4.requiredReviewFunctions).toContain('executive_sponsor')
    expect(q4.requiredReviewFunctions).toContain('legal')
  })

  it('E11 versions an escalated question, adds independent functions, and denies a premature package', () => {
    const svc = new SageClearMethodService()
    svc.openQuestion(actor(), {
      questionId: 'SYN-Q-CLR-E11',
      institutionId: INST,
      institutionalQuestion: 'Fictional internal process question',
      accountableOwnerId: OWNER,
      tier: 1,
      packageElements: ['institutional_question', 'accountable_owner', 'evidence_source', 'confidence_caveat'],
      createdAt: '2026-04-01T00:00:00Z',
      fictional: true,
      fictionalLabel: 'FICTIONAL',
    })
    const escalated = svc.escalateTier(actor(), {
      questionId: 'SYN-Q-CLR-E11',
      nextTier: 4,
      at: '2026-04-02T00:00:00Z',
    })
    expect(escalated.version).toBe(2)
    expect(escalated.tier).toBe(4)
    expect(escalated.requiredReviewFunctions).toContain('privacy_atip')
    expect(escalated.finalized).toBe(false)
    expect(() => svc.finalizePackage(actor(), 'SYN-Q-CLR-E11')).toThrow(/incomplete/)
  })
})
