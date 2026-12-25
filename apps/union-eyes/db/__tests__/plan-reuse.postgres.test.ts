/**
 * Plan reuse (@nzila/db/plan-reuse) on real PostgreSQL, with the client the product builds: postgres.js, drizzle and the raw-date serializers.
 *
 * What must hold when a connection keeps the plan of a statement:
 *   - the plan is reused, on one connection, by transactions of different organizations, and each still reads only its own rows;
 *   - a change of role on that connection is honoured: the plan of one role is never executed for another;
 *   - a null, a Date and an array are bound as before;
 *   - a table that changes shape under a named statement costs a connection one failed transaction at most, never a wrong row.
 *
 * Skipped unless UE_AUTHORITY_COMBINED_URL points at an ADMIN connection to a disposable database.
 */
import postgres from 'postgres'
import { drizzle } from 'drizzle-orm/postgres-js'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { reusePlans } from '@nzila/db/plan-reuse'
import { serializeRawDates } from '../driver-dates'

const URL = process.env.UE_AUTHORITY_COMBINED_URL
const suffix = Math.random().toString(36).slice(2, 10)
const table = `public.plan_reuse_${suffix}`, reader = `plan_reader_${suffix}`, auditor = `plan_auditor_${suffix}`
const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222'

describe.skipIf(!URL)('a statement whose plan a connection keeps', () => {
  let admin: ReturnType<typeof postgres>, client: ReturnType<typeof postgres>, db: ReturnType<typeof drizzle>
  const read = (role: string, organization: string | null, work = sql`SELECT organization_id::text AS org, label FROM ${sql.raw(table)} WHERE label <> ${'none'} ORDER BY label`) =>
    db.transaction(async (tx) => {
      await tx.execute(sql.raw(`SET LOCAL ROLE ${role}`))
      await tx.execute(sql`SELECT set_config('app.current_org_id', ${organization ?? ''}, true)`)
      return Array.from((await tx.execute(work)) as unknown as Iterable<Record<string, unknown>>)
    })
  const named = async () => Array.from((await db.execute(sql.raw(`SELECT statement, (generic_plans + custom_plans)::int AS runs FROM pg_prepared_statements WHERE statement LIKE '%${table}%'`))) as unknown as Iterable<{ statement: string; runs: number }>)

  beforeAll(async () => {
    admin = postgres(URL!, { max: 1, onnotice: () => undefined })
    await admin.unsafe(`CREATE ROLE ${reader}; CREATE ROLE ${auditor};
      CREATE TABLE ${table}(organization_id uuid NOT NULL, label text NOT NULL);
      INSERT INTO ${table} VALUES ('${A}','a1'),('${A}','a2'),('${B}','b1');
      ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY; ALTER TABLE ${table} FORCE ROW LEVEL SECURITY;
      CREATE POLICY own ON ${table} TO ${reader} USING (organization_id::text = nullif(current_setting('app.current_org_id',true),''));
      CREATE POLICY none_yet ON ${table} TO ${auditor} USING (label = 'b1');
      GRANT USAGE ON SCHEMA public TO ${reader}, ${auditor}; GRANT SELECT ON ${table} TO ${reader}, ${auditor}; GRANT ${reader}, ${auditor} TO CURRENT_USER`)
    client = reusePlans(postgres(URL!, { max: 1, prepare: true, onnotice: () => undefined }))
    db = drizzle(client)
    serializeRawDates(client)
  }, 60_000)

  afterAll(async () => {
    await client?.end({ timeout: 5 }).catch(() => undefined)
    await admin?.unsafe(`DROP TABLE IF EXISTS ${table}; REVOKE USAGE ON SCHEMA public FROM ${reader}, ${auditor}; REVOKE ${reader}, ${auditor} FROM CURRENT_USER; DROP ROLE IF EXISTS ${reader}; DROP ROLE IF EXISTS ${auditor}`).catch(() => undefined)
    await admin?.end({ timeout: 5 }).catch(() => undefined)
  })

  it('answers each organization with its own rows only, on one connection and one kept plan', async () => {
    for (let round = 0; round < 12; round++) {
      expect((await read(reader, A)).map((r) => r.label)).toEqual(['a1', 'a2'])
      expect((await read(reader, B)).map((r) => r.label)).toEqual(['b1'])
      expect(await read(reader, null)).toEqual([])
    }
    const kept = await named()
    expect(kept).toHaveLength(1)
    expect(kept[0]!.runs).toBeGreaterThan(30)
  })

  it('honours the role of each transaction', async () => {
    for (let round = 0; round < 8; round++) {
      expect((await read(auditor, A)).map((r) => r.label)).toEqual(['b1'])
      expect((await read(reader, A)).map((r) => r.label)).toEqual(['a1', 'a2'])
    }
    expect(await named()).toHaveLength(1)
  })

  it('binds a null, a Date and an array as an unnamed statement does', async () => {
    const at = new Date('2026-11-02T23:30:12.531Z')
    for (let round = 0; round < 5; round++) {
      const value = round % 2 ? null : at
      const [row] = await read(reader, A, sql`SELECT to_char(${value}::timestamptz AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS.MS') AS at, 'a2' = ANY(${sql.param(['a1', 'a' + round])}::text[]) AS listed`)
      expect(row).toEqual({ at: round % 2 ? null : '2026-11-02 23:30:12.531', listed: round === 2 })
    }
  })

  it('recovers after the table changes shape: one refused transaction at most, then the new shape', async () => {
    const all = sql`SELECT * FROM ${sql.raw(table)} WHERE label = ${'a1'}`
    for (let round = 0; round < 4; round++) expect(await read(reader, A, all)).toEqual([{ organization_id: A, label: 'a1' }])
    await admin.unsafe(`ALTER TABLE ${table} ADD COLUMN note text DEFAULT 'added'`)
    const outcomes: unknown[] = []
    for (let round = 0; round < 3; round++) outcomes.push(await read(reader, A, all).catch((error: unknown) => (error as { cause?: { code?: string } }).cause?.code ?? 'refused'))
    expect(outcomes.filter((o) => !Array.isArray(o)).length).toBeLessThanOrEqual(1)
    expect(outcomes.at(-1)).toEqual([{ organization_id: A, label: 'a1', note: 'added' }])
  })
})
