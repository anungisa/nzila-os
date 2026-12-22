/** Actual auth roles/RLS/session SQL and framework orchestration. The auth
 * connection transport and HTTP cookie store are controlled failure ports;
 * this is never a claim of native or external provider qualification. */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import type { Database } from '@nzila/db/client'
import { AUTH_EXECUTION_ROLES, authContextSettings, authExecutionRole, compileAuthBootstrapSql, type AuthExecutionContext } from '@nzila/db/auth-storage-authority'
import { compileMinimumRoleProvisioningSql } from '../../scripts/bootstrap-v2/minimum-installer'
import { compileSyntheticAuthFixtureSql } from '../../scripts/bootstrap-v2/auth-fixture'
import { openCaseDomainDb } from '../../db/__tests__/case-primary-domain-testkit'
import { appDrizzle } from '../../db/__tests__/authority-kernel-testkit'

const transport = vi.hoisted(() => ({
  execute: undefined as undefined | ((context: unknown, callback: (db: unknown) => Promise<unknown>) => Promise<unknown>),
  cookie: undefined as string | undefined,
  cookieFailure: false,
  clearFailure: false,
  denyCompensation: false,
  failCommit: false,
  failAfterCommit: false,
  phases: [] as string[],
}))
vi.mock('@nzila/db/auth-client', async importOriginal => ({
  ...await importOriginal<typeof import('@nzila/db/auth-client')>(),
  executeAuthContext: (context: unknown, callback: (db: unknown) => Promise<unknown>) => transport.execute!(context, callback),
}))
vi.mock('next/headers', () => ({ cookies: async () => ({
  get: () => transport.cookie === undefined ? undefined : { value: transport.cookie },
  set: (_name: string, token: string) => {
    if (!token && transport.clearFailure) throw new Error('CONTROLLED_COOKIE_CLEAR_FAILURE')
    transport.cookie = token
    if (token && transport.cookieFailure) throw new Error('CONTROLLED_PARTIAL_COOKIE_WRITE')
  },
}) }))
import {
  prepareExternalProviderAuth, activatePreparedExternalProviderAuth, publishPreparedExternalProviderAuth,
  cancelPreparedExternalProviderAuth, readPublishedExternalProviderAuth, type PreparedExternalProviderAuth,
  completeExternalProviderAuth,
} from '@nzila/platform-auth/provider-identity'
import { createSession, validateSession, rebindSessionOrganization, SessionRebindDenied } from '../../../../packages/platform-auth/src/password/session'
import { authDb, withAuthContext, withProviderIdentityAuthContext, registerExternalProviderSessionAuthority } from '@nzila/platform-auth/auth-execution'

let db: PGlite
const organizationId = randomUUID(), otherOrg = randomUUID(), bindingId = randomUUID(), userId = 'owned-prepared-sso-user'
const verifiedAt = new Date('2026-12-01T12:00:00.000Z').toISOString()
const input = { provider: 'isolated-oidc-provider', providerSubject: 'https://issuer.example.invalid|immutable-subject',
  organizationId, mfaSatisfied: false }
const active = async (handle: PreparedExternalProviderAuth) =>
  (await db.query<{ is_active: boolean }>('SELECT is_active FROM user_management.user_sessions WHERE session_id=$1', [handle.recoveryReference])).rows[0]?.is_active
const currentCookieValid = () => transport.cookie ? validateSession(transport.cookie) : Promise.resolve(null)

