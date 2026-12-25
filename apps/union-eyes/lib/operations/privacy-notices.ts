import { readPrivacyDeliveryPlan } from './privacy-delivery-plan'
import { verifyPrivacyDeliveryReceipt, privacyReceiptChronologyValid } from './privacy-notice-delivery-contract'
import { privateGovernanceCurrentIn } from '@/db/auth/private-governance-authority'
import { drizzleExecutor } from '@/lib/authority/store/route-adapter'
/**
 * Notices a privacy incident requires (AFP-10 C2; platform 0128).
 *
 * When the accountable owner's privacy review decides that notification is required, each notice is prepared (recipient kind,
 * the approved recipient scope and a digest of the content that will be sent), approved once by an operational administrator
 * other than its preparer, then delivered with evidence of how and when, or recorded as failed with the reason; where the
 * recipient acknowledges, that is recorded once. An independently adopted assessment establishes the required recipient
 * inventory. The incident closes only when every attempt is resolved and every exact required scope has a delivered notice.
 * Every step is a guarded transition with its atomic audit in the same transaction.
 *
 * This is the internal workflow and its evidence. It does not send anything, decide what the law requires, or prove that a
 * notice was legally sufficient: the content digest and delivery evidence are what the organization recorded.
 */
import { createHash } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { persistAtomicAudit } from '@/lib/audit/atomic-audit'
import { instrumentContentHash } from '@/lib/authority/store/governance-instruments'
import { requireOperationalAdministrator } from './control-authority'
import { OperationalControlError, type OperationalActor } from './control-contract'
import {
  NOTICE_RECIPIENT_KINDS, privacyNotificationAssessmentSchema, privacyNotificationKey, recipientObligationKey,
} from './privacy-notification-assessment'

import { reconcilePrivacyNoticeObligations } from './privacy-notice-reconciliation'

export { NOTICE_RECIPIENT_KINDS } from './privacy-notification-assessment'

export const prepareNoticeInput = z.object({
  recipientKind: z.enum(NOTICE_RECIPIENT_KINDS),
  recipientScope: z.string().trim().min(3).max(500),
  /** The notice text as it will be sent; only its digest is kept here. */
  content: z.string().trim().min(20).max(20000),
}).strict()

export const noticeAction = z.discriminatedUnion('action', [
  z.object({ action: z.literal('approve') }).strict(),
  z.object({ action: z.literal('deliver'), method: z.string().trim().min(3).max(100), evidence: z.string().trim().min(10).max(2000) }).strict(),
  z.object({ action: z.literal('fail'), reason: z.string().trim().min(10).max(2000) }).strict(),
  z.object({ action: z.literal('acknowledge'), evidence: z.string().trim().min(10).max(2000) }).strict(),
])

interface NoticeRow {
  id: string
  incident_id: string
  assessment_version_id: string | null
  recipient_kind: string
  recipient_scope: string
  content_digest: string
  prepared_by: string
  prepared_at: string
  approved_by: string | null
  approved_at: string | null
  delivered_by: string | null
  delivered_at: string | null
  delivery_method: string | null
  delivery_evidence: string | null
  failed_at: string | null
  failure_reason: string | null
  acknowledged_at: string | null
  acknowledgment_evidence: string | null
}

const rows = <T>(value: unknown): T[] => (Array.isArray(value) ? value : (value as { rows: T[] }).rows) as T[]
const COLUMNS = sql`id::text, incident_id::text, assessment_version_id::text, recipient_kind, recipient_scope, content_digest, prepared_by, prepared_at::text, approved_by,
  approved_at::text, delivered_by, delivered_at::text, delivery_method, delivery_evidence, failed_at::text, failure_reason,
  acknowledged_at::text, acknowledgment_evidence`

export function noticeState(n: Pick<NoticeRow, 'approved_at' | 'delivered_at' | 'failed_at' | 'acknowledged_at'>) {
  if (n.failed_at) return 'failed'
  if (n.acknowledged_at) return 'acknowledged'
  if (n.delivered_at) return 'delivered'
  if (n.approved_at) return 'approved'
  return 'prepared'
}

