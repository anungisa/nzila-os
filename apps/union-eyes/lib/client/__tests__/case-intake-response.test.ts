import { describe, expect, it } from 'vitest'
import { caseIntakeResponse, evidenceStillSettling, intakeSubmissionKey } from '../case-intake-response'

describe('case intake client contract (CR-14/CR-15)', () => {
  it('reuses the Idempotency-Key for a retry of the same filing and mints a new one for an edited filing', () => {
    const first = intakeSubmissionKey(null, '{"title":"A"}')
    expect(intakeSubmissionKey(first, '{"title":"A"}').key).toBe(first.key)
    expect(intakeSubmissionKey(first, '{"title":"B"}').key).not.toBe(first.key)
  })
  it('treats a committed filing with unsettled evidence as filed, never as a failure to resubmit', () => {
    const pending = caseIntakeResponse.parse({ success: true, claimId: 'c', filing: { state: 'committed' },
      evidence: { state: 'pending', statusUrl: '/api/cases/c/decision-proof', resubmissionRequired: false } })
    expect(evidenceStillSettling(pending)).toBe(true)
    expect(evidenceStillSettling(caseIntakeResponse.parse({ success: true, claimId: 'c', evidence: { state: 'verified' } }))).toBe(false)
    expect(evidenceStillSettling(caseIntakeResponse.parse({ success: true, claimId: 'c' }))).toBe(false)
  })
})
