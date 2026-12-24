import { beforeEach, describe, expect, it } from 'vitest'
import { CIVIC_MESSAGES } from '../lib/messages'
import { listQuestions, methodContract, resetCivicSageRuntime } from '../lib/sage-runtime'

describe('CLEAR interpretation without a score', () => {
  beforeEach(() => {
    resetCivicSageRuntime()
  })

  it('pins the SAGE method contract with clearAddsScore false', () => {
    const contract = methodContract()
    expect(contract.clearAddsScore).toBe(false)
    expect(contract.ocraOwnsRecognitionScore).toBe(true)
    expect(JSON.stringify(contract)).not.toMatch(/"clearScore"/)
  })

  it('keeps fictional CLEAR questions unscored and non-binding', () => {
    const questions = listQuestions()
    expect(questions.length).toBeGreaterThan(0)
    for (const question of questions) {
      expect(question.clearAddsScore).toBe(false)
      expect(question.bindsInstitution).toBe(false)
      expect(question.departmentOwnsConclusion).toBe(true)
      expect(question).not.toHaveProperty('score')
      expect(question).not.toHaveProperty('clearScore')
    }
  })

  it('states the no-score rule in both official languages', () => {
    expect(CIVIC_MESSAGES['en-CA'].noClearScore).toMatch(/no score/i)
    expect(CIVIC_MESSAGES['fr-CA'].noClearScore).toMatch(/aucun score/i)
    expect(CIVIC_MESSAGES['en-CA'].clearAddsScore).toBe('false')
    expect(CIVIC_MESSAGES['fr-CA'].clearAddsScore).toBe('false')
  })
})
