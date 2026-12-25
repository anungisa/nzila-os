/** Component authority decisions only. JWT/provider/DB ports are controlled;
 * native current-catalog/lock and actual TLS tests are separate evidence. */
import { createHash } from 'node:crypto'
import { PgDialect } from 'drizzle-orm/pg-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SSO_PROVIDER_CURRENT_BODY } from '@/db/auth/sso-provider-current-authority'
const m = vi.hoisted(() => ({ context: 0, isolation: 'read committed', drift: false,
  activeSystem: false, activeTenant: false, sessionDrift: false, failCommit: 0, events: [] as string[],
  provider: {} as Record<string, unknown>, version: {} as Record<string, unknown>,
  beforeContext: (_index: number) => {}, query: vi.fn(), decrypt: vi.fn(), prepare: vi.fn(), activate: vi.fn(),
  publish: vi.fn(), cancel: vi.fn(), audit: vi.fn(), log: vi.fn(),
  discover: vi.fn(), exchange: vi.fn(), jwt: vi.fn(), consumed: vi.fn() }))
vi.mock('@/db/schema/sso-scim-schema', () => ({
  ssoProviders: { table: 'providers', id: 'id', organizationId: 'organizationId', providerType: 'providerType', enabled: 'enabled', activeVersion: 'activeVersion' },
  ssoProviderVersions: { table: 'versions', providerId: 'providerId', version: 'version', organizationId: 'organizationId' },
  ssoOidcAttempts: { table: 'attempts', id: 'id', stateHash: 'stateHash', claimedAt: 'claimedAt', consumedAt: 'consumedAt', expiresAt: 'expiresAt' },
  ssoSessionAuthorizations: { table: 'completions', sessionId: 'sessionId', revokedAt: 'revokedAt' },
}))
vi.mock('@/lib/db/with-rls-context', () => ({ withSystemContext: async (work: (tx: unknown) => unknown) => {
  const index = ++m.context; m.events.push(`begin:${index}`); m.beforeContext(index)
  const tx = { execute: m.query,
    select: () => ({ from: (table: { table: string }) => ({ where: () => ({ limit: async () =>
      [structuredClone(table.table === 'providers' ? m.provider : m.version)] }) }) }),
    update: () => ({ set: (value: Record<string, unknown>) => ({ where: () => value.consumedAt
      ? Promise.resolve(m.consumed()) : ({ returning: async () => [{ id: 'attempt', providerId: '11111111-1111-4111-8111-111111111111',
        providerVersion: 1, organizationId: '22222222-2222-4222-8222-222222222222', encryptedCodeVerifier: 'verifier', encryptedNonce: 'nonce',
        nonceHash: '78377b525757b494427f89014f97d79928f3938d14eb51e20fb5dec9834eb304', returnPath: '/dashboard' }] }) }) }),
    insert: (table: { table: string }) => ({ values: async () => { if (table.table === 'completions') m.events.push('marker:insert') } }),
  }
  try {
    const result = await work(tx)
    if (m.failCommit === index) throw Error(`CONTROLLED_UE_COMMIT_FAILURE:${index}`)
    m.events.push(`commit:${index}`)
    return result
  } catch (error) { m.events.push(`rollback:${index}`); throw error }
} }))
vi.mock('@/db/system-context-storage', () => ({ getActiveSystemDb: () => m.activeSystem ? {} : undefined }))
vi.mock('@/db/tenant-context-storage', () => ({ getActiveTenantDb: () => m.activeTenant ? {} : undefined }))
vi.mock('@/lib/logger', () => ({ logger: { error: m.log } }))
vi.mock('./provider-session-authority', () => ({ registerUeSsoSessionAuthority: () => {} }))
vi.mock('./provider-current', async importOriginal => ({
  ...await importOriginal<typeof import('./provider-current')>(),
  requireCurrentSsoSessionAuthority: async () => { if (m.sessionDrift) throw Error('SSO_CURRENT_SESSION_AUTHORITY_REQUIRED') },
}))
vi.mock('@/lib/encryption', () => ({ decryptSecret: m.decrypt, encryptSecret: async (value: string) => value }))
vi.mock('@nzila/platform-auth', () => ({ prepareExternalProviderAuth: m.prepare,
  activatePreparedExternalProviderAuth: m.activate, publishPreparedExternalProviderAuth: m.publish,
  cancelPreparedExternalProviderAuth: m.cancel }))
