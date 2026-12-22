import { createHash, randomBytes } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { and, eq, gt, isNull, sql } from 'drizzle-orm'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import {
  prepareExternalProviderAuth, activatePreparedExternalProviderAuth,
  publishPreparedExternalProviderAuth, cancelPreparedExternalProviderAuth,
  type PreparedExternalProviderAuth,
} from '@nzila/platform-auth'
import { ssoOidcAttempts, ssoProviders, ssoProviderVersions, ssoSessionAuthorizations } from '@/db/schema/sso-scim-schema'
import { decryptSecret, encryptSecret } from '@/lib/encryption'
import { withSystemContext, type RLSTx } from '@/lib/db/with-rls-context'
import { persistAtomicAudit } from '@/lib/audit/atomic-audit'
import { getActiveSystemDb } from '@/db/system-context-storage'
import { getActiveTenantDb } from '@/db/tenant-context-storage'
import { logger } from '@/lib/logger'
import { discoverOidcIssuer, exchangeOidcToken } from './oidc-transport'
import { fenceSsoProvider, requireCurrentSsoSessionAuthority, requireCurrentSsoTransaction } from './provider-current'
import { registerUeSsoSessionAuthority } from './provider-session-authority'

const ATTEMPT_TTL_MS = 10 * 60_000
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const opaque = (bytes = 32) => randomBytes(bytes).toString('base64url')
const validReturnPath = (value: string | null | undefined) =>
  typeof value === 'string' && /^\/[A-Za-z0-9/_?&=.-]*$/.test(value) && !value.startsWith('//') ? value : '/dashboard'

type Snapshot = { provider: typeof ssoProviders.$inferSelect; version: typeof ssoProviderVersions.$inferSelect }
function requireAdoptedSnapshot(snapshot: Snapshot) {
  const { provider, version } = snapshot, config = version.configuration as Record<string, unknown>
  if (!provider.enabled || provider.providerType !== 'oidc' || !provider.approvedBy || !provider.approvedAt
      || version.providerId !== provider.id || version.organizationId !== provider.organizationId || version.version !== provider.activeVersion
      || !config || config.providerType !== 'oidc' || config.oidcIssuer !== provider.oidcIssuer
      || config.oidcClientId !== provider.oidcClientId || config.oidcClientSecret !== provider.oidcClientSecret
      || !isDeepStrictEqual(config.oidcScopes ?? [], provider.oidcScopes ?? [])
      || !isDeepStrictEqual(config.requireGroups ?? [], provider.requireGroups ?? [])) throw Error('SSO provider current configuration is unavailable')
}
async function withCurrentProvider<T>(expected: Snapshot, work: (tx: RLSTx) => Promise<T>): Promise<T> {
  return withSystemContext(async tx => {
    await fenceSsoProvider(tx, expected.provider.id)
    await requireCurrentSsoSessionAuthority(tx)
    const [provider] = await tx.select().from(ssoProviders).where(and(eq(ssoProviders.id, expected.provider.id),
      eq(ssoProviders.organizationId, expected.provider.organizationId))).limit(1)
    const [version] = await tx.select().from(ssoProviderVersions).where(and(eq(ssoProviderVersions.providerId, expected.provider.id),
      eq(ssoProviderVersions.organizationId, expected.provider.organizationId), eq(ssoProviderVersions.version, expected.version.version))).limit(1)
    if (!provider || !version || provider.id !== expected.provider.id || provider.organizationId !== expected.provider.organizationId
        || provider.activeVersion !== expected.provider.activeVersion || !isDeepStrictEqual(version.configuration, expected.version.configuration))
      throw Error('SSO provider changed during sign-in')
    requireAdoptedSnapshot({ provider, version })
    return work(tx)
  })
}

