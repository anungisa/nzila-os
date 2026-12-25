import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite, type Transaction } from '@electric-sql/pglite'
import { generateDrizzleJson, generateMigration } from 'drizzle-kit/api'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as applicationSchema from '../../db/schema'
import { claims } from '../../db/schema/claims-schema'
import { decisionProofObligations } from '../../db/schema/decision-proof-obligations-schema'
import { organizations } from '../../db/schema-organizations'
import { registeredSecurityCompanions } from '../../db/auth/security-companions'
import { CASE_DOMAIN_ROW_CURRENT_BODY } from '../../db/auth/case-primary-domain-guards'
import { currentEnterpriseWorkflowGuards } from '../../db/auth/enterprise-workflow-guards'
import { compileGuardFunction, inspectPhysicalGuards, planPhysicalGuards } from '../../db/auth/physical-guard-catalog'
import { DECISION_PROOF_OBLIGATION_COLUMNS, decisionProofObligationEntry } from '../../db/rls-storage-authority/decision-proof-obligations'
import { projectCurrentCompilerSecurity } from '../../../../tooling/scripts/lib/union-eyes-current-security-contract'
import { policySourceInputs } from '../../../../tooling/scripts/lib/union-eyes-policy-source-contract'
import { assertDrizzleFamilyReachability } from './declared-family-projection'
import { projectSourcePhysicalTriggers } from './physical-trigger-source'
import { compileSecurity } from './security'
import { canonicalDeclarationIndexName, hash, type SourceTable, type V2Plan } from './source'

const declaration = 'apps/union-eyes/db/schema/decision-proof-obligations-schema.ts'
const table = decisionProofObligationEntry.table
const names = [claims, decisionProofObligations].map(value => ({ name: getTableConfig(value).name }))
const describeSource = (value: typeof claims | typeof decisionProofObligations): SourceTable => {
  const config = getTableConfig(value)
  return {
    name: config.name,
    source: config.name === table ? declaration : 'synthetic_case_parent',
    sourceDigest: '',
    authority: config.name === table ? decisionProofObligationEntry : null,
    columns: config.columns.map(column => ({ name: column.name, notNull: column.notNull, type: column.getSQLType() })),
    foreignKeys: [],
  }
}
const authPlan = {
  tables: [describeSource(decisionProofObligations), describeSource(claims)], securityBlockers: [],
  authExecution: {},
} as V2Plan
const companions = registeredSecurityCompanions(names)
const companion = companions.find(entry => entry.id === 'decision-proof-obligations')!
const guard = currentEnterpriseWorkflowGuards(names).find(entry => entry.tables.includes(table))!
const forward = readFileSync(new URL('../../db/migrations-platform/0130_decision_proof_obligations.sql', import.meta.url), 'utf8')
const verifiedRls = readFileSync(new URL('../../db/migrations-cache/0091_decision_proof_obligations_rls.sql', import.meta.url), 'utf8')
const org = randomUUID()
const foreignOrg = randomUUID()
const actor = 'synthetic-user'
const digest = 'a'.repeat(64)
let canonical: PGlite
let forwardDb: PGlite

async function prerequisites(db: PGlite) {
  await db.exec(`
    CREATE ROLE ue_v2_owner NOLOGIN;
    CREATE ROLE union_eyes_runtime NOLOGIN;
    CREATE ROLE union_eyes_system NOLOGIN;
    CREATE SCHEMA user_management AUTHORIZATION ue_v2_owner;
    ALTER SCHEMA public OWNER TO ue_v2_owner;
    SET ROLE ue_v2_owner;
    CREATE TABLE organizations (id uuid PRIMARY KEY);
    CREATE TABLE claims (claim_id uuid PRIMARY KEY, organization_id uuid NOT NULL REFERENCES organizations(id),
      status text NOT NULL, resolution_outcome text, metadata jsonb);
    GRANT USAGE ON SCHEMA public TO union_eyes_runtime,union_eyes_system;
    GRANT USAGE ON SCHEMA user_management TO union_eyes_runtime;
    GRANT SELECT, INSERT, UPDATE ON claims TO union_eyes_runtime;
    CREATE FUNCTION user_management.auth_business_org_authorized(uuid,text[]) RETURNS boolean
      LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('test.verified_org',true),'')=$1::text$$;
    CREATE FUNCTION public.ue_case_domain_row_current(row_xmin xid) RETURNS boolean
      LANGUAGE plpgsql VOLATILE AS $guard$${CASE_DOMAIN_ROW_CURRENT_BODY}$guard$;
    INSERT INTO organizations VALUES ('${org}'), ('${foreignOrg}');
  `)
}