vi.mock('@/lib/audit/atomic-audit', () => ({ persistAtomicAudit: m.audit }))
vi.mock('./oidc-transport', () => ({ discoverOidcIssuer: m.discover, exchangeOidcToken: m.exchange }))
vi.mock('jose', () => ({ createRemoteJWKSet: () => ({}), jwtVerify: m.jwt }))
import { beginOidcSignIn, completeOidcSignIn } from './oidc-runtime'
const sourceId = '11111111-1111-4111-8111-111111111111', org = '22222222-2222-4222-8222-222222222222'
const metadata = { issuer: 'https://issuer.synthetic.example', authorization_endpoint: 'https://issuer.synthetic.example/authorize', token_endpoint: 'https://issuer.synthetic.example/token', jwks_uri: 'https://issuer.synthetic.example/keys' }
const catalog = () => ({ table_owner: 'ue_v2_owner', relkind: 'r', relrowsecurity: true, relforcerowsecurity: true,
  function_owner: 'ue_v2_owner', prosrc: SSO_PROVIDER_CURRENT_BODY, prosecdef: false, provolatile: 'v', proconfig: ['search_path=pg_catalog'],
  privileges: ['ue_v2_owner:EXECUTE:false'], tgname: 'ue_sso_provider_current_change', trigger_type: 27, tgenabled: 'O', tgisinternal: false,
  tgnargs: 0, trigger_columns: '', no_when: true, trigger_constraint: '0', exact_function: true })
