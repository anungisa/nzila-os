import { describe, expect, it } from 'vitest'
import { privacyNotificationAssessmentSchema, privacyNotificationKey } from '../privacy-notification-assessment'
import { instrumentContentProblem } from '@/lib/governance/instrument-content'
const incidentId = '11111111-1111-4111-8111-111111111111'
const assessment = {
  schema: 'ue.privacy-notification.v1', incidentId,
  review: { reviewerUserId: 'owner', applicableLaw: 'Human reviewed basis', decision: 'notification_required', evidence: 'Retained assessment evidence' },
  requiredRecipients: [{ recipientKind: 'affected_individuals', recipientScope: 'Impacted cohort alpha' }],
}
describe('adopted privacy notification population contract', () => {
  it('requires exact unique obligations while allowing distinct scopes of one kind', () => {
    expect(privacyNotificationAssessmentSchema.safeParse(assessment).success).toBe(true)
    expect(privacyNotificationAssessmentSchema.safeParse({ ...assessment, requiredRecipients: [...assessment.requiredRecipients, ...assessment.requiredRecipients] }).success).toBe(false)
    expect(privacyNotificationAssessmentSchema.safeParse({ ...assessment, requiredRecipients: [...assessment.requiredRecipients, { recipientKind: 'affected_individuals', recipientScope: 'Impacted cohort beta' }] }).success).toBe(true)
  })
  it('requires an explicit population for notification and empty population for a non-required decision', () => {
    expect(privacyNotificationAssessmentSchema.safeParse({ ...assessment, requiredRecipients: [] }).success).toBe(false)
    const notRequired = { ...assessment, review: { ...assessment.review, decision: 'notification_not_required' } }
    expect(privacyNotificationAssessmentSchema.safeParse(notRequired).success).toBe(false)
    expect(privacyNotificationAssessmentSchema.safeParse({ ...notRequired, requiredRecipients: [] }).success).toBe(true)
  })
  it('refuses wrong policy keys, wrong kinds and unreadable content at proposal', () => {
    expect(instrumentContentProblem('policy', privacyNotificationKey(incidentId), assessment)).toBeNull()
    expect(instrumentContentProblem('policy', privacyNotificationKey('22222222-2222-4222-8222-222222222222'), assessment)).not.toBeNull()
    expect(instrumentContentProblem('interpretation', privacyNotificationKey(incidentId), assessment)).not.toBeNull()
    expect(instrumentContentProblem('policy', privacyNotificationKey(incidentId), { ...assessment, requiredRecipients: [] })).not.toBeNull()
  })
})
