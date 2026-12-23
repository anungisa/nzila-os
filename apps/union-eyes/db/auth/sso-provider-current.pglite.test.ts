/** Synthetic physical-guard SQL components. The native wrapper selects actual
 * owned PostgreSQL; only that profile declares the two-connection schedule. */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { freshDb, kit } from '../__tests__/authority-kernel-testkit'
import { PgDialect } from 'drizzle-orm/pg-core'
import type { SQL } from 'drizzle-orm'
import type { CaseDomainDb } from '../__tests__/case-primary-domain-testkit'
import { compileSsoProviderCurrentAuthoritySql, compileSsoProviderCurrentAuthorityRollbackSql,
  SSO_PROVIDER_CURRENT_CATALOG_QUERY, ssoProviderCurrentAuthorityViolations, SSO_PROVIDER_CURRENT_GUARD } from './sso-provider-current-authority'
import { assertCompanionPhysicalGuardInstalled, assertPhysicalGuardCompanionOwners, inspectPhysicalGuards } from './physical-guard-catalog'
import { fenceSsoProvider, useSsoProvider } from '../../lib/sso/provider-current'
import type { RLSTx } from '../../lib/db/with-rls-context'
let db: PGlite, k: ReturnType<typeof kit>
const provider = randomUUID(), organization = randomUUID()
const inspect = async () => ssoProviderCurrentAuthorityViolations((await db.query<Record<string, unknown>>(SSO_PROVIDER_CURRENT_CATALOG_QUERY)).rows)
// Preserve the application's RowList execute contract across the component's
// PGlite Results driver and the native node-postgres driver's {rows} transport.
const tx = () => ({ execute: async (statement: SQL) => {
  const query = new PgDialect().sqlToQuery(statement)
  return (await db.query(query.sql, query.params)).rows
} }) as unknown as RLSTx
beforeAll(async () => {
  db = await freshDb(); k = kit(db)
  await k.asAdmin(async () => {
    await db.exec(`DO $fixture$ BEGIN IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='ue_v2_owner') THEN
      CREATE ROLE ue_v2_owner NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT NOCREATEDB NOCREATEROLE NOREPLICATION;END IF;END $fixture$;
      CREATE TABLE public.sso_providers(id uuid PRIMARY KEY,organization_id uuid NOT NULL,provider_type text NOT NULL,enabled boolean NOT NULL);
      ALTER TABLE public.sso_providers OWNER TO ue_v2_owner;ALTER TABLE public.sso_providers ENABLE ROW LEVEL SECURITY;ALTER TABLE public.sso_providers FORCE ROW LEVEL SECURITY;
      GRANT SELECT,UPDATE,DELETE ON public.sso_providers TO union_eyes_runtime;
      CREATE POLICY fixture_sso_rows ON public.sso_providers TO union_eyes_runtime USING(true) WITH CHECK(true);
      INSERT INTO public.sso_providers VALUES('${provider}','${organization}','oidc',true);`)
    await db.exec(compileSsoProviderCurrentAuthoritySql())
  })
}, 60000)
afterAll(async () => db?.close())
it('installs exactly the invoker fence without new production grants and detects physical drift', async () => {
  expect(await inspect()).toEqual([])
  await k.asAdmin(async () => {
    await db.exec('BEGIN;ALTER TABLE public.sso_providers DISABLE TRIGGER ue_sso_provider_current_change')
    try { expect(await inspect()).not.toEqual([]) } finally { await db.exec('ROLLBACK') }
    await db.exec('BEGIN;GRANT EXECUTE ON FUNCTION public.ue_sso_provider_current_fence() TO PUBLIC')
    try {
      expect(await inspect()).not.toEqual([])
      await expect(db.exec(compileSsoProviderCurrentAuthorityRollbackSql())).rejects.toThrow('EXACT_SOURCE')
    } finally { await db.exec('ROLLBACK') }
  })
})
it('refuses raw provider identity relocation and fixed-snapshot writes', async () => {
  await k.asAdmin(async () => {
    for (const assignment of [`id='${randomUUID()}'`, `organization_id='${randomUUID()}'`, "provider_type='saml'"]) {
      await expect(db.exec(`UPDATE public.sso_providers SET ${assignment} WHERE id='${provider}'`)).rejects.toThrow('IDENTITY_IMMUTABLE')
    }
    await db.exec('BEGIN ISOLATION LEVEL REPEATABLE READ')
    try { await expect(db.exec(`UPDATE public.sso_providers SET enabled=false WHERE id='${provider}'`)).rejects.toThrow('READ_COMMITTED') }
    finally { await db.exec('ROLLBACK') }
  })
})
it('takes the actual source fence through SELECT authority and refuses RR before provider reads', async () => {
  await k.asAdmin(async () => {
    await db.exec('BEGIN;SET LOCAL ROLE union_eyes_runtime')
    const held = async () => (await db.query<{ mode: string }>("SELECT mode FROM pg_locks WHERE locktype='advisory' AND pid=pg_backend_pid() AND granted ORDER BY mode")).rows.map(row => row.mode)
    try { await fenceSsoProvider(tx(), provider); expect(await held()).toEqual(['ExclusiveLock']) } finally { await db.exec('ROLLBACK') }
    await db.exec('BEGIN;SET LOCAL ROLE union_eyes_runtime')
    try { await useSsoProvider(tx(), provider); expect(await held()).toEqual(['ShareLock']) } finally { await db.exec('ROLLBACK') }
    await db.exec('BEGIN ISOLATION LEVEL REPEATABLE READ;SET LOCAL ROLE union_eyes_runtime')
    try { await expect(fenceSsoProvider(tx(), provider)).rejects.toThrow('READ_COMMITTED') }
    finally { await db.exec('ROLLBACK') }
    await db.exec('BEGIN ISOLATION LEVEL REPEATABLE READ;SET LOCAL ROLE union_eyes_runtime')
    try { await expect(useSsoProvider(tx(), provider)).rejects.toThrow('READ_COMMITTED') }
    finally { await db.exec('ROLLBACK') }
  })
})
it('rolls back only exact owned source, preserves provider rows and reinstalls the same guard', async () => {
  await k.asAdmin(async () => {
    await db.exec('BEGIN;ALTER TABLE public.sso_providers DISABLE TRIGGER ue_sso_provider_current_change')
    try { await expect(db.exec(compileSsoProviderCurrentAuthorityRollbackSql())).rejects.toThrow('EXACT_SOURCE') }
    finally { await db.exec('ROLLBACK') }
    const before = (await db.query('SELECT * FROM public.sso_providers ORDER BY id')).rows
    await db.exec(compileSsoProviderCurrentAuthorityRollbackSql())
    expect((await db.query('SELECT * FROM public.sso_providers ORDER BY id')).rows).toEqual(before)
    await db.exec(compileSsoProviderCurrentAuthoritySql())
    expect(await inspect()).toEqual([])
  })
})
it('requires one exact registered creation owner while retaining the independent physical descriptor', () => {
  const owner={id:'sso-provider-current',source:SSO_PROVIDER_CURRENT_GUARD.source,kind:'FUNCTIONS'}
  expect(()=>assertPhysicalGuardCompanionOwners([SSO_PROVIDER_CURRENT_GUARD],[owner])).not.toThrow()
  for(const owners of [[],[owner,owner],[{...owner,id:'unknown'}],[{...owner,source:'unowned.ts'}],[{...owner,kind:'POLICY_ONLY'}]])
    expect(()=>assertPhysicalGuardCompanionOwners([SSO_PROVIDER_CURRENT_GUARD],owners)).toThrow('COMPANION_OWNER_REQUIRED')
  expect(()=>assertPhysicalGuardCompanionOwners([{...SSO_PROVIDER_CURRENT_GUARD,securityCompanionId:''}],[owner])).toThrow('COMPANION_OWNER_REQUIRED')
  expect(SSO_PROVIDER_CURRENT_GUARD.functions).toHaveLength(1)
  expect(SSO_PROVIDER_CURRENT_GUARD.triggers).toHaveLength(1)
})
it('lets only the strict companion create its fence and refuses missing or drifted post-install source without repair', async () => {
  await k.asAdmin(async()=>{
    await db.exec('BEGIN')
    const snapshot=()=>inspectPhysicalGuards(SSO_PROVIDER_CURRENT_GUARD,async sql=>(await db.query<Record<string,unknown>>(sql)).rows)
    try{
      await db.exec(compileSsoProviderCurrentAuthorityRollbackSql())
      const missing=await snapshot()
      expect(()=>assertCompanionPhysicalGuardInstalled(SSO_PROVIDER_CURRENT_GUARD,missing)).toThrow('COMPANION_PHYSICAL_GUARD_NOT_INSTALLED')
      expect((await db.query("SELECT to_regprocedure('public.ue_sso_provider_current_fence()') IS NULL AS absent")).rows).toEqual([{absent:true}])
      await db.exec(compileSsoProviderCurrentAuthoritySql())
      const installed=await snapshot()
      expect(()=>assertCompanionPhysicalGuardInstalled(SSO_PROVIDER_CURRENT_GUARD,installed)).not.toThrow()
      await db.exec('ALTER TABLE public.sso_providers DISABLE TRIGGER ue_sso_provider_current_change')
      const drift=await snapshot()
      expect(()=>assertCompanionPhysicalGuardInstalled(SSO_PROVIDER_CURRENT_GUARD,drift)).toThrow()
      expect((await db.query("SELECT tgenabled FROM pg_trigger WHERE tgrelid='public.sso_providers'::regclass AND tgname='ue_sso_provider_current_change'")).rows).toEqual([{tgenabled:'D'}])
    }finally{await db.exec('ROLLBACK')}
  })
})
if (process.env.UE_AUTHORITY_KERNEL_NATIVE === '1') {
  it('native: actual raw UPDATE and DELETE wait for the current decision fence; after commit the next reader sees revocation', async () => {
    const native = db as unknown as CaseDomainDb
    expect(native.connect).toBeTypeOf('function')
    const reader = await native.connect!(), writer = await native.connect!()
    try {
      for (const statement of [`UPDATE public.sso_providers SET enabled=false WHERE id='${provider}'`, `DELETE FROM public.sso_providers WHERE id='${provider}'`]) {
        await reader.exec('BEGIN;SET LOCAL statement_timeout=5000')
        await reader.query("SELECT pg_advisory_xact_lock(hashtextextended('ue:sso-provider:'||$1::uuid::text,0))", [provider])
        await writer.exec('BEGIN;SET LOCAL statement_timeout=5000')
        const pid = (await writer.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0].pid
        const mutation = writer.exec(statement)
        // A real server lock observation prevents a scheduling-only pass.
        let blocked = false
        for (let n = 0; n < 150; n++) {
          const rows = (await reader.query<{ waiting: boolean }>("SELECT wait_event_type='Lock' AS waiting FROM pg_stat_activity WHERE pid=$1", [pid])).rows
          if (rows[0]?.waiting) { blocked = true; break }
          await new Promise(resolve => setTimeout(resolve, 20))
        }
        expect(blocked).toBe(true)
        expect((await reader.query<{ enabled: boolean }>('SELECT enabled FROM public.sso_providers WHERE id=$1', [provider])).rows[0].enabled).toBe(true)
        await reader.exec('COMMIT'); await mutation; await writer.exec('COMMIT')
        await reader.exec('BEGIN')
        const current = (await reader.query<{ enabled: boolean }>('SELECT enabled FROM public.sso_providers WHERE id=$1', [provider])).rows
        expect(statement.startsWith('DELETE') ? current.length === 0 : current[0].enabled === false).toBe(true)
        await reader.exec('ROLLBACK')
        await k.asAdmin(async () => { await db.exec(`INSERT INTO public.sso_providers VALUES('${provider}','${organization}','oidc',true) ON CONFLICT(id) DO UPDATE SET enabled=true`) })
      }
    } finally {
      await Promise.allSettled([reader.exec('ROLLBACK'), writer.exec('ROLLBACK')]); await reader.close(); await writer.close()
    }
  }, 30000)
}