beforeEach(() => {
  vi.clearAllMocks(); m.context = 0; m.isolation = 'read committed'; m.drift = false; m.beforeContext = () => {}
  m.activeSystem = false; m.activeTenant = false; m.sessionDrift = false; m.failCommit = 0; m.events = []
  m.provider = { id: sourceId, organizationId: org, providerType: 'oidc', enabled: true, activeVersion: 1,
    approvedBy: 'independent-admin', approvedAt: new Date(), oidcIssuer: metadata.issuer,
    oidcClientId: 'synthetic-client', oidcClientSecret: 'encrypted-secret', oidcScopes: ['openid'], requireGroups: ['adopted-group'] }
  m.version = { providerId: sourceId, organizationId: org, version: 1,
    configuration: { providerType: 'oidc', oidcIssuer: metadata.issuer, oidcClientId: 'synthetic-client', oidcClientSecret: 'encrypted-secret', oidcScopes: ['openid'], requireGroups: ['adopted-group'] } }
  m.query.mockImplementation(async value => {
    const text = new PgDialect().sqlToQuery(value).sql
    if (text.includes("current_setting('transaction_isolation')")) return [{ isolation: m.isolation }]
    if (text.includes('prosrc')) return m.drift ? [] : [catalog()]
    if (text.includes('sso_provider_fence_live')) m.events.push('fence:live')
    return []
  })
  m.decrypt.mockImplementation(async value => value === 'encrypted-secret' ? 'synthetic-secret' : value)
  m.discover.mockResolvedValue(metadata); m.exchange.mockResolvedValue({ id_token: 'synthetic-controlled-token' })
  m.jwt.mockResolvedValue({ payload: { sub: 'immutable-provider-subject', nonce: 'nonce', amr: ['mfa'], groups: ['adopted-group'] } })
  m.prepare.mockImplementation(async () => {
    m.events.push('auth:inactive')
    return Object.freeze({ userId: 'canonical-bound-user', organizationId: org, recoveryReference: 'exact-session-id' })
  })
  m.activate.mockImplementation(async () => { m.events.push('auth:activate') })
  m.publish.mockImplementation(async () => { m.events.push('cookie:publish'); return { userId: 'canonical-bound-user' } })
  m.cancel.mockImplementation(async () => { m.events.push('auth:cancel') })
  m.audit.mockImplementation(async () => { m.events.push('audit:append') })
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://app.synthetic.example')
  vi.stubEnv('NEXTAUTH_URL', 'https://app.synthetic.example')
})
afterEach(() => vi.unstubAllEnvs())
describe('current adopted OIDC configuration boundaries', () => {
  it('checks the actual component provider/version before token I/O and session promotion', async () => {
    // Assert the fixture nonce is independently correct rather than bypassing its check.
    expect(createHash('sha256').update('nonce').digest('hex')).toBe('78377b525757b494427f89014f97d79928f3938d14eb51e20fb5dec9834eb304')
    expect(await completeOidcSignIn({ state: 'state', code: 'code' })).toMatchObject({ returnPath: '/dashboard' })
    expect(m.context).toBe(4); expect(m.exchange).toHaveBeenCalledTimes(1); expect(m.prepare).toHaveBeenCalledTimes(1)
    expect(m.prepare.mock.calls[0][0]).toMatchObject({ organizationId: org, mfaSatisfied: true })
    expect(m.events.slice(m.events.indexOf('auth:inactive'))).toEqual([
      'auth:inactive', 'audit:append', 'commit:3', 'begin:4', 'auth:activate', 'marker:insert', 'fence:live', 'cookie:publish', 'commit:4',
    ])
    expect(m.audit.mock.calls[0][1]).toMatchObject({ action: 'sso.oidc.sign_in_authorized',
      details: { publication: 'PENDING', recoveryReference: 'exact-session-id' } })
  })
  it.each(['repeatable read', 'serializable'])('refuses %s before any provider read or network operation', async isolation => {
    m.isolation = isolation
    await expect(beginOidcSignIn({ providerId: sourceId })).rejects.toThrow('READ_COMMITTED')
    expect(m.discover).not.toHaveBeenCalled(); expect(m.exchange).not.toHaveBeenCalled(); expect(m.prepare).not.toHaveBeenCalled()
    expect(m.query).toHaveBeenCalledTimes(1)
  })
  it('refuses physical fence drift before discovery', async () => {
    m.drift = true
    await expect(beginOidcSignIn({ providerId: sourceId })).rejects.toThrow('PHYSICAL_FENCE')
    expect(m.discover).not.toHaveBeenCalled()
  })
  it('refuses missing or drifted durable session controls before provider I/O', async () => {
    m.sessionDrift = true
    await expect(completeOidcSignIn({ state: 'state', code: 'code' })).rejects.toThrow('SESSION_AUTHORITY_REQUIRED')
    expect(m.discover).not.toHaveBeenCalled(); expect(m.prepare).not.toHaveBeenCalled()
  })
  it.each(['disabled', 'version', 'configuration'] as const)('refuses %s after discovery before credential I/O', async mutation => {
    m.discover.mockImplementation(async () => {
      if (mutation === 'disabled') m.provider.enabled = false
      if (mutation === 'version') m.provider.activeVersion = 2
      if (mutation === 'configuration') (m.version.configuration as Record<string, unknown>).oidcClientId = 'different'
      return metadata
    })
    await expect(completeOidcSignIn({ state: 'state', code: 'code' })).rejects.toThrow()
    expect(m.exchange).not.toHaveBeenCalled(); expect(m.decrypt).not.toHaveBeenCalled(); expect(m.prepare).not.toHaveBeenCalled()
  })
  it.each(['disabled', 'version', 'configuration'] as const)('refuses %s after token verification before session promotion', async mutation => {
    m.jwt.mockImplementation(async () => {
      if (mutation === 'disabled') m.provider.enabled = false
      if (mutation === 'version') m.provider.activeVersion = 2
      if (mutation === 'configuration') (m.version.configuration as Record<string, unknown>).oidcClientId = 'different'
      return { payload: { sub: 'subject', nonce: 'nonce', amr: ['mfa'], groups: ['adopted-group'] } }
    })
    await expect(completeOidcSignIn({ state: 'state', code: 'code' })).rejects.toThrow()
    expect(m.exchange).toHaveBeenCalledTimes(1); expect(m.prepare).not.toHaveBeenCalled(); expect(m.consumed).not.toHaveBeenCalled()
  })
  it('refuses missing adopted group claims before session promotion', async () => {
    m.jwt.mockResolvedValue({ payload: { sub: 'subject', nonce: 'nonce', amr: ['mfa'] } })
    await expect(completeOidcSignIn({ state: 'state', code: 'code' })).rejects.toThrow('group requirement')
    expect(m.prepare).not.toHaveBeenCalled()
  })
  it.each([
    { amr: ['mfa'], expected: true }, { amr: ['pwd', 'mfa'], expected: true },
    { amr: ['otp'], expected: false }, { amr: ['hwk'], expected: false }, { amr: ['swk'], expected: false },
    { amr: ['MFA'], expected: false }, { amr: undefined, expected: false }, { amr: 'mfa', expected: false },
    { amr: [null, 1], expected: false }, { amr: ['mfa', null], expected: false },
  ])('passes only the explicit case-sensitive multi-factor assertion $amr as $expected', async ({ amr, expected }) => {
    m.jwt.mockResolvedValue({ payload: { sub: 'subject', nonce: 'nonce', amr, groups: ['adopted-group'] } })
    await completeOidcSignIn({ state: 'state', code: 'code' })
    expect(m.prepare.mock.calls[0][0].mfaSatisfied).toBe(expected)
  })

  it.each(['system', 'tenant'] as const)('refuses a nested %s transaction before consuming an attempt', async context => {
    m.activeSystem = context === 'system'; m.activeTenant = context === 'tenant'
    await expect(completeOidcSignIn({ state: 'state', code: 'code' })).rejects.toThrow('TOP_LEVEL_TRANSACTION')
    expect(m.context).toBe(0); expect(m.prepare).not.toHaveBeenCalled(); expect(m.exchange).not.toHaveBeenCalled()
  })
  it.each(['audit', 'commit'] as const)('keeps the credential inactive when the mandatory %s fails', async failure => {
    if (failure === 'audit') m.audit.mockRejectedValueOnce(Error('CONTROLLED_MANDATORY_AUDIT_FAILURE'))
    else m.failCommit = 3
    await expect(completeOidcSignIn({ state: 'state', code: 'code' })).rejects.toThrow()
    expect(m.prepare).toHaveBeenCalledTimes(1); expect(m.activate).not.toHaveBeenCalled(); expect(m.publish).not.toHaveBeenCalled()
    expect(m.cancel).toHaveBeenCalledWith(await m.prepare.mock.results[0].value)
    expect(m.events).toContain('rollback:3'); expect(m.events).not.toContain('commit:3')
  })
  it.each(['disabled', 'version', 'configuration'] as const)('cancels inactive preparation when %s changes after the mandatory commit', async mutation => {
    m.beforeContext = index => {
      if (index !== 4) return
      if (mutation === 'disabled') m.provider.enabled = false
      if (mutation === 'version') m.provider.activeVersion = 2
      if (mutation === 'configuration') (m.version.configuration as Record<string, unknown>).oidcClientId = 'different'
    }
    await expect(completeOidcSignIn({ state: 'state', code: 'code' })).rejects.toThrow()
    expect(m.events).toContain('commit:3'); expect(m.cancel).toHaveBeenCalledTimes(1)
    expect(m.activate).not.toHaveBeenCalled(); expect(m.publish).not.toHaveBeenCalled()
  })
  it('refuses a dead provider-fence transaction after auth activation and before publishing the cookie', async () => {
    const query = m.query.getMockImplementation()!
    m.query.mockImplementation(async value => {
      if (new PgDialect().sqlToQuery(value).sql.includes('sso_provider_fence_live')) throw Error('CONTROLLED_FENCE_CONNECTION_LOST')
      return query(value)
    })
    await expect(completeOidcSignIn({ state: 'state', code: 'code' })).rejects.toThrow('FENCE_CONNECTION_LOST')
    expect(m.activate).toHaveBeenCalledTimes(1); expect(m.publish).not.toHaveBeenCalled(); expect(m.cancel).toHaveBeenCalledTimes(1)
  })
  it.each(['publication', 'final-commit'] as const)('compensates a failed %s even after mandatory authorization committed', async failure => {
    if (failure === 'publication') m.publish.mockRejectedValueOnce(Error('CONTROLLED_PARTIAL_PUBLICATION'))
    else m.failCommit = 4
    await expect(completeOidcSignIn({ state: 'state', code: 'code' })).rejects.toThrow()
    expect(m.events).toContain('commit:3'); expect(m.activate).toHaveBeenCalledTimes(1)
    expect(m.publish).toHaveBeenCalledTimes(1); expect(m.cancel).toHaveBeenCalledTimes(1)
  })
  it('records compensation failure without claiming the partial credential was denied', async () => {
    m.publish.mockRejectedValueOnce(Error('CONTROLLED_PARTIAL_PUBLICATION'))
    m.cancel.mockRejectedValueOnce(Error('CONTROLLED_AUTH_DATABASE_UNAVAILABLE'))
    await expect(completeOidcSignIn({ state: 'state', code: 'code' })).rejects.toMatchObject({ recoveryReference: 'exact-session-id' })
    expect(m.audit).toHaveBeenCalledTimes(2)
    expect(m.audit.mock.calls[1][1]).toMatchObject({ action: 'sso.oidc.sign_in.compensation_required',
      details: { publication: 'COMPENSATION_REQUIRED', recoveryReference: 'exact-session-id' } })
    expect(m.log.mock.calls[0][1]).toMatchObject({ recoveryReference: 'exact-session-id', publication: 'COMPENSATION_REQUIRED' })
    expect(JSON.stringify(m.log.mock.calls)).not.toMatch(/synthetic-secret|synthetic-controlled-token|code_verifier/)
  })
  it('surfaces failure of the additional recovery audit instead of inventing a durable receipt', async () => {
    m.publish.mockRejectedValueOnce(Error('CONTROLLED_PARTIAL_PUBLICATION'))
    m.cancel.mockRejectedValueOnce(Error('CONTROLLED_AUTH_DATABASE_UNAVAILABLE'))
    m.audit.mockResolvedValueOnce(undefined).mockRejectedValueOnce(Error('CONTROLLED_RECOVERY_AUDIT_UNAVAILABLE'))
    const error = await completeOidcSignIn({ state: 'state', code: 'code' }).catch(error => error)
    expect(error).toBeInstanceOf(AggregateError); expect(error.errors).toHaveLength(3)
    expect(m.events).toContain('commit:3'); expect(m.events).toContain('rollback:6')
  })
})