interface PrivacyIncident {
  kind: string
  status: string
  privacy_review: unknown
  decision: string | null
}

async function approvedAssessment(tx: RLSTx, organizationId: string, incidentId: string, incident: PrivacyIncident) {
  const [version] = rows<{
    id: string; version: number; content: unknown; content_sha256: string; authored_by: string; approved_by: string; approved_at: string
  }>(await tx.execute(sql`SELECT id::text, version, content, content_sha256, authored_by, approved_by, approved_at::text
    FROM public.ue_governance_instrument_versions
    WHERE organization_id = ${organizationId}::uuid AND instrument_kind = 'policy'
      AND instrument_key = ${privacyNotificationKey(incidentId)} AND approved_at IS NOT NULL AND approved_at <= statement_timestamp()
      AND version = (SELECT max(v.version) FROM public.ue_governance_instrument_versions v
        WHERE v.organization_id = ${organizationId}::uuid AND v.instrument_kind = 'policy'
          AND v.instrument_key = ${privacyNotificationKey(incidentId)} AND v.approved_at IS NOT NULL)
      AND EXISTS (SELECT 1 FROM public.ue_authority_approval_requests r
        WHERE r.organization_id = ue_governance_instrument_versions.organization_id
          AND r.id = ue_governance_instrument_versions.approval_request_id
          AND r.subject_type = 'instrument_version' AND r.subject_id = ue_governance_instrument_versions.id
          AND r.status = 'satisfied'
          AND EXISTS (SELECT 1 FROM public.ue_authority_approval_decisions d
            WHERE d.organization_id = r.organization_id AND d.approval_request_id = r.id AND d.decision = 'approved'
              AND d.authority_line_user_id = ue_governance_instrument_versions.approved_by
              AND d.approver_user_id <> ue_governance_instrument_versions.authored_by
              AND d.approver_user_id <> ${incident.privacy_review && typeof incident.privacy_review === 'object' ? (incident.privacy_review as { reviewerUserId?: string }).reviewerUserId ?? '' : ''}))
    ORDER BY version DESC LIMIT 1`))
  if (!version || !version.authored_by || !version.approved_by || version.authored_by === version.approved_by
    || !Number.isFinite(Date.parse(version.approved_at))) return null
  const parsed = privacyNotificationAssessmentSchema.safeParse(version.content)
  if (!parsed.success || parsed.data.incidentId !== incidentId || version.approved_by === parsed.data.review.reviewerUserId
    || instrumentContentHash(version.content) !== version.content_sha256
    || instrumentContentHash(parsed.data.review) !== instrumentContentHash(incident.privacy_review)) return null
  if (!(await privateGovernanceCurrentIn(drizzleExecutor(tx), organizationId, privacyNotificationKey(incidentId),
    { id: version.id, contentSha256: version.content_sha256 }, 'current'))) return null
  return { ...parsed.data, instrumentVersionId: version.id, instrumentVersion: version.version, contentDigest: version.content_sha256 }
}

/** Reconcile the independently approved population, never the population implied by notices that happened to be prepared. */
export async function privacyNoticesResolved(tx: RLSTx, organizationId: string, incidentId: string): Promise<boolean> {
  const incident = await requirePrivacyIncident(tx, organizationId, incidentId)
  const assessment = await approvedAssessment(tx, organizationId, incidentId, incident)
  if (!assessment) return false
  const notices = rows<NoticeRow>(await tx.execute(sql`SELECT ${COLUMNS} FROM public.ue_privacy_incident_notices
    WHERE organization_id = ${organizationId}::uuid AND incident_id = ${incidentId}::uuid`))
  const verified = await verifiedPrivacyNoticeIds(tx, { organizationId, userId: (await drizzleExecutor(tx).query<{actor:string}>("SELECT nullif(current_setting('app.current_user_id',true),'') AS actor")).rows[0]?.actor ?? '' }, incidentId, assessment, notices)
  return reconcilePrivacyNoticeObligations(assessment, notices, verified).closureEligible
}

