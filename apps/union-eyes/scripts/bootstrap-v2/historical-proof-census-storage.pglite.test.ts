import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { generateDrizzleJson, generateMigration } from 'drizzle-kit/api'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { afterAll, beforeAll, expect, it } from 'vitest'
import * as applicationSchema from '../../db/schema'
import { historicalProofCensusState, historicalProofObservations } from '../../db/schema/historical-proof-census-schema'
import { historicalProofCensusEntries } from '../../db/rls-storage-authority/historical-proof-census'
import { HISTORICAL_PROOF_CENSUS_GUARDS as guard } from '../../db/auth/historical-proof-census-guards'
import { currentEnterpriseWorkflowGuards } from '../../db/auth/enterprise-workflow-guards'
import { inspectPhysicalGuards, physicalGuardViolations, planPhysicalGuards } from '../../db/auth/physical-guard-catalog'
import { projectCurrentCompilerSecurity } from '../../../../tooling/scripts/lib/union-eyes-current-security-contract'
import { policySourceInputs } from '../../../../tooling/scripts/lib/union-eyes-policy-source-contract'
import { assertDrizzleFamilyReachability } from './declared-family-projection'
import { compileSecurity } from './security'
import { hash, type V2Plan } from './source'

const declaration = 'apps/union-eyes/db/schema/historical-proof-census-schema.ts'
const declarations = [historicalProofCensusState, historicalProofObservations]
const tables = declarations.map(value => {
  const config = getTableConfig(value)
  return { name: config.name, source: declaration, sourceDigest: '',
    authority: historicalProofCensusEntries.find(entry => entry.table === config.name),
    columns: config.columns.map(column => ({ name: column.name, notNull: column.notNull, type: column.getSQLType() })), foreignKeys: [] }
})
const security = compileSecurity({ tables, securityBlockers: [] } as unknown as V2Plan)
const forward = readFileSync(new URL('../../db/migrations-platform/0132_historical_proof_census.sql', import.meta.url), 'utf8')
let canonical: PGlite, migrated: PGlite
beforeAll(async () => {
  canonical = new PGlite(); migrated = new PGlite()
  for (const db of [canonical, migrated]) await db.exec(`CREATE ROLE ue_v2_owner NOLOGIN;
    CREATE ROLE union_eyes_runtime NOLOGIN; CREATE ROLE union_eyes_system NOLOGIN;
    ALTER SCHEMA public OWNER TO ue_v2_owner; SET ROLE ue_v2_owner;`)
  const empty = generateDrizzleJson({})
  const declared = generateDrizzleJson({ historicalProofCensusState, historicalProofObservations })
  for (const statement of await generateMigration(empty, declared)) await canonical.exec(statement)
  for (const statement of security.statements.filter(statement => tables.some(table => statement.includes(table.name)))) await canonical.exec(statement)
  for (const statement of planPhysicalGuards(guard, await inspectPhysicalGuards(guard, async sql => (await canonical.query(sql)).rows)).statements)
    await canonical.exec(statement)
  await migrated.exec(forward)
})
afterAll(async () => { await canonical?.close(); await migrated?.close() })

it('projects both canonical declarations with exact forward storage, policies and exclusive physical guards', async () => {
  assertDrizzleFamilyReachability('historical-proof-census', declarations, applicationSchema)
  expect(currentEnterpriseWorkflowGuards(tables).find(contract => contract.source === guard.source)).toEqual(guard)
  expect(hash(forward)).toBe(guard.references[0].sha256)
  expect(security.rules).toEqual(expect.arrayContaining(tables.map(table => expect.objectContaining({ table: table.name,
    classification: 'SYSTEM_ONLY', status: 'COMPLETE', runtimePrivileges: [], systemPrivileges: table.authority!.requiredSystemPrivileges }))))
  const catalog = `SELECT c.relname,
    (SELECT jsonb_object_agg(a.attname, ARRAY[format_type(a.atttypid,a.atttypmod), a.attnotnull::text, pg_get_expr(d.adbin,d.adrelid)])
      FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
      WHERE a.attrelid=c.oid AND a.attnum>0) AS columns,
    (SELECT jsonb_object_agg(conname, pg_get_constraintdef(oid)) FROM pg_constraint WHERE conrelid=c.oid) AS constraints
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname IN ('ue_historical_proof_census_state','ue_historical_proof_observations') ORDER BY c.relname`
  expect((await canonical.query(catalog)).rows).toEqual((await migrated.query(catalog)).rows)
  for (const db of [canonical, migrated]) {
    expect(await physicalGuardViolations(guard, async sql => (await db.query(sql)).rows)).toEqual([])
  }
  const current = await projectCurrentCompilerSecurity(security.statements)
  const future = await projectCurrentCompilerSecurity([forward])
  expect(current.tableGrants).toEqual(future.tableGrants)
  const scope = tables.map(table => `public.${table.name}`)
  expect((await policySourceInputs(security.statements, scope, tables)).sourceSha256)
    .toBe((await policySourceInputs([forward], scope, tables)).sourceSha256)
})

it('refuses physical drift rather than treating a new table name as an authority boundary', async () => {
  await migrated.exec('DROP TRIGGER ue_historical_proof_observation_no_truncate ON public.ue_historical_proof_observations')
  expect((await physicalGuardViolations(guard, async sql => (await migrated.query(sql)).rows)).length).toBeGreaterThan(0)
})
