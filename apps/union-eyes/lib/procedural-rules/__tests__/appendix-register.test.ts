/** REP-19: each bargaining group maps to its appendix, and dated option and cohort decisions change which rules govern from their date only. */
import { describe, expect, it } from 'vitest'
import { RuleSetDraftInputSchema } from '../definition-schema'
import { applicabilityProblems, appendixOn, registeredReferences, registerProblems } from '../appendix-register'
import { selectRuleSet } from '../selection'
import type { AppendixDecision, RuleSet } from '../types'
import { matterA, regimeA } from './synthetic-regimes'

const EDITION = { agreementId: 'aaaaaaaa-0000-4000-8000-000000000001', version: 1, documentHash: 'a'.repeat(64) }
const option: AppendixDecision = { kind: 'option', bargainingGroup: 'library', cohort: null, appendixRef: 'Appendix B', effectiveFrom: '2027-06-01', sourceReference: 'Synthetic option vote' }
const cohort: AppendixDecision = { kind: 'cohort', bargainingGroup: 'library', cohort: 'library/before-2010', appendixRef: 'Appendix A', effectiveFrom: '2027-06-01', sourceReference: 'Synthetic grandfather letter' }
const register = {
  appendixGroups: [{ appendixRef: 'Appendix A', bargainingGroups: ['inside', 'library'] }, { appendixRef: 'Appendix B', bargainingGroups: ['outside'] }],
  appendixDecisions: [option, cohort],
}
const ruleSet = (id: string, over: Partial<RuleSet>, groups: string[]): RuleSet =>
  regimeA({ id, key: id, agreementEdition: EDITION as never, ...register, ...over, applicability: { ...regimeA().applicability, bargainingGroups: groups } })
// The library moves to Appendix B on 2027-06-01, except the members hired before 2010. Appendix A's rules end for the library that day.
const rules = [
  ruleSet('a-until-option', { appendixRefs: ['Appendix A'], effectiveTo: '2027-06-01' }, ['inside', 'library', 'library/before-2010']),
  ruleSet('a-from-option', { appendixRefs: ['Appendix A'], effectiveFrom: '2027-06-01' }, ['inside', 'library/before-2010']),
  ruleSet('b-until-option', { appendixRefs: ['Appendix B'], effectiveTo: '2027-06-01' }, ['outside']),
  ruleSet('b-from-option', { appendixRefs: ['Appendix B'], effectiveFrom: '2027-06-01' }, ['outside', 'library']),
]
const governs = (bargainingGroup: string, day: string) => {
  const r = selectRuleSet(rules, matterA({ bargainingGroup }), day)
  return r.ok ? r.ruleSet.id : r.exception.code
}
const draft = (rs: RuleSet, over: Record<string, unknown> = {}) => ({
  ruleKey: rs.key, sourceId: 'bbbbbbbb-0000-4000-8000-000000000001', origin: 'human_authored', applicability: rs.applicability, effectiveFrom: rs.effectiveFrom, effectiveTo: rs.effectiveTo,
  definition: {
    stages: rs.stages, transitions: rs.transitions, clocks: rs.clocks, requiredDeterminations: [], distinctDecisionMakerPerLevel: false, agreementEdition: EDITION,
    appendixRefs: rs.appendixRefs, appendixGroups: rs.appendixGroups, appendixDecisions: rs.appendixDecisions, ...over,
  },
})
const refusal = (value: unknown) => {
  const parsed = RuleSetDraftInputSchema.safeParse(value)
  return parsed.success ? null : parsed.error.issues.map((i) => i.message).join(' | ')
}