beforeAll(async () => {
  db = process.env.UE_AUTHORITY_KERNEL_NATIVE === '1'
    ? await openCaseDomainDb(true) as unknown as PGlite : new PGlite()
  await db.exec(compileMinimumRoleProvisioningSql({ postgresMajor: 16 }))
  await db.exec(compileSyntheticAuthFixtureSql())
  await db.exec(compileAuthBootstrapSql({ rolesPreprovisioned: true, postgresMajor: 16 }))
  await db.exec('CREATE TABLE fixture_external_completion(session_id uuid PRIMARY KEY);GRANT SELECT ON fixture_external_completion TO nzila_auth_lookup')
  const base = appDrizzle(db)
  // Preserve postgres.js RowList semantics while all generated session SQL and
  // actual source role/GUC promotion execute against PostgreSQL semantics.
  const normalize = (executor: unknown): Database => new Proxy(executor as Database, {
    get(target, property) {
      if (property === 'execute') return async (...args: unknown[]) => {
        const value = await Reflect.apply(Reflect.get(target, property), target, args)
        return Array.isArray(value) ? value : value.rows
      }
      const value = Reflect.get(target, property)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  transport.execute = async (raw, callback) => {
    const context = raw as AuthExecutionContext
    transport.phases.push(context.phase)
    if (context.phase === 'identity' && transport.denyCompensation) throw new Error('CONTROLLED_COMPENSATION_DATABASE_UNAVAILABLE')
    const failCommit = transport.failCommit, failAfter = transport.failAfterCommit
    transport.failCommit = false; transport.failAfterCommit = false
    const result = await base.transaction(async transaction => {
      const executor = normalize(transaction)
      const { sql } = await import('drizzle-orm')
      await executor.execute(sql.raw(`SET LOCAL ROLE "${authExecutionRole(context)}"`))
      for (const [key, value] of Object.entries(authContextSettings(context)))
        await executor.execute(sql`SELECT set_config(${key}, ${value}, true)`)
      const value = await callback(executor)
      if (failCommit) throw new Error('CONTROLLED_AUTH_COMMIT_FAILURE')
      return value
    })
    if (failAfter) throw new Error('CONTROLLED_AUTH_COMMIT_ACK_LOST')
    return result
  }
}, 60000)
afterAll(async () => db?.close())
beforeEach(async () => {
  transport.cookie = undefined; transport.cookieFailure = false; transport.clearFailure = false
  transport.denyCompensation = false; transport.failCommit = false; transport.failAfterCommit = false; transport.phases = []
  await db.exec(`TRUNCATE user_management.user_sessions,user_management.organization_users,user_management.org_auth_policies,
    public.platform_identity_bindings,user_management.users,fixture_external_completion CASCADE`)
  await db.query("INSERT INTO user_management.users(user_id,email,is_active,lifecycle_state) VALUES($1,'prepared@example.invalid',true,'active')", [userId])
  await db.query("INSERT INTO user_management.organization_users(organization_id,user_id,role,is_active) VALUES($1,$2,'member',true)", [organizationId, userId])
  await db.query(`INSERT INTO public.platform_identity_bindings(id,provider,provider_subject,platform_user_id,state,verified_at,provisioned_by)
    VALUES($1,$2,$3,$4,'active',$5,'independent-fixture-provisioner')`, [bindingId, input.provider, input.providerSubject, userId, verifiedAt])
})

it('commits an inactive exact session with no usable cookie until actual activation and publication', async () => {
  const handle = await prepareExternalProviderAuth(input)
  expect(Object.isFrozen(handle)).toBe(true)
  expect(Object.keys(handle).sort()).toEqual(['organizationId', 'recoveryReference', 'userId'])
  expect(await active(handle)).toBe(false); expect(transport.cookie).toBeUndefined()
  expect(readPublishedExternalProviderAuth(handle)).toBeNull()
  await expect(publishPreparedExternalProviderAuth(handle)).rejects.toThrow('awaiting publication')
  await activatePreparedExternalProviderAuth(handle)
  expect(await active(handle)).toBe(false); expect(transport.cookie).toBeUndefined()
  const result = await publishPreparedExternalProviderAuth(handle)
  expect(result).toBe(readPublishedExternalProviderAuth(handle))
  expect(await currentCookieValid()).toMatchObject({ sessionId: handle.recoveryReference, userId, organizationId })
  expect(transport.phases).not.toContain('system')
})

it.each(['binding', 'membership', 'lifecycle', 'sso-policy', 'mfa-policy'] as const)('refuses changed %s before activation and exact cancellation remains available', async changed => {
  const handle = await prepareExternalProviderAuth(input)
  if (changed === 'binding') await db.exec("UPDATE public.platform_identity_bindings SET state='revoked'")
  if (changed === 'membership') await db.exec('UPDATE user_management.organization_users SET is_active=false')
  if (changed === 'lifecycle') await db.exec("UPDATE user_management.users SET is_active=false,lifecycle_state='suspended'")
  if (changed === 'sso-policy') await db.query('INSERT INTO user_management.org_auth_policies(organization_id,allow_sso) VALUES($1,false)', [organizationId])
  if (changed === 'mfa-policy') await db.exec('UPDATE user_management.users SET two_factor_enabled=true')
  await expect(activatePreparedExternalProviderAuth(handle)).rejects.toThrow()
  await cancelPreparedExternalProviderAuth(handle)
  expect(await active(handle)).toBe(false); expect(transport.cookie).toBeUndefined()
  expect(readPublishedExternalProviderAuth(handle)).toBeNull()
})

it('rechecks current principal and membership after activation, before cookie publication', async () => {
  const handle = await prepareExternalProviderAuth(input)
  await activatePreparedExternalProviderAuth(handle)
  await db.exec('UPDATE user_management.organization_users SET is_active=false')
  await expect(publishPreparedExternalProviderAuth(handle)).rejects.toThrow('membership')
  await cancelPreparedExternalProviderAuth(handle)
  expect(await active(handle)).toBe(false); expect(await currentCookieValid()).toBeNull()
})

it('rolls back failed activation commits and compensates lost commit acknowledgements without publishing', async () => {
  for (const failure of ['failCommit', 'failAfterCommit'] as const) {
    const handle = await prepareExternalProviderAuth(input)
    transport[failure] = true
    await expect(activatePreparedExternalProviderAuth(handle)).rejects.toThrow('CONTROLLED_AUTH_COMMIT')
    expect(await active(handle)).toBe(false)
    expect(transport.cookie).toBeUndefined(); expect(readPublishedExternalProviderAuth(handle)).toBeNull()
    await cancelPreparedExternalProviderAuth(handle)
    expect(await active(handle)).toBe(false)
  }
})

it.each(['cookie', 'commit', 'commit-ack'] as const)('compensates a partial %s publication and never mints completion on failure', async failure => {
  const handle = await prepareExternalProviderAuth(input)
  await activatePreparedExternalProviderAuth(handle)
  if (failure === 'cookie') transport.cookieFailure = true
  if (failure === 'commit') transport.failCommit = true
  if (failure === 'commit-ack') transport.failAfterCommit = true
  await expect(publishPreparedExternalProviderAuth(handle)).rejects.toThrow()
  expect(transport.cookie).toBeTruthy()
  expect(await active(handle)).toBe(failure === 'commit-ack')
  expect(readPublishedExternalProviderAuth(handle)).toBeNull()
  await cancelPreparedExternalProviderAuth(handle)
  expect(await active(handle)).toBe(false); expect(await currentCookieValid()).toBeNull()
})

it('returns bounded durable recovery identity on compensation failure and still clears its own partial cookie', async () => {
  const handle = await prepareExternalProviderAuth(input)
  await activatePreparedExternalProviderAuth(handle)
  transport.cookieFailure = true
  await expect(publishPreparedExternalProviderAuth(handle)).rejects.toThrow('PARTIAL_COOKIE')
  transport.denyCompensation = true
  await expect(cancelPreparedExternalProviderAuth(handle)).rejects.toMatchObject({
    recoveryReference: handle.recoveryReference, userId, organizationId,
  })
  expect(await active(handle)).toBe(false); expect(transport.cookie).toBe('')
  expect(readPublishedExternalProviderAuth(handle)).toBeNull()
  transport.denyCompensation = false
  await cancelPreparedExternalProviderAuth(handle)
  expect(await active(handle)).toBe(false)
})

it('cancels only the sealed exact session and preserves a different established cookie and organization session', async () => {
  const handle = await prepareExternalProviderAuth(input)
  const original = await withAuthContext({ phase: 'identity', userId }, () => createSession({ userId }))
  await db.query(`INSERT INTO user_management.user_sessions(user_id,organization_id,session_token,session_token_hash,is_active,expires_at)
    VALUES($1,$2,'other-org-token','other-org-token',true,now()+interval '1 hour')`, [userId, otherOrg])
  transport.cookie = original.token
  await cancelPreparedExternalProviderAuth(handle)
  expect(transport.cookie).toBe(original.token)
  expect(await currentCookieValid()).toMatchObject({ sessionId: original.session.sessionId, organizationId: null })
  expect((await db.query<{ count: number }>('SELECT count(*)::int AS count FROM user_management.user_sessions WHERE is_active')).rows[0].count).toBe(2)
})

it('serializes activation/cancellation so a cancelled session cannot subsequently publish or reactivate', async () => {
  const handle = await prepareExternalProviderAuth(input)
  await Promise.all([activatePreparedExternalProviderAuth(handle), cancelPreparedExternalProviderAuth(handle)])
  expect(await active(handle)).toBe(false)
  await expect(activatePreparedExternalProviderAuth(handle)).rejects.toThrow('awaiting activation')
  await expect(publishPreparedExternalProviderAuth(handle)).rejects.toThrow('awaiting publication')
  expect(transport.cookie).toBeUndefined()
})

it('preserves the immediate external-provider API and ordinary active password-session behavior', async () => {
  await expect(prepareExternalProviderAuth({ ...input, provider: `ue-oidc:${randomUUID()}` })).rejects.toThrow('durable exact session authority')
  await expect(completeExternalProviderAuth({ ...input, externalAuthority: {
    kind: 'union-eyes-oidc-v1', attemptId: randomUUID(), providerId: randomUUID(), providerVersion: 1,
  } })).rejects.toThrow('audited deferred completion')
  expect((await db.query('SELECT * FROM user_management.user_sessions')).rows).toHaveLength(0)
  await expect(completeExternalProviderAuth(input)).resolves.toEqual({ userId })
  expect(await currentCookieValid()).toMatchObject({ userId, organizationId })
  const ordinary = await withAuthContext({ phase: 'identity', userId }, () => createSession({ userId }))
  expect(await validateSession(ordinary.token)).toMatchObject({ sessionId: ordinary.session.sessionId, organizationId: null })
})

it('refuses expired prepared capabilities while leaving the exact inactive row recoverable', async () => {
  const handle = await prepareExternalProviderAuth(input)
  const now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 5 * 60_000 + 1)
  try { await expect(activatePreparedExternalProviderAuth(handle)).rejects.toThrow('expired') }
  finally { clock.mockRestore() }
  await cancelPreparedExternalProviderAuth(handle)
  expect(await active(handle)).toBe(false); expect(transport.cookie).toBeUndefined()
})

it('requires a registered source-owned authority readback for persisted tagged sessions, including after process-local handle loss', async () => {
  const attemptId = randomUUID(), providerId = randomUUID()
  const provider = `ue-oidc:${providerId}`
  await db.query('UPDATE platform_identity_bindings SET provider=$1 WHERE id=$2', [provider, bindingId])
  const handle = await prepareExternalProviderAuth({ ...input, provider, externalAuthority: {
    kind: 'union-eyes-oidc-v1', attemptId, providerId, providerVersion: 7,
  } })
  await activatePreparedExternalProviderAuth(handle); await publishPreparedExternalProviderAuth(handle)
  const token = transport.cookie!
  const [row] = (await db.query<{ device_info: { externalAuthority: Record<string, unknown> } }>(
    'SELECT device_info FROM user_management.user_sessions WHERE session_id=$1', [handle.recoveryReference])).rows
  expect(row.device_info.externalAuthority).toMatchObject({ attemptId, providerId, providerVersion: 7, bindingId })
  const actualVerification = (await db.query<{ value: string }>("SELECT to_jsonb(verified_at)#>>'{}' AS value FROM platform_identity_bindings WHERE id=$1", [bindingId])).rows[0].value
  expect(row.device_info.externalAuthority.bindingVerifiedAt).toBe(actualVerification)
  await expect(validateSession(token)).rejects.toThrow('authority is unavailable')
  // Controlled application authority port with real SQL state; UE0149's actual
  // provider/version/completion verifier is qualified in its separate source suite.
  registerExternalProviderSessionAuthority('union-eyes-oidc-v1', async session => {
    const { sql } = await import('drizzle-orm')
    const completion = await authDb.execute(sql`SELECT 1 FROM fixture_external_completion WHERE session_id=${session.sessionId}`)
    if (completion.length !== 1) throw new Error('CONTROLLED_DURABLE_COMPLETION_REQUIRED')
  })
  await expect(validateSession(token)).rejects.toThrow('DURABLE_COMPLETION_REQUIRED')
  await db.query('INSERT INTO fixture_external_completion VALUES($1)', [handle.recoveryReference])
  expect(await validateSession(token)).toMatchObject({ sessionId: handle.recoveryReference, userId, organizationId })
  await expect(withAuthContext({ phase: 'identity', userId }, () => rebindSessionOrganization({
    userId, organizationId: otherOrg, token,
  }))).rejects.toBeInstanceOf(SessionRebindDenied)
  expect(await active(handle)).toBe(true)
  expect((await db.query<{ count: number }>('SELECT count(*)::int AS count FROM user_management.user_sessions')).rows[0].count).toBe(1)
  await db.exec('TRUNCATE fixture_external_completion')
  await expect(validateSession(token)).rejects.toThrow('DURABLE_COMPLETION_REQUIRED')
  await cancelPreparedExternalProviderAuth(handle)
})

it('refuses forged handles and provider-to-identity promotion for a different binding', async () => {
  expect(() => readPublishedExternalProviderAuth({ userId, organizationId, recoveryReference: randomUUID() } as PreparedExternalProviderAuth)).toThrow('Unknown prepared')
  await expect(withAuthContext({ phase: 'provider', provider: input.provider, providerSubject: input.providerSubject }, () =>
    withProviderIdentityAuthContext({ userId, bindingId: randomUUID(), verifiedAt }, async () => undefined))).rejects.toThrow('binding changed')
  await expect(withAuthContext({ phase: 'provider', provider: input.provider, providerSubject: input.providerSubject }, async () => {
    const { sql } = await import('drizzle-orm')
    await authDb.execute(sql.raw(`UPDATE user_management.user_sessions SET is_active=true`))
  })).rejects.toThrow() // the actual permission refusal aborts the component transaction
  expect(AUTH_EXECUTION_ROLES.identity).not.toBe(AUTH_EXECUTION_ROLES.provider)
})