function callbackUrl(): string {
  const base = process.env.NEXTAUTH_URL ?? process.env.NEXT_PUBLIC_APP_URL
  if (!base) throw new Error('The canonical application URL is not configured')
  const url = new URL('/api/auth/sso/callback', base)
  if (url.protocol !== 'https:' && url.hostname !== 'localhost') throw new Error('SSO callback requires HTTPS')
  return url.toString()
}

export async function beginOidcSignIn(input: { providerId: string; returnPath?: string | null }): Promise<string> {
  const loaded = await withSystemContext(async (tx) => {
    await fenceSsoProvider(tx, input.providerId)
    await requireCurrentSsoSessionAuthority(tx)
    const [row] = await tx.select().from(ssoProviders).where(and(
      eq(ssoProviders.id, input.providerId),
      eq(ssoProviders.providerType, 'oidc'),
      eq(ssoProviders.enabled, true),
      gt(ssoProviders.activeVersion, 0),
    )).limit(1)
    if (!row) return null
    const [version] = await tx.select().from(ssoProviderVersions).where(and(
      eq(ssoProviderVersions.providerId, row.id),
      eq(ssoProviderVersions.version, row.activeVersion),
      eq(ssoProviderVersions.organizationId, row.organizationId),
    )).limit(1)
    return version ? { provider: row, version } : null
  })
  if (!loaded) throw new Error('SSO provider is unavailable')
  requireAdoptedSnapshot(loaded)
  const provider = loaded.provider
  const configuration = loaded.version.configuration as Record<string, unknown>
  const oidcIssuer = typeof configuration.oidcIssuer === 'string' ? configuration.oidcIssuer : null
  const oidcClientId = typeof configuration.oidcClientId === 'string' ? configuration.oidcClientId : null
  if (!oidcIssuer || !oidcClientId || typeof configuration.oidcClientSecret !== 'string' || !provider.approvedBy || !provider.approvedAt) {
    throw new Error('SSO provider is unavailable')
  }
  const discovery = await discoverOidcIssuer(oidcIssuer)
  const state = opaque()
  const nonce = opaque()
  const verifier = opaque(48)
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  await withSystemContext(async (tx) => {
    await tx.insert(ssoOidcAttempts).values({
      organizationId: provider.organizationId,
      providerId: provider.id,
      providerVersion: provider.activeVersion,
      stateHash: digest(state),
      nonceHash: digest(nonce),
      encryptedNonce: await encryptSecret(nonce),
      encryptedCodeVerifier: await encryptSecret(verifier),
      returnPath: validReturnPath(input.returnPath),
      expiresAt: new Date(Date.now() + ATTEMPT_TTL_MS),
    })
  })
  const authorization = new URL(discovery.authorization_endpoint)
  authorization.searchParams.set('response_type', 'code')
  authorization.searchParams.set('client_id', oidcClientId)
  authorization.searchParams.set('redirect_uri', callbackUrl())
  const scopes = Array.isArray(configuration.oidcScopes) && configuration.oidcScopes.every((scope) => typeof scope === 'string')
    ? configuration.oidcScopes as string[] : ['openid', 'profile', 'email']
  authorization.searchParams.set('scope', scopes.join(' '))
  authorization.searchParams.set('state', state)
  authorization.searchParams.set('nonce', nonce)
  authorization.searchParams.set('code_challenge', challenge)
  authorization.searchParams.set('code_challenge_method', 'S256')
  return authorization.toString()
}

