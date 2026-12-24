import { createHash } from 'node:crypto'
import { and, eq, gt, sql } from 'drizzle-orm'
import { authDb, withAuthContext, withProviderIdentityAuthContext } from './auth-db'
import { authOrganizationUsers, authUsers, authUserSessions } from '@nzila/db/schema'
import { getOrgAuthPolicy } from './policy/service'
import { clearSessionCookieIfMatches, createInactiveSession, setSessionCookie, type SessionData } from './password/session'
import type { ExternalIdentityBinding } from './authorization-context'
import { externalProviderSessionDeviceInfo, type ExternalProviderSessionAuthorityInput } from './external-session-authority'
import { lockSessionPrincipal } from './session-principal-lock'

/**
 * Server-internal resolver, called only after provider credential verification.
 * The provider namespace and immutable tenant:object subject are never an email.
 */
export async function resolveExternalAuthIdentity(
  provider: string, providerSubject: string,
): Promise<ExternalIdentityBinding | null> {
  return withAuthContext({ phase: 'provider', provider, providerSubject }, async () => {
    const [resolved] = await authDb.execute(sql`SELECT user_management.auth_provider_binding() AS binding`)
    const binding = resolved?.binding as {
      id: string; provider: string; providerSubject: string; platformUserId: string; state: 'active'; verifiedAt: string
    } | null
    if (!binding) return null
    const [principal] = await authDb.execute(sql`SELECT user_id FROM user_management.users
      WHERE user_id=${binding.platformUserId} AND is_active AND lifecycle_state='active'`)
    if (!principal) return null
    return { ...binding, verifiedAt: new Date(binding.verifiedAt),
      principal: { id: binding.platformUserId, state: 'active' } }
  })
}

/**
 * Promote a cryptographically verified provider subject into the ordinary
 * opaque platform session. Email is never a binding key: a live pre-provisioned
 * provider binding and active organization membership are both mandatory.
 */
export interface ExternalProviderAuthInput {
  provider: string
  providerSubject: string
  organizationId: string
  mfaSatisfied: boolean
  ipAddress?: string | null
  userAgent?: string | null
  /** Source-owned durable admission, independently rechecked on each request. */
  externalAuthority?: ExternalProviderSessionAuthorityInput
}

declare const preparedIdentity: unique symbol
declare const completedIdentity: unique symbol
/** Opaque server-memory capability; contains no usable session credential. */
export type PreparedExternalProviderAuth = Readonly<{
  userId: string
  organizationId: string
  /** Exact durable session identifier for deny-only operational recovery. */
  recoveryReference: string
  [preparedIdentity]: true
}>
export type ExternalProviderAuthCompletion = Readonly<{ userId: string; [completedIdentity]: true }>

type VerifiedBinding = { id: string; platformUserId: string; state: 'active'; verifiedAt: string }
type PreparedRecord = {
  input: ExternalProviderAuthInput
  binding: VerifiedBinding
  token: string
  session: SessionData
  deadline: number
  state: 'prepared' | 'armed' | 'published' | 'cancelled'
  completion: ExternalProviderAuthCompletion | null
  queue: Promise<void>
}
const preparedSessions = new WeakMap<PreparedExternalProviderAuth, PreparedRecord>()
const PREPARATION_LIFETIME_MS = 5 * 60 * 1000

function recordFor(handle: PreparedExternalProviderAuth): PreparedRecord {
  const record = preparedSessions.get(handle)
  if (!record) throw new Error('Unknown prepared provider session')
  return record
}

function serialized<T>(handle: PreparedExternalProviderAuth, action: (record: PreparedRecord) => Promise<T>): Promise<T> {
  const record = recordFor(handle)
  const pending = record.queue.then(() => action(record))
  record.queue = pending.then(() => undefined, () => undefined)
  return pending
}

function requireUnexpired(record: PreparedRecord): void {
  if (Date.now() >= record.deadline || Date.now() >= record.session.expiresAt.getTime())
    throw new Error('Prepared provider session expired')
}

