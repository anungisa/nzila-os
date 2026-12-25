import { and, desc, eq, or, sql, type SQL } from 'drizzle-orm'
import { messages, messageThreads } from '@/db/schema/messages-schema'
import { inAppNotifications } from '@/db/schema'
import { persistAtomicAudit } from '@/lib/audit/atomic-audit'
import { messageThreadUrl } from '@/lib/notifications/links'
import { notifyTriagers } from '@/lib/messaging/thread-assignment'
import type { PrivacyResponseRecord, PrivacyThreadBinding } from '@/lib/privacy/request-contract'
import { loadParticipationContext, participationAllows, type ConversationRow } from '@/lib/messaging/conversation-participation'
import { staffMembershipLive } from '@/lib/messaging/staff-liveness'
import { lockPrivacyThread } from '@/lib/messaging/thread-lock'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { bilingualLine, bilingualText } from '@/lib/services/bilingual-notification'

/** Conversation ownership/assignment decides access; a case-role label is not an authority input. */
export interface ConversationActor { userId: string; organizationId: string }

/**
 * Conversation authority. message_threads/messages carry tenant RLS only, so participation is
 * enforced here: a member sees threads they own; staff see threads they are assigned to or own, and only while their
 * stored role still carries a conversation-assignee capacity (re-read in the same transaction on every call). The
 * actor's role label is ignored. An administrator title is not that capacity. Seniority never confers a tenant-wide
 * read of private conversations, and same-organization membership grants nothing. Unassigned threads stay invisible to
 * staff until a triager assigns them (UE-CONV-I-002). The read decision is decide() on the thread relationship.
 *
 * The runtime role holds SELECT and INSERT on messages and SELECT, INSERT and UPDATE on message_threads, where UPDATE
 * is limited by trigger to assignment and lifecycle. Reading never writes; read state is recorded separately by
 * lib/messaging/thread-read-state.
 */
export const MAX_SUBJECT = 200
export const MAX_BODY = 5000
/** One reading of the conversation list, and of one conversation. What does not fit is announced (`more`, `earlier`) and can be asked for. */
export const THREAD_PAGE = 100
export const MESSAGE_PAGE = 200

export function isOpenThread(thread: { status: string; isArchived: boolean | null }): boolean {
  return thread.status === 'open' && !thread.isArchived
}

/** Staff participation is the live stored membership. The actor role label is not consulted. */
export async function staffActing(tx: RLSTx, actor: ConversationActor): Promise<boolean> {
  return staffMembershipLive(tx, actor)
}

async function readableRows<T extends ConversationRow>(tx: RLSTx, actor: ConversationActor, threads: T[]): Promise<T[]> {
  if (threads.length === 0) return []
  const context = await loadParticipationContext(tx, actor)
  return threads.filter((thread) => participationAllows(context, thread, 'message:read'))
}

export function threadReadScope(actor: ConversationActor, staffLive: boolean): SQL {
  const tenant = eq(messageThreads.organizationId, actor.organizationId)
  const own = eq(messageThreads.memberId, actor.userId)
  return and(tenant, staffLive ? or(own, eq(messageThreads.staffId, actor.userId)) : own)!
}

const isMemberOf = (actor: ConversationActor, thread: { memberId: string }) => thread.memberId === actor.userId

export interface ThreadView {
  id: string
  subject: string
  status: string
  isArchived: boolean
  lastMessageAt: string | null
  createdAt: string
  representativeAssigned: boolean
  /** `member` for the conversation's owner, `assignee` for the staff member it is assigned to. */
  viewerRole: 'member' | 'assignee'
  purpose: 'general' | 'privacy_request'
}

export interface MessageView {
  id: string
  fromMe: boolean
  senderKind: 'member' | 'union' | 'system'
  content: string | null
  createdAt: string
  /** Whether the other side has opened the conversation since this message was written. Never says who. */
  readByCounterpart: boolean
}

const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null)

// Written out in full: Drizzle drops the table prefix on single-table selects, which would make `id` bind to `m.id`.
const lastActivity = sql<Date | null>`(select max(m.created_at) from messages m where m.thread_id = message_threads.id)`

// A member's message is read by anyone but the member; the union's message is read by the member.
const readByCounterpart = sql<boolean>`EXISTS (
  SELECT 1 FROM message_thread_reads r JOIN message_threads rt ON rt.id = r.thread_id
  WHERE r.thread_id = messages.thread_id AND r.last_read_at >= messages.created_at
    AND (CASE WHEN messages.sender_id = rt.member_id THEN r.user_id <> rt.member_id ELSE r.user_id = rt.member_id END))`

