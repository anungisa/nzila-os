import { recipientObligationKey, type privacyNotificationAssessmentSchema } from './privacy-notification-assessment'
import type { z } from 'zod'

type Assessment = z.infer<typeof privacyNotificationAssessmentSchema> & { instrumentVersionId: string }
type Notice = { id: string; assessment_version_id: string | null; recipient_kind: string; recipient_scope: string;
  approved_at: string | null; approved_by: string | null; prepared_by: string; delivered_at: string | null;
  failed_at: string | null; delivery_method: string | null; delivery_evidence: string | null }

/** Inventory comes from independent adoption, never from the attempts that happen to exist. */
export function reconcilePrivacyNoticeObligations(assessment: Assessment | null, notices: readonly Notice[], verifiedNoticeIds: readonly string[] = []) {
  const unresolvedAttemptIds = notices.filter(n => !n.delivered_at && !n.failed_at).map(n => n.id)
  const obligations = assessment?.requiredRecipients.map(recipient => {
    const attempts = notices.filter(n => n.assessment_version_id === assessment.instrumentVersionId &&
      recipientObligationKey({ recipientKind: n.recipient_kind as typeof recipient.recipientKind, recipientScope: n.recipient_scope }) === recipientObligationKey(recipient))
    const delivered = attempts.filter(n => n.delivered_at && !n.failed_at && n.approved_at && n.approved_by &&
      n.approved_by !== n.prepared_by && n.delivery_method && n.delivery_evidence)
    return { ...recipient, attemptIds: attempts.map(n => n.id), deliveredNoticeIds: delivered.map(n => n.id),
      verifiedNoticeIds: delivered.filter(n=>verifiedNoticeIds.includes(n.id)).map(n=>n.id),
      state: delivered.length ? 'delivery_recorded' as const : attempts.some(n => !n.failed_at) ? 'pending' as const
        : attempts.length ? 'failed' as const : 'missing' as const }
  }) ?? []
  return { assessmentRequired: assessment === null, obligations, unresolvedAttemptIds,
    supersededNoticeIds: notices.filter(n => n.assessment_version_id !== assessment?.instrumentVersionId).map(n => n.id),
    internalClosureEligible: assessment !== null && unresolvedAttemptIds.length === 0 && obligations.every(o => o.state === 'delivery_recorded'),
    closureEligible: assessment !== null && unresolvedAttemptIds.length === 0 && obligations.every(o => o.verifiedNoticeIds.length > 0),
    externalDeliveryVerified: obligations.length > 0 && obligations.every(o => o.verifiedNoticeIds.length > 0) }
}