async function requireLivePrincipal(input: ExternalProviderAuthInput, userId: string): Promise<void> {
  const [principal] = await authDb.select({
    active: authUsers.isActive, lifecycle: authUsers.lifecycleState, localMfa: authUsers.twoFactorEnabled,
  }).from(authUsers).where(eq(authUsers.userId, userId)).limit(1)
  if (!principal?.active || principal.lifecycle !== 'active') throw new Error('User account is not active')
  const [membership] = await authDb.select({ role: authOrganizationUsers.role }).from(authOrganizationUsers).where(and(
    eq(authOrganizationUsers.userId, userId), eq(authOrganizationUsers.organizationId, input.organizationId),
    eq(authOrganizationUsers.isActive, true),
  )).limit(1)
  if (!membership) throw new Error('Active organization membership is required')
  const policy = await getOrgAuthPolicy(input.organizationId)
  if (!policy.allowSso) throw new Error('Organization policy does not allow SSO')
  if ((principal.localMfa || policy.mfaRequiredForRoles.includes(membership.role)) && !input.mfaSatisfied)
    throw new Error('The identity provider did not satisfy the required multi-factor policy')
}

async function inLivePreparedIdentity<T>(record: PreparedRecord, action: () => Promise<T>): Promise<T> {
  requireUnexpired(record)
  return withAuthContext({ phase: 'provider', provider: record.input.provider, providerSubject: record.input.providerSubject }, () =>
    withProviderIdentityAuthContext({
      userId: record.binding.platformUserId, bindingId: record.binding.id, verifiedAt: record.binding.verifiedAt,
    }, async () => {
      requireUnexpired(record)
      await requireLivePrincipal(record.input, record.binding.platformUserId)
      return action()
    }))
}

function exactSession(record: PreparedRecord) {
  return and(
    eq(authUserSessions.sessionId, record.session.sessionId), eq(authUserSessions.userId, record.session.userId),
    eq(authUserSessions.organizationId, record.input.organizationId),
    eq(authUserSessions.sessionTokenHash, createHash('sha256').update(record.token).digest('hex')),
    eq(authUserSessions.expiresAt, record.session.expiresAt),
  )
}

/** Stage only. The caller must commit its mandatory application audit before activation. */
export async function prepareExternalProviderAuth(input: ExternalProviderAuthInput): Promise<PreparedExternalProviderAuth> {
  const provider = input.provider.trim().toLowerCase()
  if (provider.startsWith('ue-oidc:') && !input.externalAuthority)
    throw new Error('Union Eyes OIDC requires durable exact session authority')
  if (input.externalAuthority && provider !== `ue-oidc:${input.externalAuthority.providerId.toLowerCase()}`)
    throw new Error('External session authority provider does not match the verified namespace')
  const prepared = await withAuthContext({ phase: 'provider', provider: input.provider, providerSubject: input.providerSubject }, async () => {
    const [resolved] = await authDb.execute(sql`SELECT user_management.auth_provider_binding() AS binding`)
    const binding = resolved?.binding as VerifiedBinding | null
    if (!binding?.id || !binding.platformUserId || !binding.verifiedAt || binding.state !== 'active')
      throw new Error('No verified platform identity binding exists')
    // Retain native timestamp precision; Date normalization loses microseconds.
    if (!Number.isFinite(Date.parse(binding.verifiedAt))) throw new Error('Platform identity verification time is invalid')
    await requireLivePrincipal(input, binding.platformUserId)
    const { token, session } = await createInactiveSession({
      userId: binding.platformUserId,
      organizationId: input.organizationId,
      ipAddress: input.ipAddress ?? undefined,
      userAgent: input.userAgent ?? undefined,
      ...(input.externalAuthority ? { deviceInfo: externalProviderSessionDeviceInfo(input.externalAuthority, {
        ...binding, providerIdentitySha256: createHash('sha256').update(
          Buffer.byteLength(input.provider.trim().toLowerCase(), 'utf8') + ':' + input.provider.trim().toLowerCase() + input.providerSubject,
        ).digest('hex'),
      }) } : {}),
    })
    return { token, session, binding }
  })
  const handle = Object.freeze({ userId: prepared.session.userId, organizationId: input.organizationId,
    recoveryReference: prepared.session.sessionId }) as PreparedExternalProviderAuth
  preparedSessions.set(handle, { ...prepared, input: { ...input }, deadline: Date.now() + PREPARATION_LIFETIME_MS,
    state: 'prepared', completion: null, queue: Promise.resolve() })
  return handle
}

