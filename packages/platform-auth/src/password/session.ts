/**
 * Session Service — Opaque session tokens with hashed DB storage
 *
 * Flow:
 *   1. Generate a cryptographically random opaque token
 *   2. SHA-256 hash it before storing in `user_sessions.session_token_hash`
 *   3. Set the unhashed token in an HTTP-only, Secure, SameSite=Lax cookie
 *   4. On each request, hash the cookie value and look up the session
 *
 * Shared across all Nzila apps via @nzila/platform-auth/password.
 */
import { randomBytes, createHash } from 'crypto'
import type { db } from '@nzila/db/client'
import { authUserSessions } from '@nzila/db/schema'
import { eq, and, gt, sql } from 'drizzle-orm'
import { cookies } from 'next/headers'
import { authDb, getAuthContext, withAuthContext } from '../auth-db'
import { organizationSessionDenialStatement } from './organization-denial'
import { lockSessionOwner, lockSessionPrincipal } from '../session-principal-lock'
import { isLocalQaRuntime } from '../runtime-identity'
import { requireExternalProviderSessionAuthority } from '../external-session-authority'
import { forgetActorResolutions, resolveActorOnce } from '../actor-resolution'

// ─── Constants ──────────────────────────────────────────────────────────────

/** Cookie name for PG-backed sessions. Shared across all Nzila apps. */
export const SESSION_COOKIE_NAME = 'nzila_session'
const SESSION_TOKEN_BYTES = 32 // 256-bit token
const SESSION_DURATION_MS = 24 * 60 * 60 * 1000 // 24 hours
const SESSION_ACTIVITY_INTERVAL_MS = 60 * 1000

// ─── Token Utilities ────────────────────────────────────────────────────────

/** Generate a cryptographically random opaque session token. */
function generateSessionToken(): string {
  return randomBytes(SESSION_TOKEN_BYTES).toString('base64url')
}

/** SHA-256 hash a token for secure DB storage. */
function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

// ─── Session CRUD ───────────────────────────────────────────────────────────

export interface CreateSessionOptions {
  userId: string
  organizationId?: string | null
  ipAddress?: string | null
  userAgent?: string | null
  deviceInfo?: Record<string, unknown>
}

export interface SessionData {
  sessionId: string
  userId: string
  organizationId: string | null
  expiresAt: Date
}

/**
 * Create a new session and return the raw token (to be set as cookie).
 */
export async function createSession(
  options: CreateSessionOptions,
  dbExecutor: typeof db = authDb,
): Promise<{ token: string; session: SessionData }> {
  return createSessionWithState(options, true, dbExecutor)
}

/** Server-internal SSO staging. An unpublished credential never validates. */
export async function createInactiveSession(
  options: CreateSessionOptions,
  dbExecutor: typeof db = authDb,
): Promise<{ token: string; session: SessionData }> {
  return createSessionWithState(options, false, dbExecutor)
}

async function createSessionWithState(
  options: CreateSessionOptions,
  isActive: boolean,
  dbExecutor: typeof db,
): Promise<{ token: string; session: SessionData }> {
  const token = generateSessionToken()
  const tokenHash = hashToken(token)
  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS)

  const [session] = (await dbExecutor
    .insert(authUserSessions)
    .values({
      userId: options.userId,
      organizationId: options.organizationId ?? null,
      sessionToken: tokenHash, // legacy column, also stores hash for new sessions
      sessionTokenHash: tokenHash,
      ipAddress: options.ipAddress ?? null,
      userAgent: options.userAgent ?? null,
      expiresAt,
      isActive,
      ...(options.deviceInfo ? { deviceInfo: options.deviceInfo } : {}),
    })
    .returning({
      sessionId: authUserSessions.sessionId,
      userId: authUserSessions.userId,
      organizationId: authUserSessions.organizationId,
      expiresAt: authUserSessions.expiresAt,
    })) as [{ sessionId: string; userId: string; organizationId: string | null; expiresAt: Date }]

  return {
    token,
    session: {
      sessionId: session.sessionId,
      userId: session.userId,
      organizationId: session.organizationId,
      expiresAt: session.expiresAt,
    },
  }
}