export async function threadPage(tx: RLSTx, actor: ConversationActor, limit = THREAD_PAGE): Promise<{ threads: ThreadView[]; more: boolean }> {
  const staffLive = await staffActing(tx, actor)
  const found = await tx
    .select({ thread: messageThreads, lastActivity })
    .from(messageThreads)
    .where(threadReadScope(actor, staffLive))
    .orderBy(desc(sql`coalesce(${lastActivity}, ${messageThreads.createdAt})`))
    .limit(limit + 1)
  const threads = found.slice(0, limit)
  const allowed = new Set((await readableRows(tx, actor, threads.map((row) => row.thread))).map((thread) => thread.id))
  const views = threads.filter(({ thread: t }) => allowed.has(t.id)).map(({ thread: t, lastActivity: last }) => ({
    id: t.id,
    subject: t.subject,
    status: t.status,
    isArchived: Boolean(t.isArchived),
    lastMessageAt: iso(last),
    createdAt: iso(t.createdAt)!,
    representativeAssigned: Boolean(t.staffId),
    viewerRole: t.memberId === actor.userId ? 'member' : 'assignee',
    purpose: t.category === 'privacy_request' ? 'privacy_request' as const : 'general' as const,
  } satisfies ThreadView))
  return { threads: views, more: found.length > limit }
}

export async function findReadableThread(tx: RLSTx, actor: ConversationActor, threadId: string) {
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(threadId)) return null
  const staffLive = await staffActing(tx, actor)
  const [thread] = await tx.select().from(messageThreads).where(and(threadReadScope(actor, staffLive), eq(messageThreads.id, threadId))).limit(1)
  if (!thread) return null
  const [allowed] = await readableRows(tx, actor, [thread])
  return allowed ?? null
}

function toView(m: typeof messages.$inferSelect, actor: ConversationActor, read = false): MessageView {
  return {
    id: m.id,
    fromMe: m.senderId === actor.userId,
    // Sender identifiers are never exposed; a member only learns whether the union or they wrote it.
    senderKind: m.messageType === 'system' ? 'system' : m.senderRole === 'member' ? 'member' : 'union',
    content: m.content,
    createdAt: iso(m.createdAt)!,
    readByCounterpart: read,
  }
}

/**
 * The latest messages of one conversation, oldest first; `before` names the earliest message already on screen and answers the
 * ones written before it. `earlier` says that there are more, so a long conversation is never cut short without a word.
 */
export async function messagePage(tx: RLSTx, actor: ConversationActor, threadId: string, before?: string, limit = MESSAGE_PAGE): Promise<{ messages: MessageView[]; earlier: boolean } | null> {
  const thread = await findReadableThread(tx, actor, threadId)
  if (!thread) return null
  // The cursor is compared in the database: a JavaScript date would drop the microseconds the order depends on.
  const older = before
    ? sql`(messages.created_at, messages.id) < (SELECT c.created_at, c.id FROM messages c WHERE c.id = ${before}::uuid AND c.thread_id = ${thread.id}::uuid)`
    : undefined
  const rows = await tx
    .select({ message: messages, read: readByCounterpart })
    .from(messages)
    .where(and(eq(messages.threadId, thread.id), older))
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(limit + 1)
  return { messages: rows.slice(0, limit).reverse().map((r) => toView(r.message, actor, Boolean(r.read))), earlier: rows.length > limit }
}

export async function createMemberThread(tx: RLSTx, actor: ConversationActor, input: { subject: string; body: string; clientRequestId?: string }) {
  return createConversation(tx, actor, input)
}

/** Server-only binding. The general conversation API cannot supply a privacy category or metadata. */
export async function createPrivacyRequestThread(
  tx: RLSTx, actor: ConversationActor,
  input: { subject: string; body: string; clientRequestId: string },
  binding: PrivacyThreadBinding,
) {
  return createConversation(tx, actor, input, binding)
}

