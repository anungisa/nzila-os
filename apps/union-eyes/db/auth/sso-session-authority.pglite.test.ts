/** Actual auth roles, immutable rows and restrictive RLS with a component
 * PostgreSQL transport. This is not native or external-provider evidence. */
import { createHash, randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { ssoSessionAuthorizations } from '../schema/sso-scim-schema'
import { authContextSettings, authExecutionRole, compileAuthBootstrapSql, type AuthExecutionContext } from '@nzila/db/auth-storage-authority'
import { compileMinimumRoleProvisioningSql } from '../../scripts/bootstrap-v2/minimum-installer'
import { compileSyntheticAuthFixtureSql } from '../../scripts/bootstrap-v2/auth-fixture'
import { externalProviderSessionDeviceInfo } from '../../../../packages/platform-auth/src/external-session-authority'
import { compileSsoSessionAuthorizationStorageSql, compileSsoSessionAuthoritySql, compileSsoSessionAuthorityRollbackSql, SSO_SESSION_AUTHORITY_CATALOG_QUERY, ssoSessionAuthorityViolations } from './sso-session-authority'
import { SSO_SESSION_CUSTODIAN } from './sso-session-roles'
import { compileSsoProviderCurrentAuthoritySql } from './sso-provider-current-authority'
import { openCaseDomainDb, type CaseDomainDb } from '../__tests__/case-primary-domain-testkit'

let db: PGlite
const organization = randomUUID(), provider = randomUUID(), attempt = randomUUID(), session = randomUUID(), binding = randomUUID()
const user = 'ue-owned-durable-sso', issuer = 'https://issuer.synthetic.invalid', subject = `${issuer}|immutable-subject`
const namespace = `ue-oidc:${provider}`, verified = '2026-12-01T12:00:00.123456+00:00'
let token: string, hash: string
const config = { providerType: 'oidc', oidcIssuer: issuer, oidcClientId: 'synthetic-client', oidcClientSecret: 'encrypted-synthetic-value', oidcScopes: ['openid'], requireGroups: ['AdoptedGroup'] }
const tag = () => externalProviderSessionDeviceInfo({ kind: 'union-eyes-oidc-v1', attemptId: attempt, providerId: provider, providerVersion: 1 }, {
  id: binding, verifiedAt: verified,
  providerIdentitySha256: createHash('sha256').update(`${Buffer.byteLength(namespace, 'utf8')}:${namespace}${subject}`).digest('hex'),
})
async function as<T>(context: AuthExecutionContext, work: () => Promise<T>): Promise<T> {
  await db.exec(`BEGIN;SET LOCAL ROLE ${authExecutionRole(context)}`)
  try {
    for (const [key, value] of Object.entries(authContextSettings(context))) await db.query('SELECT set_config($1,$2,true)', [key, value])
    return await work()
  } finally { await db.exec('ROLLBACK') }
}
async function lookup(): Promise<number> {
  return as({ phase: 'lookup', selector: { kind: 'session', tokenHash: hash } }, async () =>
    (await db.query('SELECT session_id FROM user_management.user_sessions WHERE session_token_hash=$1 AND is_active', [hash])).rows.length)
}
async function business(bearer = token, isolation = 'READ COMMITTED'): Promise<boolean> {
  await db.exec(`BEGIN ISOLATION LEVEL ${isolation};SET LOCAL ROLE union_eyes_runtime`)
  try {
    for (const [key, value] of Object.entries({ 'app.current_user_id': user, 'app.current_org_id': organization, 'app.current_session_token': bearer }))
      await db.query('SELECT set_config($1,$2,true)', [key, value])
    return (await db.query<{ allowed: boolean }>('SELECT user_management.auth_business_org_authorized($1,NULL) AS allowed', [organization])).rows[0].allowed
  } finally { await db.exec('ROLLBACK') }
}
async function complete(): Promise<void> {
  await db.exec('BEGIN;SET LOCAL ROLE union_eyes_system')
  try {
    await db.query(`INSERT INTO public.ue_sso_session_authorizations(session_id,attempt_id,organization_id,provider_id,provider_version,user_id)
      VALUES($1,$2,$3,$4,1,$5)`, [session, attempt, organization, provider, user])
    await db.exec('COMMIT')
  } catch (error) { await db.exec('ROLLBACK'); throw error }
}
beforeAll(async () => {
  db = process.env.UE_AUTHORITY_KERNEL_NATIVE === '1'
    ? await openCaseDomainDb(true) as unknown as PGlite : new PGlite()
  await db.exec(compileMinimumRoleProvisioningSql({ postgresMajor: 16 }))
  await db.exec(compileSyntheticAuthFixtureSql())
  await db.exec(`ALTER SCHEMA user_management OWNER TO ue_v2_owner;
    ALTER TABLE user_management.user_sessions OWNER TO ue_v2_owner;
    ALTER TABLE public.platform_identity_bindings OWNER TO ue_v2_owner;
    ALTER TABLE public.platform_identity_bindings ENABLE ROW LEVEL SECURITY;ALTER TABLE public.platform_identity_bindings FORCE ROW LEVEL SECURITY;`)
  await db.exec(compileAuthBootstrapSql({ rolesPreprovisioned: true, postgresMajor: 16 }))
  await db.exec(`CREATE TABLE public.sso_providers(id uuid PRIMARY KEY,organization_id uuid,provider_type text,enabled boolean,active_version integer,
    approved_by text,approved_at timestamptz,oidc_issuer text,oidc_client_id text,oidc_client_secret text,oidc_scopes text[],require_groups text[]);
    CREATE TABLE public.sso_provider_versions(provider_id uuid,organization_id uuid,version integer,configuration jsonb);
    CREATE TABLE public.sso_oidc_attempts(id uuid PRIMARY KEY,organization_id uuid,provider_id uuid,provider_version integer,claimed_at timestamptz,consumed_at timestamptz);
    ALTER TABLE public.sso_providers OWNER TO ue_v2_owner;ALTER TABLE public.sso_provider_versions OWNER TO ue_v2_owner;ALTER TABLE public.sso_oidc_attempts OWNER TO ue_v2_owner;
    ALTER TABLE public.sso_providers ENABLE ROW LEVEL SECURITY;ALTER TABLE public.sso_providers FORCE ROW LEVEL SECURITY;
    ALTER TABLE public.sso_provider_versions ENABLE ROW LEVEL SECURITY;ALTER TABLE public.sso_provider_versions FORCE ROW LEVEL SECURITY;
    ALTER TABLE public.sso_oidc_attempts ENABLE ROW LEVEL SECURITY;ALTER TABLE public.sso_oidc_attempts FORCE ROW LEVEL SECURITY;`)
  await db.exec(compileSsoSessionAuthorizationStorageSql())
  await db.exec(compileSsoProviderCurrentAuthoritySql())
  await db.exec(compileSsoSessionAuthoritySql())
}, 60000)
afterAll(async () => db?.close())
beforeEach(async () => {
  token = randomUUID(); hash = createHash('sha256').update(token).digest('hex')
  await db.exec(`TRUNCATE public.ue_sso_session_authorizations,public.sso_oidc_attempts,public.sso_provider_versions,public.sso_providers,
    user_management.user_sessions,user_management.organization_users,user_management.users,public.platform_identity_bindings CASCADE`)
  await db.query("INSERT INTO user_management.users(user_id,email,is_active,lifecycle_state) VALUES($1,'durable-sso@synthetic.invalid',true,'active')", [user])
  await db.query("INSERT INTO user_management.organization_users(user_id,organization_id,role,is_active) VALUES($1,$2,'member',true)", [user, organization])
  await db.query(`INSERT INTO public.platform_identity_bindings(id,provider,provider_subject,platform_user_id,state,verified_at,provisioned_by) VALUES($1,$2,$3,$4,'active',$5,'owned-component-operator')`, [binding, namespace, subject, user, verified])
  await db.query(`INSERT INTO public.sso_providers VALUES($1,$2,'oidc',true,1,'independent-admin',statement_timestamp(),$3,$4,$5,$6,$7)`,
    [provider, organization, issuer, config.oidcClientId, config.oidcClientSecret, config.oidcScopes, config.requireGroups])
  await db.query('INSERT INTO public.sso_provider_versions VALUES($1,$2,1,$3)', [provider, organization, config])
  await db.query("INSERT INTO public.sso_oidc_attempts VALUES($1,$2,$3,1,statement_timestamp()-interval '1 second',statement_timestamp())", [attempt, organization, provider])
  await db.query(`INSERT INTO user_management.user_sessions(session_id,user_id,organization_id,session_token,session_token_hash,is_active,expires_at,device_info)
    VALUES($1,$2,$3,gen_random_uuid()::text,$4,true,statement_timestamp()+interval '1 hour',$5)`, [session, user, organization, hash, tag()])
})

it('preserves the independent canonical Drizzle primary, unique and check identities in prospective storage DDL', async () => {
  const declaration = getTableConfig(ssoSessionAuthorizations)
  const requiredName = (name: string | undefined) => {
    if (!name) throw Error('Canonical Drizzle constraint identity is required')
    return name
  }
  const expected = [
    { name: declaration.name + '_pkey', type: 'p' },
    ...declaration.columns.filter(column => column.isUnique).map(column => ({ name: requiredName(column.uniqueName), type: 'u' })),
    ...declaration.checks.map(check => ({ name: requiredName(check.name), type: 'c' })),
  ].sort((a, b) => a.name.localeCompare(b.name))
  const actual = (await db.query<{ name: string; type: string }>(`SELECT conname AS name,contype::text AS type
    FROM pg_catalog.pg_constraint WHERE conrelid='public.ue_sso_session_authorizations'::regclass AND contype IN ('p','u','c') ORDER BY conname`)).rows
  expect(actual).toEqual(expected)
})
it('admits the exact source-owned current session contract and detects disabled policies, grants and trigger drift', async () => {
  expect(ssoSessionAuthorityViolations((await db.query<Record<string, unknown>>(SSO_SESSION_AUTHORITY_CATALOG_QUERY)).rows)).toEqual([])
  for (const mutation of [
    'ALTER TABLE user_management.user_sessions DISABLE TRIGGER ue_sso_session_tag_immutable',
    'GRANT EXECUTE ON FUNCTION user_management.ue_oidc_session_current(uuid) TO PUBLIC',
    'DROP POLICY ue_sso_current_session_business ON user_management.user_sessions',
    'ALTER FUNCTION user_management.ue_oidc_session_current(uuid) STRICT',
    `GRANT CREATE ON SCHEMA public TO ${SSO_SESSION_CUSTODIAN}`,
    `GRANT USAGE ON SCHEMA user_management TO ${SSO_SESSION_CUSTODIAN} WITH GRANT OPTION`,
    `GRANT ${SSO_SESSION_CUSTODIAN} TO union_eyes_runtime`,
    'ALTER ROLE nzila_auth_lookup BYPASSRLS',
  ]) {
    await db.exec('BEGIN'); await db.exec(mutation)
    try { expect(ssoSessionAuthorityViolations((await db.query<Record<string, unknown>>(SSO_SESSION_AUTHORITY_CATALOG_QUERY)).rows)).not.toEqual([]) }
    finally { await db.exec('ROLLBACK') }
  }
})
it('denies an active cookie in actual lookup and business RLS until the independent completion commits', async () => {
  expect(await lookup()).toBe(0); expect(await business()).toBe(false)
  await complete()
  expect(await lookup()).toBe(1); expect(await business()).toBe(true)
  expect(await business(randomUUID())).toBe(false)
})
it('executes the verifier as its independent non-inheriting custodian, including from the owner context', async () => {
  await complete()
  await db.exec('BEGIN;SET LOCAL ROLE ue_v2_owner')
  try {
    expect((await db.query<{ authorized: boolean }>('SELECT user_management.ue_oidc_session_current($1) AS authorized', [session])).rows[0].authorized).toBe(true)
  } finally { await db.exec('ROLLBACK') }
  for (const role of ['union_eyes_runtime','union_eyes_system','nzila_auth_lookup','nzila_auth_org_authority_reader'])
    expect((await db.query<{ member: boolean }>("SELECT pg_has_role($1,$2,'MEMBER') AS member", [role, SSO_SESSION_CUSTODIAN])).rows[0].member).toBe(false)
  expect((await db.query<{ safe: boolean }>(`SELECT NOT(rolsuper OR rolbypassrls OR rolcanlogin OR rolinherit OR rolcreatedb OR rolcreaterole OR rolreplication) AS safe
    FROM pg_roles WHERE rolname=$1`, [SSO_SESSION_CUSTODIAN])).rows[0].safe).toBe(true)
})
it.each(['disabled', 'version', 'configuration', 'binding', 'binding-subject', 'binding-microsecond'] as const)('immediately denies completed cookies after %s changes', async mutation => {
  await complete(); expect(await business()).toBe(true)
  if (mutation === 'disabled') await db.exec('UPDATE public.sso_providers SET enabled=false')
  if (mutation === 'version') await db.exec('UPDATE public.sso_providers SET active_version=2')
  if (mutation === 'configuration') await db.query('UPDATE public.sso_provider_versions SET configuration=$1', [{ ...config, requireGroups: ['different'] }])
  if (mutation === 'binding') await db.exec("UPDATE public.platform_identity_bindings SET state='revoked'")
  if (mutation === 'binding-subject') await db.exec("UPDATE public.platform_identity_bindings SET provider_subject=provider_subject||'-relocated'")
  if (mutation === 'binding-microsecond') await db.exec("UPDATE public.platform_identity_bindings SET verified_at=verified_at+interval '1 microsecond'")
  expect(await lookup()).toBe(0); expect(await business()).toBe(false)
})
it('preserves ordinary password and bridge-parent authority while refusing a stale tagged parent', async () => {
  await complete()
  const bridge = randomUUID(), bridgeHash = createHash('sha256').update(bridge).digest('hex')
  await db.query(`INSERT INTO user_management.user_sessions(user_id,organization_id,session_token,session_token_hash,is_active,expires_at,device_info)
    VALUES($1,$2,gen_random_uuid()::text,$3,true,statement_timestamp()+interval '1 hour',$4)`,
    [user, organization, bridgeHash, { purpose: 'business-org-binding', parentSessionId: session }])
  expect(await business(bridge)).toBe(true)
  await db.exec('UPDATE public.sso_providers SET enabled=false')
  expect(await business(bridge)).toBe(false)
  await db.query(`INSERT INTO user_management.user_sessions(user_id,organization_id,session_token,session_token_hash,is_active,expires_at)
    VALUES($1,$2,gen_random_uuid()::text,$3,true,statement_timestamp()+interval '1 hour')`, [user, organization, createHash('sha256').update('owned-password-session').digest('hex')])
  expect(await business('owned-password-session', 'REPEATABLE READ')).toBe(true)
})
it.each(['REPEATABLE READ', 'SERIALIZABLE'])('refuses a fixed %s snapshot for tagged sessions', async isolation => {
  await complete(); expect(await business(token, isolation)).toBe(false)
})
it('retains immutable identity and allows only an exact durable deny-only recovery', async () => {
  await complete()
  await db.exec('BEGIN;SET LOCAL ROLE union_eyes_system')
  try {
    await db.query('UPDATE public.ue_sso_session_authorizations SET revoked_at=statement_timestamp() WHERE session_id=$1', [session])
    await db.exec('COMMIT')
  } catch (error) { await db.exec('ROLLBACK'); throw error }
  expect(await lookup()).toBe(0); expect(await business()).toBe(false)
  for (const statement of [
    'UPDATE public.ue_sso_session_authorizations SET revoked_at=NULL',
    `UPDATE public.ue_sso_session_authorizations SET user_id='someone-else'`,
    'DELETE FROM public.ue_sso_session_authorizations',
  ]) await expect(db.exec(statement)).rejects.toThrow(/SSO_COMPLETION/)
})
it('refuses removing, copying or relocating the persisted authority tag even under raw session writes', async () => {
  await complete()
  for (const assignment of ["device_info='{}'::jsonb", `session_id='${randomUUID()}'`, `organization_id='${randomUUID()}'`, "expires_at=expires_at+interval '1 hour'"]) {
    await expect(db.exec(`UPDATE user_management.user_sessions SET ${assignment} WHERE session_id='${session}'`)).rejects.toThrow('SSO_SESSION_AUTHORITY_IMMUTABLE')
  }
  await as({ phase: 'identity', userId: user }, async () => {
    await expect(db.exec("UPDATE user_management.user_sessions SET device_info='{}'::jsonb")).rejects.toThrow(/permission denied/)
  })
  await db.query(`INSERT INTO user_management.user_sessions(user_id,organization_id,session_token,session_token_hash,is_active,expires_at,device_info)
    VALUES($1,$2,gen_random_uuid()::text,$3,true,statement_timestamp()+interval '1 hour',$4)`, [user, organization, createHash('sha256').update('copied-tag-token').digest('hex'), tag()])
  expect(await business('copied-tag-token')).toBe(false)
  await expect(db.query('DELETE FROM user_management.user_sessions WHERE session_id=$1', [session])).rejects.toThrow('SSO_LIVE_SESSION_DELETE_REFUSED')
})

it('refuses rollback over retained tagged or completed sessions and only removes an exact unused installation', async () => {
  await expect(db.exec(compileSsoSessionAuthorityRollbackSql())).rejects.toThrow('RETAINED_TAGGED_SESSION')
  await complete()
  await expect(db.exec(compileSsoSessionAuthorityRollbackSql())).rejects.toThrow('RETAINED_COMPLETION')
  // Only this disposable synthetic fixture is emptied to exercise the unused
  // installation rollback. The rollback itself never deletes session evidence.
  await db.exec('TRUNCATE public.ue_sso_session_authorizations,user_management.user_sessions')
  const providersBefore = (await db.query('SELECT * FROM public.sso_providers')).rows
  await db.exec('BEGIN;ALTER FUNCTION user_management.ue_oidc_session_current(uuid) STRICT')
  try { await expect(db.exec(compileSsoSessionAuthorityRollbackSql())).rejects.toThrow('EXACT_FUNCTION') }
  finally { await db.exec('ROLLBACK') }
  await db.exec(compileSsoSessionAuthorityRollbackSql())
  expect((await db.query('SELECT * FROM public.sso_providers')).rows).toEqual(providersBefore)
  expect((await db.query<{ relation: string | null }>("SELECT to_regclass('public.ue_sso_session_authorizations')::text AS relation")).rows[0].relation).toBeNull()
  expect((await db.query<{ count: number }>(`SELECT count(*)::int AS count FROM pg_policy WHERE polname LIKE 'ue_sso_%'`)).rows[0].count).toBe(0)
  await db.exec(compileSsoSessionAuthorizationStorageSql()); await db.exec(compileSsoSessionAuthoritySql())
  expect(ssoSessionAuthorityViolations((await db.query<Record<string, unknown>>(SSO_SESSION_AUTHORITY_CATALOG_QUERY)).rows)).toEqual([])
})

if (process.env.UE_AUTHORITY_KERNEL_NATIVE === '1') {
  it('native: a current business transaction blocks provider revocation and a busy provider fence fails closed without lock inversion', async () => {
    await complete()
    const native = db as unknown as CaseDomainDb
    expect(native.connect).toBeTypeOf('function')
    const businessClient = await native.connect!(), writer = await native.connect!()
    const secondClient = await native.connect!()
    try {
      await businessClient.exec('BEGIN;SET LOCAL ROLE union_eyes_runtime;SET LOCAL statement_timeout=5000')
      for (const [key, value] of Object.entries({ 'app.current_user_id': user, 'app.current_org_id': organization, 'app.current_session_token': token }))
        await businessClient.query('SELECT set_config($1,$2,true)', [key, value])
      expect((await businessClient.query<{ allowed: boolean }>('SELECT user_management.auth_business_org_authorized($1,NULL) AS allowed', [organization])).rows[0].allowed).toBe(true)
      // Two overlapping requests under one provider, such as one person's parallel dashboard calls, do not refuse each other.
      await secondClient.exec('BEGIN;SET LOCAL ROLE union_eyes_runtime;SET LOCAL statement_timeout=5000')
      for (const [key, value] of Object.entries({ 'app.current_user_id': user, 'app.current_org_id': organization, 'app.current_session_token': token }))
        await secondClient.query('SELECT set_config($1,$2,true)', [key, value])
      expect((await secondClient.query<{ allowed: boolean }>('SELECT user_management.auth_business_org_authorized($1,NULL) AS allowed', [organization])).rows[0].allowed).toBe(true)
      await secondClient.exec('COMMIT')
      await writer.exec('BEGIN;SET LOCAL statement_timeout=5000')
      const pid = (await writer.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0].pid
      const mutation = writer.exec('UPDATE public.sso_providers SET enabled=false')
      let blocked = false
      for (let n = 0; n < 150; n++) {
        // The operator's own connection: the restricted business role cannot see another role's wait state.
        if ((await db.query<{ waiting: boolean }>("SELECT wait_event_type='Lock' AS waiting FROM pg_stat_activity WHERE pid=$1", [pid])).rows[0]?.waiting) { blocked = true; break }
        await new Promise(resolve => setTimeout(resolve, 20))
      }
      expect(blocked).toBe(true)
      await businessClient.exec('COMMIT'); await mutation; await writer.exec('COMMIT')
      expect(await business()).toBe(false)
      await db.exec('UPDATE public.sso_providers SET enabled=true')
      await writer.exec('BEGIN')
      await writer.query("SELECT pg_advisory_xact_lock(hashtextextended('ue:sso-provider:'||$1::uuid::text,0))", [provider])
      await expect(business()).rejects.toThrow('SSO_CURRENT_PROVIDER_BUSY')
    } finally {
      await Promise.allSettled([businessClient.exec('ROLLBACK'), secondClient.exec('ROLLBACK'), writer.exec('ROLLBACK')])
      await secondClient.close(); await businessClient.close(); await writer.close()
    }
  }, 30000)
}