/**
 * Validate a session token. Returns the session if valid, null otherwise.
 * Also updates `last_used_at`.
 */
export async function validateSession(
  token: string,
  dbExecutor: typeof db = authDb,
): Promise<SessionData | null> {
  const tokenHash = hashToken(token)
  if (dbExecutor === authDb) {
    const validate = () => withAuthContext({ phase: 'lookup', selector: { kind: 'session', tokenHash } }, () =>
      validateSessionWithExecutor(tokenHash, authDb),
    )
    return resolveActorOnce(`session:${tokenHash}`, validate)
  }
  return validateSessionWithExecutor(tokenHash, dbExecutor)
}

/**
 * The activity stamp must never wait. `user_sessions` carries the per-principal case-mail authority lock
 * (ue_lock_queued_mail_authority), so a request that validates its session while its own open transaction already holds that
 * principal's lock (a case intake, for example) would otherwise wait on itself with no way for PostgreSQL to see the cycle.
 * The stamp is informational only; under contention it is skipped and its savepoint rolled back, and validation is unaffected.
 */
async function touchSessionLastUsed(dbExecutor: typeof db, sessionId: string): Promise<void> {
  try {
    await dbExecutor.transaction(async (savepoint) => {
      // postgres.js returns the rows array; PGlite returns { rows }.
      const read = (await savepoint.execute(sql`SELECT current_setting('lock_timeout') AS value`)) as unknown as
        Array<{ value: string }> | { rows: Array<{ value: string }> }
      const [previous] = Array.isArray(read) ? read : read.rows
      await savepoint.execute(sql`SELECT set_config('lock_timeout', '100ms', true)`)
      await savepoint
        .update(authUserSessions)
        .set({ lastUsedAt: new Date() })
        .where(eq(authUserSessions.sessionId, sessionId))
      await savepoint.execute(sql`SELECT set_config('lock_timeout', ${previous?.value ?? '0'}, true)`)
    })
  } catch (error) {
    const code = (error as { code?: unknown; cause?: { code?: unknown } })?.code ??
      (error as { cause?: { code?: unknown } })?.cause?.code
    if (code !== '55P03') throw error
  }
}

async function validateSessionWithExecutor(
  tokenHash: string,
  dbExecutor: typeof db,
): Promise<SessionData | null> {
  const [session] = await dbExecutor
    .select({
      sessionId: authUserSessions.sessionId,
      userId: authUserSessions.userId,
      organizationId: authUserSessions.organizationId,
      expiresAt: authUserSessions.expiresAt,
      isActive: authUserSessions.isActive,
      deviceInfo: authUserSessions.deviceInfo,
      lastUsedAt: authUserSessions.lastUsedAt,
    })
    .from(authUserSessions)
    .where(
      and(
        eq(authUserSessions.sessionTokenHash, tokenHash),
        eq(authUserSessions.isActive, true),
        gt(authUserSessions.expiresAt, new Date()),
      ),
    )
    .limit(1)

  if (!session) return null

  await requireExternalProviderSessionAuthority(session, session.deviceInfo)

  // The stamp is shown to people as "last active"; one write a minute says the same as one per request.
  if (!session.lastUsedAt || Date.now() - new Date(session.lastUsedAt).getTime() >= SESSION_ACTIVITY_INTERVAL_MS)
    await touchSessionLastUsed(dbExecutor, session.sessionId)

  return {
    sessionId: session.sessionId,
    userId: session.userId,
    organizationId: session.organizationId,
    expiresAt: session.expiresAt,
  }
}

/**
 * Invalidate (revoke) a specific session.
 */
export async function revokeSession(
  sessionId: string,
  dbExecutor: typeof db = authDb,
): Promise<void> {
  forgetActorResolutions()
  await lockSessionOwner(dbExecutor, sessionId)
  await dbExecutor
    .update(authUserSessions)
    .set({ isActive: false })
    .where(eq(authUserSessions.sessionId, sessionId))
}