beforeAll(async () => {
  canonical = new PGlite()
  forwardDb = new PGlite()
  await Promise.all([prerequisites(canonical), prerequisites(forwardDb)])
  const parentSnapshot = generateDrizzleJson({ claims, organizations })
  const installed = generateDrizzleJson({ claims, organizations, decisionProofObligations })
  const snapshot = installed.tables[`public.${table}`] as { indexes: Record<string, { name: string }> }
  snapshot.indexes = Object.fromEntries(Object.values(snapshot.indexes).map(index => {
    const name = canonicalDeclarationIndexName(table, index)
    return [name, { ...index, name }]
  }))
  for (const statement of await generateMigration(parentSnapshot, installed)) await canonical.exec(statement)
  for (const statement of compileSecurity(authPlan).statements.filter(sql => sql.includes(table) || sql.includes('ON SCHEMA public')))
    await canonical.exec(statement)
  for (const statement of planPhysicalGuards(guard, await inspectPhysicalGuards(guard, async sql => (await canonical.query(sql)).rows)).statements)
    await canonical.exec(statement)
  await canonical.exec(companion.compile())
  await forwardDb.transaction(async tx => {
    await tx.exec(forward)
    await tx.exec(verifiedRls)
  })
  await Promise.all([canonical.exec('RESET ROLE'), forwardDb.exec('RESET ROLE')])
})
afterAll(async () => {
  await Promise.all([canonical?.close(), forwardDb?.close()])
})

function withRole<T>(db: PGlite, role: 'union_eyes_runtime' | 'union_eyes_system', work: (tx: Transaction) => Promise<T>, activeOrg = org, verifiedOrg = org) {
  return db.transaction(async tx => {
    await tx.exec(`SET LOCAL ROLE ${role}`)
    await tx.query(`SELECT set_config('app.current_org_id',$1,true), set_config('app.current_user_id',$2,true), set_config('test.verified_org',$3,true)`, [activeOrg, actor, verifiedOrg])
    return work(tx)
  })
}
function fixture(operation: 'intake' | 'escalation', activeOrg = org, proofActor = actor) {
  const claimId = randomUUID(), decisionId = randomUUID()
  const decisionType = operation === 'intake' ? 'union.grievance.intake.submitted' : 'union.case.escalated'
  const envelope = {
    system: 'platform-nar', version: 'ue.platform-decision-envelope.v1', decisionId, decisionType, envelopeDigest: digest,
    decision: { id: decisionId, organizationId: activeOrg, resourceId: claimId,
      actor: { id: proofActor, type: 'user' }, outcome: { status: 'approved' } },
  }
  return {
    claimId, decisionId,
    mutate: (tx: Transaction) => tx.query(`INSERT INTO public.claims VALUES ($1,$2,$3,$4,$5::jsonb)`, [
      claimId, activeOrg, operation === 'intake' ? 'submitted' : 'resolved', operation === 'intake' ? null : 'escalated_to_grievance',
      JSON.stringify({ [operation === 'intake' ? 'decision_proof' : 'escalationDecisionProof']: envelope }),
    ]),
    enroll: (tx: Transaction) => tx.query(`INSERT INTO public.${table}
      (decision_id,organization_id,claim_id,operation,actor_id,envelope,envelope_sha256)
      VALUES ($1,$2,$3,$4,$5,$6,$7)`, [decisionId, activeOrg, claimId, operation, proofActor, JSON.stringify(envelope), digest]),
  }
}

it('projects the actual application declaration, compiler order, and exclusive physical reference', async () => {
  assertDrizzleFamilyReachability('decision-proof-obligations', [decisionProofObligations], applicationSchema)
  expect(companions.indexOf(companion)).toBeGreaterThan(companions.findIndex(entry => entry.id === 'case-domain'))
  expect(guard.references[0].sha256).toBe(hash(forward))
  expect(() => compileSecurity({ ...authPlan, authExecution: undefined })).toThrow('UE_V2_CANONICAL_DECISION_PROOF_STORAGE_REQUIRED')
  expect(compileSecurity(authPlan).rules.find(rule => rule.table === table)).toMatchObject({
    runtimePrivileges: [], systemPrivileges: [], systemUpdateColumns: DECISION_PROOF_OBLIGATION_COLUMNS.systemUpdate,
  })
  const catalog = `SELECT
    (SELECT jsonb_object_agg(a.attname, ARRAY[format_type(a.atttypid,a.atttypmod), a.attnotnull::text, pg_get_expr(d.adbin,d.adrelid)])
      FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
      WHERE a.attrelid='public.${table}'::regclass AND a.attnum>0) AS columns,
    (SELECT jsonb_object_agg(conname, pg_get_constraintdef(oid)) FROM pg_constraint WHERE conrelid='public.${table}'::regclass) AS constraints,
    (SELECT jsonb_object_agg(indexrelid::regclass::text,pg_get_indexdef(indexrelid)) FROM pg_index WHERE indrelid='public.${table}'::regclass) AS indexes`
  expect((await canonical.query(catalog)).rows).toEqual((await forwardDb.query(catalog)).rows)
})

