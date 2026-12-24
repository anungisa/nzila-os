import { beforeEach, describe, expect, it } from 'vitest'
import { UNCLASSIFIED_INTAKE } from '../lib/classification'
import { personaById } from '../lib/personas'
import {
  evaluateConsequentialAction,
  refuseUnclassified,
  requireMandate,
  requireReadySession,
  visibleSources,
} from '../lib/permissions'
import { listSources, resetCivicSageRuntime } from '../lib/sage-runtime'
import { resolveSession } from '../lib/session'

describe('fail-closed permission states', () => {
  beforeEach(() => {
    resetCivicSageRuntime()
  })

  it('denies a missing or unknown operator', () => {
    expect(requireReadySession(resolveSession(undefined)).allowed).toBe(false)
    expect(requireReadySession(resolveSession('not-a-persona')).allowed).toBe(false)
  })

  it('denies consequential action when mandate is missing', () => {
    const admin = personaById('PERSONA-17')!
    const support = personaById('PERSONA-18')!
    expect(requireMandate(admin).allowed).toBe(false)
    expect(evaluateConsequentialAction(admin, 'ratify').allowed).toBe(false)
    expect(evaluateConsequentialAction(support, 'adopt').allowed).toBe(false)
  })

  it('denies facilitator and system actors', () => {
    expect(evaluateConsequentialAction(personaById('PERSONA-04')!, 'ratify').allowed).toBe(false)
    expect(evaluateConsequentialAction(personaById('PERSONA-19')!, 'adopt').allowed).toBe(false)
  })

  it('allows a mandated sponsor to ratify and refuses unclassified evidence', () => {
    expect(evaluateConsequentialAction(personaById('PERSONA-01')!, 'ratify').allowed).toBe(true)
    expect(refuseUnclassified(UNCLASSIFIED_INTAKE.sensitivity).allowed).toBe(false)
    expect(refuseUnclassified('internal').allowed).toBe(true)
  })

  it('withholds restricted evidence from audit and external reviewers', () => {
    const sources = listSources()
    const auditor = visibleSources(personaById('PERSONA-12')!, sources)
    const sponsor = visibleSources(personaById('PERSONA-01')!, sources)
    expect(auditor.withheld.some((source) => source.sensitivity === 'legal_privilege')).toBe(true)
    expect(auditor.visible.some((source) => source.sensitivity === 'legal_privilege')).toBe(false)
    expect(sponsor.visible.some((source) => source.sourceId === 'SYN-SRC-P01-APPR')).toBe(true)
  })
})
