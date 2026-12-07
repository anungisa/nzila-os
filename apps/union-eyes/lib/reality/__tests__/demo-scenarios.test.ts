import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEMO_REHEARSAL_MATRIX, DEMO_SCENARIOS } from '../demo-scenarios'

const APP = path.resolve(__dirname, '../../..')
// sha256 of the ten frozen script lines (text after "Demo-NN persona: "), joined by newlines, in the approved demo rehearsal script.
const FROZEN_SCRIPTS_SHA256 = 'f8eca8dfb6f79143b3367ac194facaab02ab80bfcddef97f5fdf6ced26c9cb5e'
// Organizations under discussion with the programme: no scenario, and no evidence it binds, may be built on their data.
const PROSPECT = /\b(liuna|ciu|laborers'? international|canadian iron)\b/i

describe('the ten demonstration scenarios (UEQ-UX-05)', () => {
  it('are exactly the ten approved scenarios, in order, with their frozen script text', () => {
    expect(DEMO_SCENARIOS.map((s) => s.id)).toEqual(Array.from({ length: 10 }, (_, i) => `Demo-${String(i + 1).padStart(2, '0')}`))
    const frozen = DEMO_SCENARIOS.map((s) => s.script).join('\n')
    expect(createHash('sha256').update(frozen).digest('hex')).toBe(FROZEN_SCRIPTS_SHA256)
  })

  it('defines each with a persona, starting state, expected outcome, refusal and existing executable evidence', () => {
    for (const scenario of DEMO_SCENARIOS) {
      for (const field of [scenario.persona, scenario.startingState, scenario.expectedOutcome, scenario.negative]) expect(field.length, scenario.id).toBeGreaterThan(5)
      expect(scenario.evidence.length, scenario.id).toBeGreaterThan(0)
      for (const evidence of scenario.evidence) expect(existsSync(path.join(APP, evidence.file)), `${scenario.id}: ${evidence.file}`).toBe(true)
    }
  })

  it('claims no rehearsal: each still needs the bilingual mobile and desktop browser run with receipts', () => {
    expect(DEMO_REHEARSAL_MATRIX.locales).toEqual(['en-CA', 'fr-CA'])
    expect(DEMO_REHEARSAL_MATRIX.viewports.map((v) => v.name)).toEqual(['mobile', 'desktop'])
    for (const scenario of DEMO_SCENARIOS) {
      expect(scenario.rehearsal).toBe('NOT_REHEARSED')
      expect(scenario.residual.some((r) => r.includes('en-CA and fr-CA'))).toBe(true)
    }
  })

  it('depends on no prospect data: neither the scenarios nor the evidence they bind name a prospect organization', () => {
    for (const scenario of DEMO_SCENARIOS) {
      expect(JSON.stringify(scenario), scenario.id).not.toMatch(PROSPECT)
      for (const evidence of scenario.evidence) expect(readFileSync(path.join(APP, evidence.file), 'utf8'), `${scenario.id}: ${evidence.file}`).not.toMatch(PROSPECT)
    }
  })
})
