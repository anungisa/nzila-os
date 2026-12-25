/** Real SQL owner/ACL regression in PGlite; never native PostgreSQL qualification.
 * Synthetic empty referenced tables and false-returning authority prerequisites
 * are fixture ports only. The production compiler, catalogue query, inspector,
 * SQL role change and ACL engine are executed without owner/ACL substitutions.
 * Complete independent policy admission remains explicitly outside this test.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const root = new URL('../../../', import.meta.url)
const require = createRequire(new URL('apps/union-eyes/package.json', root))
const ts = require('typescript')
const pgCore = require('drizzle-orm/pg-core')
const { PGlite } = require('@electric-sql/pglite')
const owner = 'ue_v2_owner', inventory = 'ue_decision_proof_recovery_inventory'
const source = relative => readFileSync(new URL(relative, root), 'utf8')
function compile(text, filename, ports = {}) {
  const result = ts.transpileModule(text, { fileName: filename, reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } })
  assert.deepEqual(result.diagnostics, [])
  const module = { exports: {} }
  new Function('require', 'module', 'exports', result.outputText)(name => {
    if (Object.hasOwn(ports, name)) return ports[name]
    if (['drizzle-orm', 'drizzle-orm/pg-core'].includes(name)) return require(name)
    throw Error('Unexpected owner regression import: ' + name)
  }, module, module.exports)
  return module.exports
}
// Select unchanged declarations with TypeScript's parser. No implementation or
// expected SQL is re-authored here, and unused event-guard/database imports run no IO.
function declarations(text, names, filename) {
  const file = ts.createSourceFile(filename, text, ts.ScriptTarget.Latest, true)
  const selected = file.statements.filter(statement =>
    ts.isFunctionDeclaration(statement) && names.includes(statement.name?.text) ||
    ts.isVariableStatement(statement) && statement.declarationList.declarations.some(declaration => names.includes(declaration.name.getText(file))))
  assert.equal(selected.length, names.length)
  return selected.map(statement => statement.getText(file)).join('\n')
}
const authority = compile(declarations(source('apps/union-eyes/db/auth/decision-proof-recovery-authority.ts'),
  ['PROOF_RECOVERY_READER', 'PROOF_RECOVERY_READER_COLUMNS'], 'authority.ts'), 'authority.ts')
const session = compile(declarations(source('apps/union-eyes/db/auth/business-session-policy.ts'),
  ['BUSINESS_SESSION_POLICY', 'BUSINESS_SESSION_PREDICATE', 'quoted', 'compileBusinessSessionPolicy'], 'session.ts'), 'session.ts')
const obligations = pgCore.pgTable('ue_decision_proof_obligations', { decisionId: pgCore.uuid('decision_id').primaryKey() })
const schema = compile(source('apps/union-eyes/db/schema/decision-proof-recovery-schema.ts'), 'schema.ts', {
  './decision-proof-obligations-schema': { decisionProofObligations: obligations },
})
const exitRoles = compile(source('apps/union-eyes/db/auth/institution-exit-roles.ts'), 'exit-roles.ts')
const exitComposition = compile(source('apps/union-eyes/db/auth/institution-exit-composition.ts'), 'exit-composition.ts', {
  './institution-exit-roles': exitRoles,
})
const storageSource = source('apps/union-eyes/db/auth/decision-proof-recovery-storage.ts')
const storage = compile(storageSource, 'storage.ts', {
  '../schema/decision-proof-recovery-schema': schema,
  './decision-proof-recovery-authority': authority,
  './business-session-policy': session,
  './institution-exit-composition': exitComposition,
  '../../../../tooling/scripts/lib/union-eyes-policy-source-contract': {
    completePolicySourceViolations() { throw Error('Independent policy admission is outside this owner/ACL regression') },
  },
})
const ownerAtom = `ALTER VIEW public.${inventory} OWNER TO ${owner};`
const currentProgramme = storage.compileProofRecoveryStorageSql()
assert.equal(currentProgramme.split(ownerAtom).length, 2, 'one explicit source-owned view owner atom required')
const predecessorProgramme = currentProgramme.replace(ownerAtom, '')
const independentPolicyGap = 'independently bound complete recovery policy source required'
const viewOwnerGap = 'recovery owner or relation kind differs: ' + inventory
const viewAclGap = 'exact recovery table ACL required: ' + inventory
const q = name => '"' + name.replaceAll('"', '""') + '"'

async function fixture(programme, canonicalCreator = false) {
  const db = new PGlite()
  try {
    await db.exec(`CREATE ROLE ${owner} NOLOGIN NOINHERIT; CREATE ROLE union_eyes_runtime NOLOGIN;
      CREATE ROLE union_eyes_system NOLOGIN; CREATE ROLE ${authority.PROOF_RECOVERY_READER} NOLOGIN;
      GRANT USAGE,CREATE ON SCHEMA public TO ${owner}; CREATE SCHEMA user_management;
      GRANT USAGE ON SCHEMA user_management TO ${owner};
      CREATE FUNCTION user_management.auth_business_org_authorized(uuid,text[]) RETURNS boolean LANGUAGE sql AS 'SELECT false';
      CREATE FUNCTION public.ue_decision_proof_recovery_actor(uuid,uuid,uuid,text) RETURNS boolean LANGUAGE sql AS 'SELECT false';
      CREATE TABLE public.ue_decision_proof_obligations(decision_id uuid,organization_id uuid,claim_id uuid,
        envelope_sha256 text,status text,attempts integer,failure_code text,created_at timestamptz,audit_record_id uuid,finished_at timestamptz);
      ALTER TABLE public.ue_decision_proof_obligations OWNER TO ${owner};`)
    for (const table of [schema.decisionProofRecoveryRequests, schema.decisionProofRecoveryAttempts, schema.decisionProofAttemptEvents]) {
      const config = pgCore.getTableConfig(table)
      await db.exec(`CREATE TABLE public.${q(config.name)} (${config.columns.map(column => q(column.name) + ' ' + column.getSQLType()).join(',')});
        ALTER TABLE public.${q(config.name)} OWNER TO ${owner};`)
      const columns = authority.PROOF_RECOVERY_READER_COLUMNS[config.name]
      if (columns) await db.exec(`GRANT SELECT (${columns.map(q).join(',')}) ON public.${q(config.name)} TO ${authority.PROOF_RECOVERY_READER};`)
    }
    const creator = (await db.query('SELECT current_user AS name')).rows[0].name
    assert.notEqual(creator, owner, 'fresh author uses a real distinct creator, as the hosted postgres constructor does')
    if (canonicalCreator) await db.exec('SET ROLE ' + owner)
    await db.exec(programme)
    await db.exec('RESET ROLE')
    const rows = (await db.query(storage.PROOF_RECOVERY_STORAGE_CATALOG_QUERY)).rows
    const failures = storage.proofRecoveryStorageViolations(rows)
    return { db, rows, failures, creator }
  } catch (error) { await db.close(); throw error }
}

test('the prior programme reproduces wrong creator ownership and grantor under the real SQL engine', async () => {
  const result = await fixture(predecessorProgramme)
  try {
    const view = result.rows.find(row => row.relname === inventory)
    assert.equal(view.owner, result.creator)
    assert.deepEqual(view.table_acl.map(value => value[2]), [result.creator, result.creator])
    assert.deepEqual([...result.failures].sort(), [independentPolicyGap, viewOwnerGap, viewAclGap].sort())
  } finally { await result.db.close() }
})

test('the actual corrected compiler converges view owner and SELECT grantors before admission', async () => {
  for (const canonicalCreator of [false, true]) {
    const result = await fixture(currentProgramme, canonicalCreator)
    try {
      const view = result.rows.find(row => row.relname === inventory)
      assert.equal(view.owner, owner)
      assert.deepEqual(view.table_acl.map(value => value[2]), [owner, owner])
      assert.deepEqual(result.failures, [independentPolicyGap], 'all actual storage owner/ACL/view/RLS checks pass; complete source-policy qualification is not claimed')
    } finally { await result.db.close() }
  }
})

test('the unchanged production inspector refuses an actual later wrong-owner mutation', async () => {
  const result = await fixture(currentProgramme)
  try {
    await result.db.exec(`ALTER VIEW public.${inventory} OWNER TO ${q(result.creator)}`)
    const rows = (await result.db.query(storage.PROOF_RECOVERY_STORAGE_CATALOG_QUERY)).rows
    assert.ok(storage.proofRecoveryStorageViolations(rows).includes(viewOwnerGap))
  } finally { await result.db.close() }
})