/** Revalidate and arm the exact INACTIVE row; no usable credential is issued. */
export function activatePreparedExternalProviderAuth(handle: PreparedExternalProviderAuth): Promise<void> {
  return serialized(handle, async record => {
    if (record.state !== 'prepared') throw new Error('Provider session is not awaiting activation')
    await inLivePreparedIdentity(record, async () => {
      await lockSessionPrincipal(authDb, record.session.userId)
      const [activated] = await authDb.select({ sessionId: authUserSessions.sessionId }).from(authUserSessions).where(and(
        exactSession(record), eq(authUserSessions.isActive, false), gt(authUserSessions.expiresAt, sql`statement_timestamp()`),
      )).limit(1).for('update')
      if (!activated) throw new Error('Exact prepared provider session is unavailable')
    })
    record.state = 'armed'
  })
}

/** The only completion proof is minted after the real cookie write and auth COMMIT. */
export function publishPreparedExternalProviderAuth(handle: PreparedExternalProviderAuth): Promise<ExternalProviderAuthCompletion> {
  return serialized(handle, async record => {
    if (record.state !== 'armed') throw new Error('Provider session is not awaiting publication')
    await inLivePreparedIdentity(record, async () => {
      await lockSessionPrincipal(authDb, record.session.userId)
      const [active] = await authDb.update(authUserSessions).set({ isActive: true }).where(and(
        exactSession(record), eq(authUserSessions.isActive, false), gt(authUserSessions.expiresAt, sql`statement_timestamp()`),
      )).returning({ sessionId: authUserSessions.sessionId })
      if (!active) throw new Error('Exact active provider session is unavailable')
      await setSessionCookie(record.token, record.session.expiresAt)
    })
    record.completion = Object.freeze({ userId: record.session.userId }) as ExternalProviderAuthCompletion
    record.state = 'published'
    return record.completion
  })
}

/** Source-owned publication state, never a caller-supplied acceptance boolean. */
export function readPublishedExternalProviderAuth(handle: PreparedExternalProviderAuth): ExternalProviderAuthCompletion | null {
  return recordFor(handle).completion
}

/** Deny only this exact prepared session, even if the provider or account was revoked. */
export function cancelPreparedExternalProviderAuth(handle: PreparedExternalProviderAuth): Promise<void> {
  return serialized(handle, async record => {
    const failures: unknown[] = []
    try {
      await withAuthContext({ phase: 'identity', userId: record.session.userId }, async () => {
        await lockSessionPrincipal(authDb, record.session.userId)
        await authDb.update(authUserSessions).set({ isActive: false }).where(exactSession(record))
      })
      record.state = 'cancelled'
      record.completion = null
    } catch (error) { failures.push(error) }
    try { await clearSessionCookieIfMatches(record.token) } catch (error) { failures.push(error) }
    if (failures.length) throw Object.assign(new AggregateError(failures, 'Exact provider session compensation failed'), {
      recoveryReference: handle.recoveryReference, userId: handle.userId, organizationId: handle.organizationId,
    })
  })
}

/** Ordinary shared-package callers retain the existing immediate sign-in API. */
export async function completeExternalProviderAuth(input: ExternalProviderAuthInput): Promise<{ userId: string }> {
  if (input.externalAuthority) throw new Error('Durable application authority requires the audited deferred completion flow')
  const handle = await prepareExternalProviderAuth(input)
  try {
    await activatePreparedExternalProviderAuth(handle)
    return await publishPreparedExternalProviderAuth(handle)
  } catch (error) {
    try { await cancelPreparedExternalProviderAuth(handle) }
    catch (compensation) { throw new AggregateError([error, compensation], 'Provider sign-in and compensation failed') }
    throw error
  }
}