/**
 * Revoke all sessions for a user (e.g. on password change).
 *
 * Accepts an optional db executor override. The default auth-bootstrap
 * executor is used because session revocation can run before a normal
 * tenant/RLS user context exists. Callers that already hold a narrower
 * transaction-scoped executor may pass it explicitly.
 */
export async function revokeAllUserSessions(
  userId: string,
  dbExecutor: typeof db = authDb,
): Promise<void> {
  forgetActorResolutions()
  await lockSessionPrincipal(dbExecutor, userId)
  await dbExecutor
    .update(authUserSessions)
    .set({ isActive: false })
    .where(and(eq(authUserSessions.userId, userId), eq(authUserSessions.isActive, true)))
}

/** Institution-specific revocation retains sessions bound to other organizations and global identity sessions.
 * Uses the same dedicated auth-system gateway; it grants no business-role access to auth storage.
 */
export async function revokeUserOrganizationSessions(userId: string, organizationId: string, dbExecutor: typeof db = authDb): Promise<void> {
  const context = getAuthContext()
  if (!userId || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(organizationId) ||
      context?.phase !== 'system' || context.operation !== 'revoke-sessions' || context.targetUserId !== userId ||
      context.organizationId?.toLowerCase() !== organizationId.toLowerCase())
    throw new Error('Exact organization-bound session revocation context required')
  forgetActorResolutions()
  await lockSessionPrincipal(dbExecutor, userId)
  await dbExecutor.execute(organizationSessionDenialStatement(userId,organizationId.toLowerCase()))
}

/**
 * Rotate session: invalidate old, create new.
 * Use after sensitive actions (password change, privilege escalation).
 */
export async function rotateSession(
  oldSessionId: string,
  options: CreateSessionOptions,
  dbExecutor: typeof db = authDb,
): Promise<{ token: string; session: SessionData }> {
  await revokeSession(oldSessionId, dbExecutor)
  return createSession(options, dbExecutor)
}

export class SessionRebindDenied extends Error {
  constructor() {
    super('Live session authority is required to change organization')
    this.name = 'SessionRebindDenied'
  }
}

/** Caller must hold the validated actor's identity transaction until response preparation completes. */
export async function rebindSessionOrganization(options: {
  userId: string
  organizationId: string
  token: string
}): Promise<{ token: string; session: SessionData }> {
  const context = getAuthContext()
  if (context?.phase !== 'identity' || context.userId !== options.userId)
    throw new Error(
      'Session organization rebinding requires the authenticated identity transaction',
    )
  await lockSessionPrincipal(authDb, options.userId)
  const [previous] = await authDb
    .select({
      sessionId: authUserSessions.sessionId,
      ipAddress: authUserSessions.ipAddress,
      userAgent: authUserSessions.userAgent,
      deviceInfo: authUserSessions.deviceInfo,
    })
    .from(authUserSessions)
    .where(
      and(
        eq(authUserSessions.userId, options.userId),
        eq(authUserSessions.sessionTokenHash, hashToken(options.token)),
        eq(authUserSessions.isActive, true),
        gt(authUserSessions.expiresAt, sql`statement_timestamp()`),
      ),
    )
    .limit(1)
    .for('update')
  if (!previous) throw new SessionRebindDenied()
  // A durable external authorization is bound to one exact session and org.
  // Copying its tag to a rotated session would advertise unusable authority.
  if (previous.deviceInfo && typeof previous.deviceInfo === 'object' &&
      (('purpose' in previous.deviceInfo && previous.deviceInfo.purpose === 'external-provider-session-v1') || Object.hasOwn(previous.deviceInfo, 'externalAuthority')))
    throw new SessionRebindDenied()
  const token = generateSessionToken()
  const tokenHash = hashToken(token)
  const [session] = await authDb
    .insert(authUserSessions)
    .values({
      userId: options.userId,
      organizationId: options.organizationId,
      sessionToken: tokenHash,
      sessionTokenHash: tokenHash,
      ipAddress: previous.ipAddress,
      userAgent: previous.userAgent,
      deviceInfo: previous.deviceInfo,
      createdAt: sql`statement_timestamp()`,
      expiresAt: sql`(SELECT expires_at FROM user_management.user_sessions
      WHERE session_id=${previous.sessionId})`,
      isActive: true,
    })
    .returning({
      sessionId: authUserSessions.sessionId,
      userId: authUserSessions.userId,
      organizationId: authUserSessions.organizationId,
      expiresAt: authUserSessions.expiresAt,
    })
  if (!session) throw new Error('Organization-bound session was not created')
  const [revoked] = await authDb
    .update(authUserSessions)
    .set({ isActive: false })
    .where(
      and(
        eq(authUserSessions.sessionId, previous.sessionId),
        eq(authUserSessions.userId, options.userId),
        eq(authUserSessions.isActive, true),
      ),
    )
    .returning({ sessionId: authUserSessions.sessionId })
  if (!revoked) throw new SessionRebindDenied()
  forgetActorResolutions()
  return { token, session }
}