async function requirePrivacyIncident(tx: RLSTx, organizationId: string, incidentId: string) {
  const [incident] = rows<PrivacyIncident>(await tx.execute(sql`
    SELECT kind, status, privacy_review, privacy_review->>'decision' AS decision FROM public.ue_operational_incidents
    WHERE organization_id = ${organizationId}::uuid AND id = ${incidentId}::uuid FOR UPDATE`))
  if (!incident || incident.kind !== 'privacy') throw new OperationalControlError('not_found')
  return incident
}

/** Readback of retained signed receipts; recorded delivery text and approval cannot establish external delivery. */
async function verifiedPrivacyNoticeIds(tx: RLSTx, actor: OperationalActor, incidentId: string, assessment: NonNullable<Awaited<ReturnType<typeof approvedAssessment>>>, notices: NoticeRow[]) {
  const exec = drizzleExecutor(tx)
  if (!(await exec.query<{present:boolean}>("SELECT to_regclass('public.ue_privacy_notice_deliveries') IS NOT NULL AS present")).rows[0]?.present) return []
  const adopted = await readPrivacyDeliveryPlan(exec,actor,incidentId,assessment)
  if (!adopted) return []
  const deliveries = (await exec.query<{notice_id:string;provider_receipt:unknown}>("SELECT notice_id::text,provider_receipt FROM ue_privacy_notice_deliveries WHERE organization_id=$1 AND incident_id=$2 AND plan_version_id=$3 AND status='verified'",[actor.organizationId,incidentId,adopted.version.id])).rows
  return deliveries.filter(delivery=>{
    const notice=notices.find(n=>n.id===delivery.notice_id),route=adopted.plan.routes.find(r=>r.recipientKind===notice?.recipient_kind&&r.recipientScope===notice?.recipient_scope)
    if(!notice||!route)return false
    const receipt=verifyPrivacyDeliveryReceipt(delivery.provider_receipt,{organizationId:actor.organizationId,noticeId:notice.id,assessmentVersionId:assessment.instrumentVersionId,planVersionId:adopted.version.id,providerId:adopted.plan.providerId,recipientId:route.recipientId,contentDigest:notice.content_digest},adopted.plan.publicKeySpki)
    return receipt!==null&&privacyReceiptChronologyValid(receipt,[notice.approved_at,adopted.version.approvedAt])
  }).map(d=>d.notice_id)
}

export async function listPrivacyNotices(tx: RLSTx, actor: OperationalActor, incidentId: string) {
  await requireOperationalAdministrator(tx, actor)
  const incident = await requirePrivacyIncident(tx, actor.organizationId, incidentId)
  const notices = rows<NoticeRow>(await tx.execute(sql`SELECT ${COLUMNS} FROM public.ue_privacy_incident_notices
    WHERE organization_id = ${actor.organizationId}::uuid AND incident_id = ${incidentId}::uuid ORDER BY prepared_at, id`))
  const assessment = await approvedAssessment(tx, actor.organizationId, incidentId, incident)
  return {
    notices: notices.map((n) => ({ ...n, state: noticeState(n) })), assessment,
    ...reconcilePrivacyNoticeObligations(assessment, notices, assessment ? await verifiedPrivacyNoticeIds(tx,actor,incidentId,assessment,notices) : []),
  }
}

