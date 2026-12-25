/**
 * No row-level policy may read itself through another policy.
 *
 * PostgreSQL applies every policy of every role a session holds, so two policies that are each fine alone can close a
 * loop for a role that inherits both. The installer owner inherits every reader role; a loop there refuses all reads of
 * the table, which breaks a managed restore and any later owner migration. Every table is planned as every role that
 * may read or delete from it. EXPLAIN only: no row is read or changed.
 *
 * Skipped unless UE_AUTHORITY_COMBINED_URL points at an ADMIN connection to a disposable, fully bootstrapped database.
 */
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const URL = process.env.UE_AUTHORITY_COMBINED_URL

describe.skipIf(!URL)('row-level policies on the canonical schema', () => {
  let admin: pg.Client
  beforeAll(async () => {
    admin = new pg.Client({ connectionString: URL })
    await admin.connect()
  })
  afterAll(async () => {
    await admin?.end()
  })

  const loops = async () => {
    await admin.query(`CREATE TEMP TABLE policy_probe(role_name text,relation text,privilege text,looped boolean) ON COMMIT DROP`)
    await admin.query(`DO $probe$ DECLARE target record; looped boolean; BEGIN
      FOR target IN SELECT r.rolname,c.oid::regclass::text AS relation,a.privilege
        FROM pg_roles r CROSS JOIN pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN (VALUES('SELECT'),('DELETE')) a(privilege)
        WHERE NOT r.rolsuper AND NOT r.rolbypassrls AND r.rolname !~ '^pg_' AND n.nspname IN('public','user_management')
          AND c.relkind IN('r','p') AND c.relrowsecurity AND has_schema_privilege(r.oid,n.oid,'USAGE') AND has_table_privilege(r.oid,c.oid,a.privilege)
      LOOP
        looped:=false;
        BEGIN
          EXECUTE format('SET LOCAL ROLE %I',target.rolname);
          EXECUTE CASE target.privilege WHEN 'SELECT' THEN 'EXPLAIN SELECT 1 FROM ' ELSE 'EXPLAIN DELETE FROM ' END||target.relation;
          RESET ROLE;
        EXCEPTION WHEN invalid_object_definition THEN looped:=true; RESET ROLE;
          -- A policy may name a function or table this role cannot reach; that is a refusal, not a loop.
          WHEN insufficient_privilege THEN RESET ROLE;
        END;
        INSERT INTO policy_probe VALUES(target.rolname,target.relation,target.privilege,looped);
      END LOOP; END $probe$`)
    const { rows } = await admin.query<{ role_name: string; relation: string; privilege: string; looped: boolean }>('SELECT * FROM policy_probe')
    return { examined: rows.length, owner: rows.filter((row) => row.role_name === 'ue_v2_owner').length,
      looped: rows.filter((row) => row.looped).map((row) => `${row.role_name} ${row.privilege} ${row.relation}`) }
  }
  const inTransaction = async <T>(work: () => Promise<T>) => {
    await admin.query('BEGIN')
    try { return await work() } finally { await admin.query('ROLLBACK') }
  }

  it('lets every role plan every table it may read or delete from', async () => {
    const result = await inTransaction(loops)
    expect(result.owner).toBeGreaterThan(300)
    expect(result.looped).toEqual([])
  }, 180_000)

  it('would report the loop this guards against', async () => {
    const result = await inTransaction(async () => {
      await admin.query(`ALTER POLICY ue_exit_catalogue_scope ON public.grievance_deadlines
        USING (EXISTS(SELECT 1 FROM public.grievances parent WHERE parent.id=grievance_deadlines.grievance_id))`)
      return loops()
    })
    expect(result.looped).toContain('ue_v2_owner SELECT grievance_deadlines')
  }, 180_000)
})
