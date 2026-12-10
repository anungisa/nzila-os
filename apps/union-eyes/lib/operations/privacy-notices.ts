/**
 * Notices a privacy incident requires (AFP-10 C2; platform 0128).
 *
 * When the accountable owner's privacy review decides that notification is required, each notice is prepared (recipient kind,
 * the approved recipient scope and a digest of the content that will be sent), approved once by an operational administrator
 * other than its preparer, then delivered with evidence of how and when, or recorded as failed with the reason; where the
 * recipient acknowledges, that is recorded once. The incident closes only when every notice is resolved and each recipient
 * kind noticed has a delivered notice. Every step is a guarded transition with its atomic audit in the same transaction.
 *
 * This is the internal workflow and its evidence. It does not send anything, decide what the law requires, or prove that a
 * notice was legally sufficient: the content digest and delivery evidence are what the organization recorded.
 */
import { createHash } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { persistAtomicAudit } from '@/lib/audit/atomic-audit'
import { requireOperationalAdministrator } from './control-authority'
import { OperationalControlError, type OperationalActor } from './control-contract'

export const NOTICE_RECIPIENT_KINDS = ['supervisory_authority', 'affected_individuals', 'other_organization'] as const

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
const COLUMNS = sql`id::text, incident_id::text, recipient_kind, recipient_scope, content_digest, prepared_by, prepared_at::text, approved_by,
  approved_at::text, delivered_by, delivered_at::text, delivery_method, delivery_evidence, failed_at::text, failure_reason,
  acknowledged_at::text, acknowledgment_evidence`

export function noticeState(n: Pick<NoticeRow, 'approved_at' | 'delivered_at' | 'failed_at' | 'acknowledged_at'>) {
  if (n.failed_at) return 'failed'
  if (n.acknowledged_at) return 'acknowledged'
  if (n.delivered_at) return 'delivered'
  if (n.approved_at) return 'approved'
  return 'prepared'
}

/** Whether the incident's notices allow it to close: at least one, none pending, and a delivered one per recipient kind. */
export async function privacyNoticesResolved(tx: RLSTx, organizationId: string, incidentId: string): Promise<boolean> {
  const notices = rows<NoticeRow>(await tx.execute(sql`SELECT ${COLUMNS} FROM public.ue_privacy_incident_notices
    WHERE organization_id = ${organizationId}::uuid AND incident_id = ${incidentId}::uuid`))
  if (notices.length === 0) return false
  if (notices.some((n) => !n.delivered_at && !n.failed_at)) return false
  const kinds = new Set(notices.map((n) => n.recipient_kind))
  return [...kinds].every((kind) => notices.some((n) => n.recipient_kind === kind && n.delivered_at))
}

async function requirePrivacyIncident(tx: RLSTx, organizationId: string, incidentId: string) {
  const [incident] = rows<{ kind: string; status: string; decision: string | null }>(await tx.execute(sql`
    SELECT kind, status, privacy_review->>'decision' AS decision FROM public.ue_operational_incidents
    WHERE organization_id = ${organizationId}::uuid AND id = ${incidentId}::uuid`))
  if (!incident || incident.kind !== 'privacy') throw new OperationalControlError('not_found')
  return incident
}

export async function listPrivacyNotices(tx: RLSTx, actor: OperationalActor, incidentId: string) {
  await requireOperationalAdministrator(tx, actor)
  await requirePrivacyIncident(tx, actor.organizationId, incidentId)
  const notices = rows<NoticeRow>(await tx.execute(sql`SELECT ${COLUMNS} FROM public.ue_privacy_incident_notices
    WHERE organization_id = ${actor.organizationId}::uuid AND incident_id = ${incidentId}::uuid ORDER BY prepared_at, id`))
  return {
    notices: notices.map((n) => ({ ...n, state: noticeState(n) })),
    closureEligible: await privacyNoticesResolved(tx, actor.organizationId, incidentId),
    externalDeliveryVerified: false,
  }
}

export async function preparePrivacyNotice(tx: RLSTx, actor: OperationalActor, incidentId: string, supplied: z.infer<typeof prepareNoticeInput>) {
  const input = prepareNoticeInput.parse(supplied)
  await requireOperationalAdministrator(tx, actor)
  const incident = await requirePrivacyIncident(tx, actor.organizationId, incidentId)
  if (incident.status === 'closed' || incident.decision !== 'notification_required') throw new OperationalControlError('invalid_transition')
  const digest = createHash('sha256').update(input.content).digest('hex')
  const [notice] = rows<NoticeRow>(await tx.execute(sql`
    INSERT INTO public.ue_privacy_incident_notices (organization_id, incident_id, recipient_kind, recipient_scope, content_digest, prepared_by)
    VALUES (${actor.organizationId}::uuid, ${incidentId}::uuid, ${input.recipientKind}, ${input.recipientScope}, ${digest}, ${actor.userId})
    RETURNING ${COLUMNS}`))
  await persistAtomicAudit(tx, {
    organizationId: actor.organizationId, userId: actor.userId, action: 'privacy.notice.prepared', resourceType: 'ue_privacy_incident_notices',
    resourceId: notice.id, details: { incidentId, recipientKind: input.recipientKind, contentDigest: digest },
  })
  return { ...notice, state: noticeState(notice) }
}

export async function changePrivacyNotice(tx: RLSTx, actor: OperationalActor, incidentId: string, noticeId: string, supplied: z.infer<typeof noticeAction>) {
  const input = noticeAction.parse(supplied)
  await requireOperationalAdministrator(tx, actor)
  await requirePrivacyIncident(tx, actor.organizationId, incidentId)
  const [current] = rows<NoticeRow>(await tx.execute(sql`SELECT ${COLUMNS} FROM public.ue_privacy_incident_notices
    WHERE organization_id = ${actor.organizationId}::uuid AND incident_id = ${incidentId}::uuid AND id = ${noticeId}::uuid FOR UPDATE`))
  if (!current) throw new OperationalControlError('not_found')
  const state = noticeState(current)
  const allowed = { approve: state === 'prepared' && current.prepared_by !== actor.userId, deliver: state === 'approved', fail: state === 'prepared' || state === 'approved', acknowledge: state === 'delivered' }
  if (input.action === 'approve' && current.prepared_by === actor.userId) throw new OperationalControlError('forbidden')
  if (!allowed[input.action]) throw new OperationalControlError('invalid_transition')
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
