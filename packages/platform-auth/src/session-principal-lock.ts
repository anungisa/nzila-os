import { sql } from 'drizzle-orm'
import type { db } from '@nzila/db/client'

type Executor = Pick<typeof db, 'execute'>

/**
 * Every statement that changes an existing session takes the person's authority lock first.
 *
 * The database takes the same lock in a row trigger (ue_lock_queued_mail_authority), which runs only once the session row
 * is locked. A writer holding one row while waiting for the person then deadlocks with a writer that holds the person and
 * needs that row: signing out everywhere against the end of any request that opened a bridge session. PostgreSQL would
 * cancel one of them, and it could be the revocation. The lock ends with the transaction, and the trigger's own request
 * for it is then already satisfied.
 */
export async function lockSessionPrincipal(executor: Executor, userId: string): Promise<void> {
  await executor.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('ue.case-mail.principal:'||${userId}::text,0))`)
}

/** As above when only the session is known. An unknown session locks nobody. */
export async function lockSessionOwner(executor: Executor, sessionId: string): Promise<void> {
  await executor.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('ue.case-mail.principal:'||user_id,0))
    FROM user_management.user_sessions WHERE session_id=${sessionId}`)
}
