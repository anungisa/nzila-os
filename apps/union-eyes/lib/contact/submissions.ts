/**
 * What happens to a public contact message after the visitor is thanked.
 *
 * The message is stored first (app/api/contact/route.ts). Platform staff read it on /dashboard/admin/contact-messages, whether or not a
 * CRM is configured. Where one is, the message is copied to it, and a copy that failed is tried again by the scheduled job. The job also
 * deletes a message once its retention date has passed.
 */
import { and, desc, eq, gte, inArray, lt, lte, ne, or, sql } from 'drizzle-orm'
import { auditLogs } from '@/db/schema/domains/infrastructure/audit'
import { contactSubmissions } from '@/db/schema/domains/communications/contact-submissions'
import { appendCanonicalPlatformAuditLog } from '@/lib/audit/canonical-audit-chain'
import { currentStateContextEnabled } from '@/lib/auth/canonical-bootstrap'
import { withSystemContext, type RLSTx } from '@/lib/db/with-rls-context'
import { logger } from '@/lib/logger'
import { createDeal, crmConfigured, upsertContact } from '@/lib/services/crm-service'

export interface ContactToCopy {
  id: string
  firstName: string
  lastName: string | null
  email: string
  organization: string | null
  role: string | null
  inquiryType: string | null
  message: string | null
  crmContactId?: string | null
}

/** A copy that keeps failing is given up after this many days; the message itself stays readable until its retention date. */
const RETRY_DAYS = 30
/** The request that stored a message copies it itself; the job leaves a young message alone. */
const RETRY_AFTER_MINUTES = 15
const RETRIES_PER_RUN = 20
const DELETIONS_PER_RUN = 1000

/** Copy one stored message to the CRM and record the outcome. The CRM is called outside any database transaction. */
export async function copyToCrm(contact: ContactToCopy): Promise<'recorded' | 'failed'> {
  let crmContactId = contact.crmContactId ?? null
  let crmDealId: string | null = null
  try {
    crmContactId ??= (await upsertContact({
      email: contact.email,
      firstName: contact.firstName,
      lastName: contact.lastName ?? undefined,
      properties: {
        ...(contact.organization ? { company: contact.organization } : {}),
        ...(contact.role ? { jobtitle: contact.role } : {}),
        ...(contact.inquiryType ? { ue_inquiry_type: contact.inquiryType } : {}),
        ue_source: 'union-eyes-contact-form',
      },
    })) ?? null
    if (crmContactId) {
      crmDealId = (await createDeal({
        name: `UE inquiry — ${contact.organization || contact.email}`,
        stage: 'inquiry',
        contactId: crmContactId,
        properties: {
          ue_inquiry_type: contact.inquiryType || 'general',
          ...(contact.message ? { ue_message: contact.message.slice(0, 500) } : {}),
        },
      })) ?? null
    }
  } catch (error) {
    logger.error('contact_form:crm_error', { error: (error as Error).message })
  }
  const crmStatus = crmContactId && crmDealId ? 'recorded' : 'failed'
  if (crmStatus === 'failed') logger.error('contact_form:crm_not_synced', { inquiryType: contact.inquiryType })
  try {
    await withSystemContext((tx) =>
      tx
        .update(contactSubmissions)
        .set({ crmStatus, crmContactId, crmDealId, crmSyncedAt: crmStatus === 'recorded' ? new Date() : null })
        .where(eq(contactSubmissions.id, contact.id)),
    )
  } catch (error) {
    logger.error('contact_form:status_not_saved', { error: (error as Error).message })
  }
  return crmStatus
}

/** One page of messages, newest first. `before` is the last message of the previous page. */
export async function listContactMessages(options: { before?: { receivedAt: Date; id: string }; limit: number }) {
  const { before, limit } = options
  const rows = await withSystemContext((tx) =>
    tx
      .select({
        id: contactSubmissions.id,
        receivedAt: contactSubmissions.receivedAt,
        firstName: contactSubmissions.firstName,
        lastName: contactSubmissions.lastName,
        email: contactSubmissions.email,
        organization: contactSubmissions.organization,
        role: contactSubmissions.role,
        inquiryType: contactSubmissions.inquiryType,
        message: contactSubmissions.message,
        crmStatus: contactSubmissions.crmStatus,
        retainUntil: contactSubmissions.retainUntil,
      })
      .from(contactSubmissions)
      .where(before
        ? or(lt(contactSubmissions.receivedAt, before.receivedAt), and(eq(contactSubmissions.receivedAt, before.receivedAt), lt(contactSubmissions.id, before.id)))
        : undefined)
      .orderBy(desc(contactSubmissions.receivedAt), desc(contactSubmissions.id))
      .limit(limit + 1),
  )
  return { messages: rows.slice(0, limit), more: rows.length > limit }
}

/**
 * The deletion leaves its record in the same transaction: how many messages and which, never whose. The messages belong to the platform,
 * not to an organization, so the record goes to the platform's own part of the ledger.
 */
async function recordDeletions(tx: RLSTx, ids: string[]): Promise<void> {
  const action = 'contact_message.retention_deleted', resourceType = 'contact_submissions'
  const details = { actor: 'system:contact-messages', retentionDateReached: true, count: ids.length, messageIds: ids }
  if (currentStateContextEnabled()) await appendCanonicalPlatformAuditLog(tx, { action, resourceType, userId: null, details })
  else await tx.insert(auditLogs).values({ action, resourceType, severity: 'info', outcome: 'success', metadata: details })
}

/** The scheduled job: delete what is past its retention date, then try again the copies that failed. */
export async function settleContactMessages(): Promise<{ deleted: number; retried: number; recorded: number; crm: 'configured' | 'not_configured' }> {
  const deleted = await withSystemContext(async (tx) => {
    const due = tx
      .select({ id: contactSubmissions.id })
      .from(contactSubmissions)
      .where(lte(contactSubmissions.retainUntil, sql`now()`))
      .orderBy(contactSubmissions.retainUntil)
      .limit(DELETIONS_PER_RUN)
    const gone = await tx.delete(contactSubmissions).where(inArray(contactSubmissions.id, due)).returning({ id: contactSubmissions.id })
    if (gone.length > 0) await recordDeletions(tx, gone.map((message) => message.id))
    return gone.length
  })
  // Without a CRM there is nothing to retry: staff read the message in the application.
  if (!crmConfigured()) return { deleted, retried: 0, recorded: 0, crm: 'not_configured' }
  const waiting = await withSystemContext((tx) =>
    tx
      .select()
      .from(contactSubmissions)
      .where(and(
        ne(contactSubmissions.crmStatus, 'recorded'),
        lte(contactSubmissions.receivedAt, sql`now() - make_interval(mins => ${RETRY_AFTER_MINUTES})`),
        gte(contactSubmissions.receivedAt, sql`now() - make_interval(days => ${RETRY_DAYS})`),
      ))
      .orderBy(contactSubmissions.receivedAt)
      .limit(RETRIES_PER_RUN),
  )
  let recorded = 0
  for (const contact of waiting) if ((await copyToCrm(contact)) === 'recorded') recorded += 1
  return { deleted, retried: waiting.length, recorded, crm: 'configured' }
}
