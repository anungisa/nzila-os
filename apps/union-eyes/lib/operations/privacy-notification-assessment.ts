/** A versioned institutional assessment, adopted through the existing governance instrument workflow. */
import { z } from 'zod'

export const NOTICE_RECIPIENT_KINDS = ['supervisory_authority', 'affected_individuals', 'other_organization'] as const
export const PRIVACY_NOTIFICATION_PREFIX = 'privacy-notification.'
export const privacyNotificationKey = (incidentId: string) => `${PRIVACY_NOTIFICATION_PREFIX}${incidentId}`

export const privacyReviewSchema = z.object({
  reviewerUserId: z.string().trim().min(1).max(255),
  applicableLaw: z.string().trim().min(3).max(500),
  decision: z.enum(['notification_required', 'notification_not_required']),
  evidence: z.string().trim().min(10).max(2000),
}).strict()

export const requiredRecipientSchema = z.object({
  recipientKind: z.enum(NOTICE_RECIPIENT_KINDS),
  recipientScope: z.string().trim().min(3).max(500),
}).strict()

export const recipientObligationKey = (recipient: z.infer<typeof requiredRecipientSchema>) =>
  JSON.stringify([recipient.recipientKind, recipient.recipientScope])

export const privacyNotificationAssessmentSchema = z.object({
  schema: z.literal('ue.privacy-notification.v1'),
  incidentId: z.uuid(),
  /** Exact accountable review to which the independently approved inventory applies. */
  review: privacyReviewSchema,
  requiredRecipients: z.array(requiredRecipientSchema).max(1000),
}).strict().superRefine((assessment, context) => {
  const required = assessment.review.decision === 'notification_required'
  if (required !== (assessment.requiredRecipients.length > 0)) {
    context.addIssue({ code: 'custom', path: ['requiredRecipients'], message: 'A required notification needs a nonempty inventory; a non-required notification needs an empty inventory.' })
  }
  const keys = assessment.requiredRecipients.map(recipientObligationKey)
  if (new Set(keys).size !== keys.length) {
    context.addIssue({ code: 'custom', path: ['requiredRecipients'], message: 'Recipient obligations must be unique by kind and exact approved scope.' })
  }
})