// ─── Cookie Management ──────────────────────────────────────────────────────

/** Secure in every production build, except the owned local QA runtime (isLocalQaRuntime: QA_TEST_ENV=true, UE_ENVIRONMENT=local and
 * no deployment identity), which serves a production build over plain HTTP on loopback; a Secure cookie would never be sent back there,
 * so its real password/MFA journeys could not hold a session. Every deployed environment keeps Secure. */
export function sessionCookieSecure(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.NODE_ENV === 'production' && !isLocalQaRuntime(env)
}

export function sessionCookieAttributes(expiresAt: Date) {
  return {
    httpOnly: true,
    secure: sessionCookieSecure(),
    sameSite: 'lax' as const,
    expires: expiresAt,
    path: '/',
  }
}

/**
 * Set the session cookie on the response.
 */
export async function setSessionCookie(token: string, expiresAt: Date): Promise<void> {
  forgetActorResolutions()
  const cookieStore = await cookies()
  cookieStore.set(SESSION_COOKIE_NAME, token, sessionCookieAttributes(expiresAt))
}

/**
 * Clear the session cookie.
 */
export async function clearSessionCookie(): Promise<void> {
  forgetActorResolutions()
  const cookieStore = await cookies()
  cookieStore.set(SESSION_COOKIE_NAME, '', {
    httpOnly: true,
    secure: sessionCookieSecure(),
    sameSite: 'lax',
    expires: new Date(0),
    path: '/',
  })
}

/** Compensation must never erase a different, previously established session. */
export async function clearSessionCookieIfMatches(token: string): Promise<void> {
  const cookieStore = await cookies()
  if (cookieStore.get(SESSION_COOKIE_NAME)?.value !== token) return
  forgetActorResolutions()
  cookieStore.set(SESSION_COOKIE_NAME, '', {
    ...sessionCookieAttributes(new Date(0)),
  })
}

/**
 * Read the session token from cookies and validate it.
 * Returns the session data if valid, null otherwise.
 */
export async function getSessionFromCookie(
  dbExecutor: typeof db = authDb,
): Promise<SessionData | null> {
  const cookieStore = await cookies()
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value
  if (!token) return null
  return validateSession(token, dbExecutor)
}

// ─── Cleanup ────────────────────────────────────────────────────────────────

/**
 * Purge expired/inactive sessions older than 7 days.
 * Call from a cron job.
 */
export async function purgeExpiredSessions(): Promise<number> {
  return withAuthContext(
    {
      phase: 'cleanup',
      actorUserId: 'auth-session-retention',
      reason: 'Inactive sessions expired more than seven days',
    },
    purgeExpiredSessionsWithContext,
  )
}

async function purgeExpiredSessionsWithContext(): Promise<number> {
  const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
  const result = await authDb
    .delete(authUserSessions)
    .where(
      and(
        eq(authUserSessions.isActive, false),
        sql`${authUserSessions.expiresAt} < ${cutoff.toISOString()}::timestamptz`,
      ),
    )
    .returning({ sessionId: authUserSessions.sessionId })
  return result.length
}
