import { describe, expect, it } from 'vitest'
import { validateEquityNotice, type EquityNoticeInput } from './equity-notice-publication'

const now = new Date('2026-12-24T12:00:00Z')
const input = (patch: Partial<EquityNoticeInput> = {}): EquityNoticeInput => ({
  notice: { en: 'Why we ask, who can read your answer and how long it is kept.', fr: 'Pourquoi nous le demandons, qui peut lire votre réponse et combien de temps elle est gardée.' },
  reviewedBy: 'A Named Reviewer', reviewedAt: '2026-12-01T09:00:00-05:00', retentionDays: 365,
  auditOrganizationId: '7d2b8f3a-61c4-4b1e-9a55-0c5e7a1d2f10', operator: 'operator-1', publish: false, ...patch,
})

describe('equity consent notice publication: what an operator may publish', () => {
  it('accepts reviewed wording in both languages', () => {
    expect(() => validateEquityNotice(input(), now)).not.toThrow()
    expect(() => validateEquityNotice(input({ effectiveFrom: '2027-01-01T00:00:00-05:00' }), now)).not.toThrow()
  })

  it.each<[string, Partial<EquityNoticeInput>]>([
    ['a missing French text', { notice: { en: 'Text', fr: ' ' } }],
    ['the same text twice', { notice: { en: 'Text', fr: 'Text' } }],
    ['a blank left to fill in', { notice: { en: 'Kept for [number] days', fr: 'Gardé 365 jours' } }],
    ['an unfinished note', { notice: { en: 'Text', fr: 'TODO traduire' } }],
    ['no reviewer', { reviewedBy: ' ' }],
    ['a reviewer who is the operator', { reviewedBy: 'Operator-1' }],
    ['a review dated in the future', { reviewedAt: '2026-12-25T09:00:00Z' }],
    ['a review date without its offset', { reviewedAt: '2026-12-01T09:00:00' }],
    ['no retention', { retentionDays: Number.NaN }],
    ['a retention beyond ten years', { retentionDays: 3651 }],
    ['a start in the past', { effectiveFrom: '2026-12-01T09:00:00Z' }],
    ['no organization for the audit record', { auditOrganizationId: 'platform' }],
  ])('refuses %s', (_name, patch) => {
    expect(() => validateEquityNotice(input(patch), now)).toThrow(expect.objectContaining({ code: 'INVALID_INPUT' }))
  })
})
