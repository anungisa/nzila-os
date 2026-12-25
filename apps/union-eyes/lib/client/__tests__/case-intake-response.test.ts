import { describe, expect, it } from 'vitest'
import { caseIntakeResponse, evidenceStillSettling } from '../case-intake-response'

describe('case intake client contract (CR-14/CR-15)', () => {
  it('treats a committed filing with unsettled evidence as filed, never as a failure to resubmit', () => {
    const pending = caseIntakeResponse.parse({ success: true, claimId: 'c', filing: { state: 'committed' },
      evidence: { state: 'pending', statusUrl: '/api/cases/c/decision-proof', resubmissionRequired: false } })
    expect(evidenceStillSettling(pending)).toBe(true)
    expect(evidenceStillSettling(caseIntakeResponse.parse({ success: true, claimId: 'c', evidence: { state: 'verified' } }))).toBe(false)
    expect(evidenceStillSettling(caseIntakeResponse.parse({ success: true, claimId: 'c' }))).toBe(false)
  })
})
