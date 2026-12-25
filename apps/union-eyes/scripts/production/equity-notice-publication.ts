import { sql } from 'drizzle-orm'
import { appendCanonicalAuditLog } from '../../lib/audit/canonical-audit-chain'
import type { BootstrapDb } from './first-admin-bootstrap'

/**
 * Publication of a reviewed equity consent notice.
 *
 * Members are asked nothing about equity until a reviewed notice is in force (app/api/equity/consent/route.ts answers
 * 501). The notice is platform reference data: the application may only read it, so it is published by an operator, from
 * text a named person has reviewed. This tool never writes the text and never marks unreviewed text as reviewed: the
 * reviewer and the date of the review are inputs, and are stored with the version.
 *
 * One transaction under an advisory lock: the version in force ends exactly when the new one starts, so two notices never
 * overlap (the route refuses to ask for consent when they do), and the publication is recorded in the canonical audit chain.
 *
 * Outcomes:
 *   PLANNED             what would be written; nothing changed (the default)
 *   PUBLISHED           the new version was written and the previous one, if any, was ended
 *   ALREADY_PUBLISHED   the version in force, or already scheduled, carries this exact text, review and retention; nothing changed
 *   throws              anything else; nothing changed
 */
export const EQUITY_NOTICE_PURPOSE = 'equity_self_identification'
export const EQUITY_NOTICE_ACTION = 'equity.consent_notice.published'

export interface EquityNoticeInput {
  /** The reviewed wording in both languages a member can read it in. */
  notice: { en: string; fr: string }
  reviewedBy: string
  reviewedAt: string
  retentionDays: number
  /** When the version starts to apply; omit for the moment of publication. */
  effectiveFrom?: string
  /** The organization whose audit chain records the publication (the platform operator's own organization). */
  auditOrganizationId: string
  operator: string
  publish: boolean
}

