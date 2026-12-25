import { sql } from 'drizzle-orm'
import { authDb, registerExternalProviderSessionAuthority, type ExternalProviderSessionReadback } from '@nzila/platform-auth/auth-execution'

async function requireCurrentUeOidcSession(session: Readonly<ExternalProviderSessionReadback>): Promise<void> {
  // Runs on the current auth lookup transaction, using its real stored row.
  // No independent pool, app-supplied acceptance flag or process-memory cache.
  const rows = await authDb.execute<{ authorized: boolean }>(sql`SELECT user_management.ue_oidc_session_current(${session.sessionId}::uuid) AS authorized`)
  if (rows.length !== 1 || rows[0]?.authorized !== true) throw Error('SSO durable session authority is unavailable')
}

/** Called at node startup and before callback completion. An absent cold-start
 * registration already denies tagged sessions in the shared auth library. */
export function registerUeSsoSessionAuthority(): void {
  registerExternalProviderSessionAuthority('union-eyes-oidc-v1', requireCurrentUeOidcSession)
}