describe('the appendix register of an agreement edition', () => {
  it('selects the rules of the appendix each bargaining group is mapped to', () => {
    expect(governs('inside', '2027-03-01')).toBe('a-until-option')
    expect(governs('outside', '2027-03-01')).toBe('b-until-option')
  })

  it('refuses a bargaining group the register does not map', () => {
    expect(governs('transit', '2027-03-01')).toBe('bargaining_group_not_mapped')
    const r = selectRuleSet(rules, matterA({ bargainingGroup: 'transit' }), '2027-03-01')
    expect(r.considered.filter((c) => c.outcome === 'group_not_mapped')).toHaveLength(2)
    expect(r.ok === false && r.exception.detail).toEqual({ bargainingGroup: 'transit' })
  })

  it('says nothing about the register when the rules are for another employer', () => {
    const r = selectRuleSet(rules, matterA({ bargainingGroup: 'transit', employerId: 'employer-2' }), '2027-03-01')
    expect(r.ok === false && r.exception.code).toBe('no_applicable_rule_set')
  })

  it('an option decision changes the governing appendix from its date and not a day before', () => {
    expect(governs('library', '2027-05-31')).toBe('a-until-option')
    expect(governs('library', '2027-06-01')).toBe('b-from-option')
    expect(governs('inside', '2027-06-01')).toBe('a-from-option')
  })

  it('a cohort decision keeps the cohort where the decision puts it, and before its date the cohort follows its group', () => {
    expect(governs('library/before-2010', '2027-05-31')).toBe('a-until-option')
    expect(governs('library/before-2010', '2027-06-01')).toBe('a-from-option')
    expect(appendixOn(register, 'library/before-2010', '2027-05-31')).toEqual({ appendixRef: 'Appendix A', decision: null })
    expect(appendixOn(register, 'library/before-2010', '2027-06-01')?.decision).toEqual(cohort)
    expect(registeredReferences(register)).toEqual(['inside', 'library', 'outside', 'library/before-2010'])
  })

  it('records on the selection which appendix governs, and by which decision', () => {
    const r = selectRuleSet(rules, matterA({ bargainingGroup: 'library' }), '2027-07-01')
    expect(r.considered.find((c) => c.outcome === 'matched')).toMatchObject({ ruleSetId: 'b-from-option', appendix: { ref: 'Appendix B', decidedBy: 'option', since: '2027-06-01' } })
  })

  it('does not apply a rule set to a group the register places elsewhere, even when its list names the group', () => {
    const stale = ruleSet('a-open-ended', { appendixRefs: ['Appendix A'] }, ['library'])
    expect(selectRuleSet([stale], matterA({ bargainingGroup: 'library' }), '2027-05-31').ok).toBe(true)
    const after = selectRuleSet([stale], matterA({ bargainingGroup: 'library' }), '2027-06-01')
    expect(after.ok === false && after.exception.code).toBe('no_applicable_rule_set')
  })

  it('still needs the group to be recorded', () => {
    const r = selectRuleSet(rules, matterA({ bargainingGroup: null }), '2027-03-01')
    expect(r.ok === false && r.exception.code).toBe('missing_matter_fact')
  })
})

describe('drafting rules under a register', () => {
  it('accepts rule sets whose groups and dates agree with it', () => {
    for (const rs of rules) expect(refusal(draft(rs)), rs.id).toBeNull()
  })

  it('refuses a rule set that keeps a group past the day a decision moves it', () => {
    expect(refusal(draft(ruleSet('late', { appendixRefs: ['Appendix A'] }, ['library'])))).toContain('"library" is governed by "Appendix B" from 2027-06-01')
  })

  it('refuses a group the register does not map, an undefined appendix, and every group at once', () => {
    expect(refusal(draft(ruleSet('x', { appendixRefs: ['Appendix A'], effectiveTo: '2027-06-01' }, ['transit'])))).toContain('does not map "transit"')
    expect(refusal(draft(ruleSet('x', { appendixRefs: ['Appendix C'] }, ['inside'])))).toContain('no appendix "Appendix C"')
    expect(applicabilityProblems({ ...register, appendixRefs: ['Appendix A'] }, '*', '2027-01-01', null)).toEqual(['a rule set with an appendix register lists the bargaining groups it governs'])
  })

  it('refuses a register without its agreement edition, or decisions without a register', () => {
    expect(refusal(draft(rules[0], { agreementEdition: undefined }))).toContain('names the agreement edition')
    expect(refusal(draft(rules[0], { appendixGroups: undefined }))).toContain('need the appendix register')
    expect(refusal(draft(rules[0], { appendixRefs: undefined }))).toContain('states which appendices it encodes')
  })

  it.each([
    ['a group in two appendices', { appendixGroups: [{ appendixRef: 'Appendix A', bargainingGroups: ['inside'] }, { appendixRef: 'Appendix B', bargainingGroups: ['inside'] }], appendixDecisions: undefined }, 'mapped to more than one appendix'],
    ['two decisions for one group on one day', { appendixDecisions: [option, { ...option, appendixRef: 'Appendix A' }] }, 'take effect on 2027-06-01'],
    ['a decision for a group that is not registered', { appendixDecisions: [{ ...option, bargainingGroup: 'transit' }] }, 'which the register does not map'],
    ['an option decision that names a cohort', { appendixDecisions: [{ ...option, cohort: 'some' }] }, 'covers the whole bargaining group'],
    ['a cohort decision without its cohort', { appendixDecisions: [{ ...cohort, cohort: null }] }, 'names its cohort'],
    ['a cohort of two groups', { appendixDecisions: [cohort, { ...cohort, bargainingGroup: 'inside', effectiveFrom: '2027-07-01' }] }, 'belongs to more than one bargaining group'],
  ])('refuses %s', (_name, over, message) => {
    expect(registerProblems({ ...register, appendixRefs: ['Appendix A'], agreementEdition: EDITION, ...over } as never).join(' | ')).toContain(message)
  })
})