it('feeds literal policies, column privileges, and both triggers through the admission source compilers', async () => {
  const programs = [
    ...compileSecurity(authPlan).statements,
    ...guard.functions.flatMap(compileGuardFunction),
    companion.compile(),
  ]
  const current = await projectCurrentCompilerSecurity(programs)
  expect(current.tableGrants.filter(grant => grant.table === table)).toEqual([])
  const forwardProjection = await projectCurrentCompilerSecurity([forward, verifiedRls])
  expect(current.columnGrants.filter(grant => grant.table === table)).toEqual(forwardProjection.columnGrants)
  expect(current.functions.find(fn => fn.name === guard.functions[0].name))
    .toEqual(forwardProjection.functions.find(fn => fn.name === guard.functions[0].name))
  const scope = [`public.${table}`]
  const policy = await policySourceInputs(programs, scope, authPlan.tables)
  const forwardPolicy = await policySourceInputs([forward, verifiedRls], scope, authPlan.tables)
  expect(policy.sourceSha256).toBe(forwardPolicy.sourceSha256)
  const triggers = await projectSourcePhysicalTriggers([guard], [], { [`public.${table}`]: 'ue_v2_owner' })
  expect(triggers).toMatchObject([
    { name: 'ue_decision_proof_obligation_guard', exclusive: true, tgtype: 31 },
    { name: 'ue_decision_proof_obligation_no_truncate', exclusive: true, tgtype: 34 },
  ])
})

describe.each(['canonical source', 'forward pair'])('%s', path => {
  const current = () => path === 'canonical source' ? canonical : forwardDb

  it('binds enrollment to a verified actor, tenant, and live transaction, with neither tenant reads nor replay', async () => {
    const db = current()
    for (const [activeOrg, verifiedOrg, proofActor] of [[org, '', actor], [foreignOrg, org, actor], [org, org, 'other-actor']]) {
      const denied = fixture('intake', activeOrg, proofActor)
      await expect(withRole(db, 'union_eyes_runtime', async tx => {
        await denied.mutate(tx)
        await denied.enroll(tx)
      }, org, verifiedOrg)).rejects.toThrow(/row-level security/)
    }
    const previous = fixture('escalation')
    await withRole(db, 'union_eyes_runtime', previous.mutate)
    await expect(withRole(db, 'union_eyes_runtime', previous.enroll)).rejects.toThrow(/row-level security/)
    const live = fixture('escalation')
    await expect(withRole(db, 'union_eyes_runtime', async tx => {
      await live.mutate(tx)
      await live.enroll(tx)
      throw new Error('synthetic parent rejection')
    })).rejects.toThrow('synthetic parent rejection')
    expect((await db.query(`SELECT 1 FROM public.${table} WHERE decision_id=$1`, [live.decisionId])).rows).toEqual([])
    await withRole(db, 'union_eyes_runtime', async tx => { await live.mutate(tx); await live.enroll(tx) })
    await expect(withRole(db, 'union_eyes_runtime', tx => tx.query(`SELECT decision_id FROM public.${table}`))).rejects.toThrow('permission denied')
  })

  it('projects exact owner ACLs and allows only guarded worker transitions', async () => {
    const db = current()
    expect(companion.inspect((await db.query(companion.catalogQuery)).rows)).toEqual([])
    expect(planPhysicalGuards(guard, await inspectPhysicalGuards(guard, async sql => (await db.query(sql)).rows)).statements).toEqual([])
    const live = fixture('intake')
    await withRole(db, 'union_eyes_runtime', async tx => { await live.mutate(tx); await live.enroll(tx) })
    const worker = <T>(work: (tx: Transaction) => Promise<T>) => withRole(db, 'union_eyes_system', work)
    await expect(worker(tx => tx.query(`SELECT failure_code FROM public.${table}`))).rejects.toThrow('permission denied')
    await expect(worker(tx => tx.query(`UPDATE public.${table} SET envelope='{}'`))).rejects.toThrow('permission denied')
    await expect(worker(tx => tx.query(`UPDATE public.${table} SET status='settled' WHERE decision_id=$1`, [live.decisionId])))
      .rejects.toThrow('UE_DECISION_PROOF_OBLIGATION_TRANSITION_REFUSED')
    const result = await worker(tx => tx.query(`WITH candidate AS (
      SELECT decision_id FROM public.${table} WHERE decision_id=$1 FOR UPDATE SKIP LOCKED
    ) UPDATE public.${table} o SET status='processing', attempts=o.attempts+1, lease_id=$2,
      lease_expires_at=statement_timestamp()+interval '5 minutes' FROM candidate WHERE o.decision_id=candidate.decision_id RETURNING o.status`,
    [live.decisionId, randomUUID()]))
    expect(result.rows).toEqual([{ status: 'processing' }])
    await expect(db.exec(`TRUNCATE public.${table}`)).rejects.toThrow('UE_DECISION_PROOF_OBLIGATION_RETAINED')
  })
})