export async function preparePrivacyNotice(tx: RLSTx, actor: OperationalActor, incidentId: string, supplied: z.infer<typeof prepareNoticeInput>) {
  const input = prepareNoticeInput.parse(supplied)
  await requireOperationalAdministrator(tx, actor)
  const incident = await requirePrivacyIncident(tx, actor.organizationId, incidentId)
  if (incident.status === 'closed' || incident.decision !== 'notification_required') throw new OperationalControlError('invalid_transition')
  const assessment = await approvedAssessment(tx, actor.organizationId, incidentId, incident)
  if (!assessment) throw new OperationalControlError('privacy_review_required')
  if (!assessment.requiredRecipients.some((recipient) => recipientObligationKey(recipient) === recipientObligationKey(input))) {
    throw new OperationalControlError('invalid_transition')
  }
  const digest = createHash('sha256').update(input.content).digest('hex')
  const [notice] = rows<NoticeRow>(await tx.execute(sql`
    INSERT INTO public.ue_privacy_incident_notices (organization_id, incident_id, assessment_version_id, recipient_kind, recipient_scope, content_digest, prepared_by)
    VALUES (${actor.organizationId}::uuid, ${incidentId}::uuid, ${assessment.instrumentVersionId}::uuid, ${input.recipientKind}, ${input.recipientScope}, ${digest}, ${actor.userId})
    RETURNING ${COLUMNS}`))
  await persistAtomicAudit(tx, {
    organizationId: actor.organizationId, userId: actor.userId, action: 'privacy.notice.prepared', resourceType: 'ue_privacy_incident_notices',
    resourceId: notice.id, details: { incidentId, assessmentVersionId: assessment.instrumentVersionId, assessmentDigest: assessment.contentDigest, recipientKind: input.recipientKind, contentDigest: digest },
  })
  return { ...notice, state: noticeState(notice) }
}

export async function changePrivacyNotice(tx: RLSTx, actor: OperationalActor, incidentId: string, noticeId: string, supplied: z.infer<typeof noticeAction>) {
  const input = noticeAction.parse(supplied)
  await requireOperationalAdministrator(tx, actor)
  const incident = await requirePrivacyIncident(tx, actor.organizationId, incidentId)
  const [current] = rows<NoticeRow>(await tx.execute(sql`SELECT ${COLUMNS} FROM public.ue_privacy_incident_notices
    WHERE organization_id = ${actor.organizationId}::uuid AND incident_id = ${incidentId}::uuid AND id = ${noticeId}::uuid FOR UPDATE`))
  if (!current) throw new OperationalControlError('not_found')
  const state = noticeState(current)
  const allowed = { approve: state === 'prepared' && current.prepared_by !== actor.userId, deliver: state === 'approved', fail: state === 'prepared' || state === 'approved', acknowledge: state === 'delivered' }
  if (input.action === 'approve' && current.prepared_by === actor.userId) throw new OperationalControlError('forbidden')
  if (!allowed[input.action]) throw new OperationalControlError('invalid_transition')
  if (input.action === 'approve' || input.action === 'deliver') {
    const assessment = await approvedAssessment(tx, actor.organizationId, incidentId, incident)
    if (incident.status === 'closed' || !assessment || current.assessment_version_id !== assessment.instrumentVersionId || !assessment.requiredRecipients.some((recipient) =>
      recipient.recipientKind === current.recipient_kind && recipient.recipientScope === current.recipient_scope)) {
      throw new OperationalControlError('privacy_review_required')
    }
  }
  const change =
    input.action === 'approve' ? sql`approved_by = ${actor.userId}, approved_at = clock_timestamp()`
    : input.action === 'deliver' ? sql`delivered_by = ${actor.userId}, delivered_at = clock_timestamp(), delivery_method = ${input.method}, delivery_evidence = ${input.evidence}`
    : input.action === 'fail' ? sql`failed_at = clock_timestamp(), failure_reason = ${input.reason}`
    : sql`acknowledged_at = clock_timestamp(), acknowledgment_evidence = ${input.evidence}`
  const [changed] = rows<NoticeRow>(await tx.execute(sql`UPDATE public.ue_privacy_incident_notices SET ${change}
    WHERE organization_id = ${actor.organizationId}::uuid AND id = ${noticeId}::uuid RETURNING ${COLUMNS}`))
  await persistAtomicAudit(tx, {
    organizationId: actor.organizationId, userId: actor.userId, action: `privacy.notice.${input.action}`, resourceType: 'ue_privacy_incident_notices',
    resourceId: noticeId, details: { incidentId, recipientKind: current.recipient_kind, ...(input.action === 'deliver' ? { method: input.method } : {}) },
  })
  return { ...changed, state: noticeState(changed) }
}