export class EquityNoticeError extends Error {
  constructor(
    public readonly code: 'INVALID_INPUT' | 'ORGANIZATION_NOT_FOUND' | 'LATER_VERSION_EXISTS',
    message: string,
  ) {
    super(message)
    this.name = 'EquityNoticeError'
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
// Wording still carrying a blank to fill in has not been reviewed as it stands.
const UNFINISHED = /\[[^\]]*\]|\{\{|\bTODO\b|\bTBD\b|lorem ipsum/i
const instant = (value: string) => (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(value) ? Date.parse(value) : Number.NaN)

export function validateEquityNotice(input: EquityNoticeInput, now = new Date()): void {
  const fail = (message: string): never => {
    throw new EquityNoticeError('INVALID_INPUT', message)
  }
  for (const [language, text] of [['English', input.notice?.en], ['French', input.notice?.fr]] as const) {
    if (typeof text !== 'string' || !text.trim()) fail(`the ${language} text is required`)
    else if (UNFINISHED.test(text)) fail(`the ${language} text still has a blank to fill in`)
  }
  if (input.notice.en.trim() === input.notice.fr.trim()) fail('the English and French texts are the same')
  if (!input.reviewedBy?.trim() || input.reviewedBy.length > 255) fail('the name of the reviewer is required (at most 255 characters)')
  if (!input.operator?.trim() || input.operator.length > 200) fail('operator identity is required')
  if (input.reviewedBy.trim().toLowerCase() === input.operator.trim().toLowerCase()) fail('the reviewer and the operator must be different people')
  const reviewed = instant(input.reviewedAt)
  if (Number.isNaN(reviewed)) fail('reviewedAt must be a date and time with its offset')
  if (reviewed > now.getTime()) fail('reviewedAt is in the future')
  if (!Number.isInteger(input.retentionDays) || input.retentionDays < 1 || input.retentionDays > 3650) fail('retentionDays must be a whole number from 1 to 3650')
  if (input.effectiveFrom !== undefined) {
    const effective = instant(input.effectiveFrom)
    if (Number.isNaN(effective)) fail('effectiveFrom must be a date and time with its offset')
    // A notice cannot have applied to agreements given before it was published.
    if (effective < now.getTime()) fail('effectiveFrom is in the past; omit it to publish now')
  }
  if (!UUID.test(input.auditOrganizationId ?? '')) fail('auditOrganizationId must be a UUID')
}

const rows = <T>(result: unknown) => result as T[]

export async function publishEquityNotice(db: BootstrapDb, input: EquityNoticeInput) {
  validateEquityNotice(input)
  const notice = { en: input.notice.en.trim(), fr: input.notice.fr.trim() }
  const reviewedBy = input.reviewedBy.trim()
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('ue_equity_consent_notice', 0))`)
    const organization = rows<{ id: string }>(await tx.execute(
      sql`SELECT id::text AS id FROM public.organizations WHERE id = ${input.auditOrganizationId}::uuid`))[0]
    if (!organization) throw new EquityNoticeError('ORGANIZATION_NOT_FOUND', 'The organization that records the publication does not exist')

    const starts = rows<{ at: string }>(await tx.execute(
      sql`SELECT to_char(coalesce(${input.effectiveFrom ?? null}::timestamptz, now()) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at`))[0].at
    const open = rows<{ id: string; version: number; same: boolean; later: boolean }>(await tx.execute(
      sql`SELECT id::text AS id, version,
              (notice = ${JSON.stringify(notice)}::text::jsonb AND reviewed_by = ${reviewedBy}
                AND reviewed_at = ${input.reviewedAt}::timestamptz AND retention_days = ${input.retentionDays}::integer) AS same,
              effective_from >= ${starts}::timestamptz AS later
            FROM public.equity_consent_notice_versions
            WHERE purpose = ${EQUITY_NOTICE_PURPOSE} AND status = 'reviewed' AND (effective_until IS NULL OR effective_until > ${starts}::timestamptz)
            ORDER BY version FOR UPDATE`))
    const published = open.find((row) => row.same)
    if (published) return { result: 'ALREADY_PUBLISHED' as const, noticeVersionId: published.id, version: published.version }
    if (open.some((row) => row.later))
      throw new EquityNoticeError('LATER_VERSION_EXISTS', 'A reviewed notice already starts at or after that moment; choose a later start')

    const version = rows<{ next: number }>(await tx.execute(
      sql`SELECT coalesce(max(version), 0)::integer + 1 AS next FROM public.equity_consent_notice_versions WHERE purpose = ${EQUITY_NOTICE_PURPOSE}`))[0].next
    const plan = { version, effectiveFrom: starts, retentionDays: input.retentionDays, reviewedBy, reviewedAt: input.reviewedAt, ends: open.map((row) => row.version) }
    if (!input.publish) return { result: 'PLANNED' as const, ...plan }

    for (const row of open) {
      await tx.execute(sql`UPDATE public.equity_consent_notice_versions SET effective_until = ${starts}::timestamptz WHERE id = ${row.id}::uuid`)
    }
    const created = rows<{ id: string }>(await tx.execute(
      sql`INSERT INTO public.equity_consent_notice_versions
            (purpose, version, notice, status, reviewed_by, reviewed_at, effective_from, retention_days)
          VALUES (${EQUITY_NOTICE_PURPOSE}, ${version}::integer, ${JSON.stringify(notice)}::text::jsonb, 'reviewed', ${reviewedBy},
            ${input.reviewedAt}::timestamptz, ${starts}::timestamptz, ${input.retentionDays}::integer)
          RETURNING id::text AS id`))[0]
    await appendCanonicalAuditLog(tx as never, {
      organizationId: input.auditOrganizationId,
      action: EQUITY_NOTICE_ACTION,
      resourceType: 'equity_consent_notice_versions',
      resourceId: created.id,
      userId: `operator:${input.operator.trim()}`,
      details: plan,
    })
    return { result: 'PUBLISHED' as const, noticeVersionId: created.id, ...plan }
  })
}