export async function completeOidcSignIn(input: {
  state: string
  code: string
  ipAddress?: string | null
  userAgent?: string | null
}): Promise<{ returnPath: string; requiresMfa: false }> {
  // A nested system callback is a savepoint, not the durable application
  // authorization boundary required before publishing an auth credential.
  if (getActiveSystemDb() || getActiveTenantDb()) throw Error('SSO_TOP_LEVEL_TRANSACTION_REQUIRED')
  registerUeSsoSessionAuthority()
  const claimed = await withSystemContext(async (tx) => {
    await requireCurrentSsoTransaction(tx)
    await requireCurrentSsoSessionAuthority(tx)
    const [attempt] = await tx.update(ssoOidcAttempts).set({ claimedAt: new Date() }).where(and(
      eq(ssoOidcAttempts.stateHash, digest(input.state)),
      isNull(ssoOidcAttempts.claimedAt),
      isNull(ssoOidcAttempts.consumedAt),
      gt(ssoOidcAttempts.expiresAt, new Date()),
    )).returning()
    if (!attempt) throw new Error('SSO attempt is invalid, expired or already used')
    await fenceSsoProvider(tx, attempt.providerId)
    const [provider] = await tx.select().from(ssoProviders).where(and(
      eq(ssoProviders.id, attempt.providerId),
      eq(ssoProviders.organizationId, attempt.organizationId),
      eq(ssoProviders.enabled, true),
      eq(ssoProviders.activeVersion, attempt.providerVersion),
    )).limit(1)
    if (!provider) throw new Error('SSO provider changed during sign-in')
    const [version] = await tx.select().from(ssoProviderVersions).where(and(
      eq(ssoProviderVersions.providerId, provider.id),
      eq(ssoProviderVersions.version, attempt.providerVersion),
      eq(ssoProviderVersions.organizationId, provider.organizationId),
    )).limit(1)
    if (!version) throw new Error('SSO provider version is unavailable')
    requireAdoptedSnapshot({ provider, version })
    return { attempt, provider, version }
  })
  const { attempt, provider, version } = claimed
  const configuration = version.configuration as Record<string, unknown>
  const oidcIssuer = typeof configuration.oidcIssuer === 'string' ? configuration.oidcIssuer : null
  const oidcClientId = typeof configuration.oidcClientId === 'string' ? configuration.oidcClientId : null
  const encryptedClientSecret = typeof configuration.oidcClientSecret === 'string' ? configuration.oidcClientSecret : null
  if (!oidcIssuer || !oidcClientId || !encryptedClientSecret) throw new Error('SSO provider version is incomplete')
  const discovery = await discoverOidcIssuer(oidcIssuer)
  const { tokens, nonce } = await withCurrentProvider(claimed, async () => {
    const verifier = await decryptSecret(attempt.encryptedCodeVerifier)
    const nonce = await decryptSecret(attempt.encryptedNonce)
    if (digest(nonce) !== attempt.nonceHash) throw new Error('SSO nonce record is invalid')
    const secret = await decryptSecret(encryptedClientSecret)
    const tokens = await exchangeOidcToken(oidcIssuer, discovery, new URLSearchParams({
      grant_type: 'authorization_code',
      code: input.code,
      redirect_uri: callbackUrl(),
      client_id: oidcClientId,
      client_secret: secret,
      code_verifier: verifier,
    }))
    return { tokens, nonce }
  })
  const verified = await jwtVerify(tokens.id_token, createRemoteJWKSet(new URL(discovery.jwks_uri)), {
    issuer: discovery.issuer,
    audience: oidcClientId,
    maxTokenAge: '10 minutes',
  })
  if (verified.payload.nonce !== nonce || typeof verified.payload.sub !== 'string') throw new Error('OIDC subject or nonce is invalid')
  const amr = Array.isArray(verified.payload.amr) && verified.payload.amr.every((method): method is string => typeof method === 'string')
    ? verified.payload.amr : []
  const requiredGroups = configuration.requireGroups
  if (requiredGroups !== undefined && requiredGroups !== null && (!Array.isArray(requiredGroups)
      || requiredGroups.some(group => typeof group !== 'string' || !Array.isArray(verified.payload.groups) || !verified.payload.groups.includes(group))))
    throw Error('OIDC identity does not satisfy the adopted group requirement')
  // RFC 8176 method names are case-sensitive. A single OTP or key method is
  // not an assertion that multiple factors were satisfied. No provider-specific
  // ACR equivalence has been adopted by this configuration contract.
  const mfaSatisfied = amr.includes('mfa')
  let prepared: PreparedExternalProviderAuth | undefined
  try {
    // The auth record is committed INACTIVE. The genuine top-level UE COMMIT
    // must retain consumption and its mandatory audit before activation.
    await withCurrentProvider(claimed, async tx => {
      prepared = await prepareExternalProviderAuth({
        provider: `ue-oidc:${provider.id}`,
        providerSubject: `${discovery.issuer}|${verified.payload.sub}`,
        organizationId: provider.organizationId,
        mfaSatisfied,
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
        externalAuthority: { kind: 'union-eyes-oidc-v1', attemptId: attempt.id,
          providerId: provider.id, providerVersion: attempt.providerVersion },
      })
      await tx.update(ssoOidcAttempts).set({ consumedAt: new Date() }).where(eq(ssoOidcAttempts.id, attempt.id))
      await persistAtomicAudit(tx, {
        organizationId: provider.organizationId, userId: prepared.userId,
        action: 'sso.oidc.sign_in_authorized', resourceType: 'sso_providers', resourceId: provider.id,
        details: { providerVersion: attempt.providerVersion, mfaSatisfied,
          publication: 'PENDING', recoveryReference: prepared.recoveryReference },
      })
    })
    const handle = prepared
    if (!handle) throw Error('SSO prepared session is unavailable')
    await withCurrentProvider(claimed, async tx => {
      await activatePreparedExternalProviderAuth(handle)
      await tx.insert(ssoSessionAuthorizations).values({
        sessionId: handle.recoveryReference, attemptId: attempt.id, organizationId: provider.organizationId,
        providerId: provider.id, providerVersion: attempt.providerVersion, userId: handle.userId,
      })
      // Activation may wait on the independent auth database. Reconfirm that
      // the UE transaction still owns its provider fence before publication.
      await tx.execute(sql`SELECT 1 AS sso_provider_fence_live`)
      await publishPreparedExternalProviderAuth(handle)
    })
    return { returnPath: validReturnPath(attempt.returnPath), requiresMfa: false }
  } catch (error) {
    if (prepared) {
      const handle = prepared, compensationFailures: unknown[] = []
      // A lost final COMMIT acknowledgement might have committed the marker.
      // Deny it independently before compensating the separate auth session.
      try {
        await withSystemContext(tx => tx.update(ssoSessionAuthorizations).set({ revokedAt: sql`statement_timestamp()` })
          .where(and(eq(ssoSessionAuthorizations.sessionId, handle.recoveryReference), isNull(ssoSessionAuthorizations.revokedAt))))
      } catch (failure) { compensationFailures.push(failure) }
      try { await cancelPreparedExternalProviderAuth(handle) }
      catch (failure) { compensationFailures.push(failure) }
      if (compensationFailures.length) {
        // The committed PENDING audit is the durable deny-only recovery
        // anchor. Failure to append this additional observation is explicit;
        // neither log nor audit asserts that cancellation succeeded.
        const recovery = { providerVersion: attempt.providerVersion,
          recoveryReference: prepared.recoveryReference, publication: 'COMPENSATION_REQUIRED' }
        logger.error('SSO exact session compensation required', {
          organizationId: provider.organizationId, userId: prepared.userId, ...recovery,
        })
        const failures = [error, ...compensationFailures]
        try {
          await withSystemContext(tx => persistAtomicAudit(tx, {
            organizationId: provider.organizationId, userId: handle.userId,
            action: 'sso.oidc.sign_in.compensation_required', resourceType: 'sso_providers',
            resourceId: provider.id, details: recovery,
          }, 'failure'))
        } catch (auditError) { failures.push(auditError) }
        throw Object.assign(new AggregateError(failures, 'SSO sign-in requires exact session recovery'), {
          recoveryReference: prepared.recoveryReference,
        })
      }
    }
    throw error
  }
}
