import { sql } from 'drizzle-orm'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { SSO_PROVIDER_CURRENT_CATALOG_QUERY, ssoProviderCurrentAuthorityViolations } from '@/db/auth/sso-provider-current-authority'
import { SSO_SESSION_AUTHORITY_CATALOG_QUERY, ssoSessionAuthorityViolations } from '@/db/auth/sso-session-authority'

export async function requireCurrentSsoSessionAuthority(tx: RLSTx) {
  if (ssoSessionAuthorityViolations(await tx.execute(sql.raw(SSO_SESSION_AUTHORITY_CATALOG_QUERY))).length)
    throw Error('SSO_CURRENT_SESSION_AUTHORITY_REQUIRED')
}

/** A fixed RR snapshot cannot become current by waiting for a lock. Refuse it
 * before any provider read or fence, preserving the caller's isolation level. */
export async function requireCurrentSsoTransaction(tx: RLSTx) {
  const rows = await tx.execute<{ isolation: string }>(sql`SELECT current_setting('transaction_isolation') AS isolation`)
  if (rows.length !== 1 || rows[0].isolation !== 'read committed') throw Error('SSO_CURRENT_READ_COMMITTED_REQUIRED')
  if (ssoProviderCurrentAuthorityViolations(await tx.execute(sql.raw(SSO_PROVIDER_CURRENT_CATALOG_QUERY))).length)
    throw Error('SSO_CURRENT_PHYSICAL_FENCE_REQUIRED')
}
/** For changing a provider: waits for, and then holds off, every sign-in and session check that is using it. */
export async function fenceSsoProvider(tx: RLSTx, providerId: string) {
  await requireCurrentSsoTransaction(tx)
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('ue:sso-provider:'||${providerId}::uuid::text,0))`)
}
/** For using a provider: it cannot change underneath, and colleagues can sign in and work at the same time. A slow
 * identity provider must not refuse everyone else's session check while one person's code is being exchanged. */
export async function useSsoProvider(tx: RLSTx, providerId: string) {
  await requireCurrentSsoTransaction(tx)
  await tx.execute(sql`SELECT pg_advisory_xact_lock_shared(hashtextextended('ue:sso-provider:'||${providerId}::uuid::text,0))`)
}