async function createConversation(
  tx: RLSTx, actor: ConversationActor,
  input: { subject: string; body: string; clientRequestId?: string },
  privacy?: PrivacyThreadBinding,
) {
  const metadata = input.clientRequestId
    ? JSON.stringify({clientRequestId: input.clientRequestId, operation: privacy ? 'create_privacy_request_thread' : 'create_member_thread', ...(privacy ? {privacyRequest: privacy} : {})})
    : null
  if (metadata) {
    // Serialize only this actor's exact submission. No thread UPDATE privilege
    // or row lock is required, and a concurrent retry sees the committed first
    // transaction before deciding whether to insert.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`messages:create:${actor.organizationId}:${actor.userId}:${input.clientRequestId}`}, 0))`)
    const [existing] = await tx.select({thread: messageThreads}).from(messages)
      .innerJoin(messageThreads, eq(messageThreads.id, messages.threadId))
      .where(and(eq(messageThreads.organizationId, actor.organizationId), eq(messageThreads.memberId, actor.userId),
        eq(messages.senderId, actor.userId), eq(messages.metadata, metadata)))
      .limit(1)
    if (existing) return existing.thread
  }
  const [thread] = await tx
    .insert(messageThreads)
    .values({ subject: input.subject, memberId: actor.userId, organizationId: actor.organizationId, category: privacy ? 'privacy_request' : 'general' })
    .returning()
  await tx.insert(messages).values({
    threadId: thread.id,
    senderId: actor.userId,
    senderRole: 'member',
    content: input.body,
    metadata,
  })
  // The new conversation reaches the authorized queue: every live triager is told, without content.
  await notifyTriagers(tx, actor.organizationId, thread.id, actor.userId)
  // The thread, its first message and the audit commit together.
  await persistAtomicAudit(tx, {
    organizationId: actor.organizationId,
    userId: actor.userId,
    action: 'messages.thread.create',
    resourceType: 'message_threads',
    resourceId: thread.id,
    details: {},
  })
  return thread
}

export type PostResult =
  | { kind: 'not_found' }
  | { kind: 'closed' }
  | { kind: 'ok'; message: MessageView; duplicate: boolean; thread: typeof messageThreads.$inferSelect }

export async function postThreadMessage(
  tx: RLSTx,
  actor: ConversationActor,
  threadId: string,
  input: { body: string; clientRequestId?: string },
  notifyAllowed: (recipientId: string) => Promise<boolean> = async () => true,
  privacyResponse?: PrivacyResponseRecord,
): Promise<PostResult> {
  let thread = await findReadableThread(tx, actor, threadId)
  if (thread?.category === 'privacy_request') {
    await lockPrivacyThread(tx, actor.organizationId, thread.id)
    thread = await findReadableThread(tx, actor, threadId)
  }
  if (!thread) return { kind: 'not_found' }
  if (!isOpenThread(thread)) return { kind: 'closed' }

  const metadata = input.clientRequestId
    ? JSON.stringify({ clientRequestId: input.clientRequestId, ...(privacyResponse ? { privacyResponse } : {}) })
    : null
  if (metadata) {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`messages:reply:${actor.organizationId}:${actor.userId}:${thread.id}:${input.clientRequestId}`}, 0))`)
    const [existing] = await tx
      .select()
      .from(messages)
      .where(and(eq(messages.threadId, thread.id), eq(messages.senderId, actor.userId), eq(messages.metadata, metadata)))
      .limit(1)
    if (existing) return { kind: 'ok', duplicate: true, thread, message: toView(existing, actor) }
  }

  const [row] = await tx
    .insert(messages)
    .values({ threadId: thread.id, senderId: actor.userId, senderRole: isMemberOf(actor, thread) ? 'member' : 'staff', content: input.body, metadata,
      ...(privacyResponse ? { createdAt: sql`clock_timestamp()` } : {}) })
    .returning()
  await persistAtomicAudit(tx, {
    organizationId: actor.organizationId,
    userId: actor.userId,
    action: 'messages.message.create',
    resourceType: 'messages',
    resourceId: row.id,
    details: { threadId: thread.id },
  })

  // The counterpart is told that a message exists, never what it says. Each side is sent to the page it can open.
  const recipient = isMemberOf(actor, thread) ? thread.staffId : thread.memberId
  const recipientIsMember = recipient !== null && recipient === thread.memberId
  if (recipient && recipient !== actor.userId && (await notifyAllowed(recipient))) {
    await tx.insert(inAppNotifications).values({
      userId: recipient,
      organizationId: actor.organizationId,
      title: bilingualLine('New secure message', 'Nouveau message sécurisé'),
      message: bilingualText('You have a new message in a secure conversation.', 'Vous avez un nouveau message dans une conversation sécurisée.'),
      type: 'info',
      actionLabel: bilingualLine('Open conversation', 'Ouvrir la conversation'),
      actionUrl: messageThreadUrl(thread.id, recipientIsMember ? 'member' : 'staff', thread.category === 'privacy_request' ? 'privacy_request' : 'general'),
      data: { event: 'thread_message', threadId: thread.id },
    })
  }
  return { kind: 'ok', duplicate: false, thread, message: toView(row, actor) }
}
