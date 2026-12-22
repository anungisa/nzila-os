import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = new URL('../../../', import.meta.url)
const appRequire = createRequire(new URL('apps/union-eyes/package.json', root))
const ts = appRequire('typescript')
const parser = appRequire('libpg-query')
const sourceFile = new URL('./ue-proof-recovery-view-source.ts', import.meta.url)
const storageFile = new URL('apps/union-eyes/db/auth/decision-proof-recovery-storage.ts', root)
const parserFile = new URL('apps/union-eyes/scripts/lib/sql-census/parse.ts', root)
const helperSource = readFileSync(sourceFile, 'utf8')
const storageSource = readFileSync(storageFile, 'utf8')
const parserSource = readFileSync(parserFile, 'utf8')
function compiled(source, filename, imports) {
  const result = ts.transpileModule(source, { fileName: filename, reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } })
  assert.equal(result.diagnostics?.length ?? 0, 0)
  const module = { exports: {} }
  // Trusted source only, in the actual Node realm. The source constants are
  // data-only imports; parsing itself uses the genuine unchanged parser module.
  new Function('require', 'module', 'exports', result.outputText)(name => {
    if (Object.hasOwn(imports, name)) return imports[name]
    if (name.startsWith('node:')) return appRequire(name)
    throw Error('Unexpected source execution import: ' + name)
  }, module, module.exports)
  return module.exports
}
const literal = ts.createSourceFile('storage.ts', storageSource, ts.ScriptTarget.Latest, true).statements
  .filter(ts.isVariableStatement).flatMap(statement => [...statement.declarationList.declarations])
  .find(declaration => declaration.name.getText() === 'PROOF_RECOVERY_INVENTORY_DEFINITION')?.initializer
assert.ok(literal && ts.isStringLiteral(literal), 'actual source-owned literal deparse required')
const definition = literal.text
const parseApi = compiled(parserSource, fileURLToPath(parserFile), { 'libpg-query': parser })
const { planProofRecoveryViewSections: plan } = compiled(helperSource, fileURLToPath(sourceFile), {
  '../../../apps/union-eyes/scripts/lib/sql-census/parse': parseApi,
  '../../../apps/union-eyes/db/auth/decision-proof-recovery-storage': { PROOF_RECOVERY_INVENTORY_DEFINITION: definition },
})

const name = 'ue_decision_proof_recovery_inventory', id = 'public.' + name, owner = 'ue_v2_owner'
const fields = [
  ['decision_id', 'uuid'], ['organization_id', 'uuid'], ['claim_id', 'uuid'], ['envelope_sha256', 'text'],
  ['status', 'text'], ['attempts', 'integer'], ['failure_code', 'text'], ['recovery_generation', 'integer'],
  ['lifetime_attempts', 'integer'], ['generation_budget', 'integer'], ['active_recovery_id', 'uuid'],
  ['audit_record_id', 'uuid'], ['created_at', 'timestamp with time zone'],
]
function fixture() {
  const columns = fields.map(([name, type], index) => ({ position: index + 1, name, type, notnull: false,
    identity: '', generated: '', acl: null, collation: type === 'text' ? '"default"' : null }))
  const after = [
    { kind: 'relation', id, definition: { kind: 'v', owner, rls: false, force: false,
      acl: `{${owner}=arwdDxt/${owner},union_eyes_runtime=r/${owner},union_eyes_system=r/${owner}}` } },
    { kind: 'view', id, definition: { kind: 'v', definition, options: ['security_barrier=true', 'security_invoker=true'], columns } },
    ...columns.map(({ position: _position, name, ...column }) => ({ kind: 'column', id: id + '.' + name, definition: { ...column, default: null } })),
    { kind: 'type', id, definition: { kind: 'c', owner, category: 'C', base: null, element: null,
      relation: name, notnull: false, default: null, acl: null, input: 'record_in', output: 'record_out', collation: null } },
    { kind: 'type', id: 'public._' + name, definition: { kind: 'b', owner, category: 'A', base: null, element: name,
      relation: null, notnull: false, default: null, acl: null, input: 'array_in', output: 'array_out', collation: null } },
  ]
  const sections = [
    { type: 'TABLE', schema: 'public', name: 'unrelated', owner, sql: 'CREATE TABLE public.unrelated(id uuid);' },
    { type: 'VIEW', schema: 'public', name, owner,
      sql: `CREATE VIEW ${id} WITH (security_invoker='true',security_barrier='true') AS ${definition}\nALTER TABLE ${id} OWNER TO ${owner};` },
    { type: 'ACL', schema: 'public', name, owner,
      sql: `REVOKE ALL ON TABLE ${id} FROM PUBLIC; GRANT SELECT ON TABLE ${id} TO union_eyes_runtime; GRANT SELECT ON TABLE ${id} TO union_eyes_system;` },
  ]
  return { before: [], after, sections }
}
const run = value => plan(value.before, value.after, value.sections)
const mutate = work => { const value = fixture(); work(value); return value }
const denied = async (value, code) => assert.rejects(run(value), new RegExp('UE_PROOF_RECOVERY_VIEW_' + code))

test('plans only the source view and exact read-only ACL sections without changing caller objects', async () => {
  const value = fixture(), before = structuredClone(value)
  const result = await run(value)
  assert.deepEqual([...result.keys()], [1, 2])
  assert.equal(result.get(1).length, 2)
  assert.ok(result.get(1).every(statement => statement.phase === 'view' && statement.role === owner && statement.object === id))
  assert.ok(result.get(2).every(statement => statement.phase === 'target-acl' && statement.role === owner && statement.object === id))
  assert.deepEqual(value, before)
})
test('accepts either genuine owner grammar spelling only for the exact known view', async () => {
  const value = mutate(value => { value.sections[1].sql = value.sections[1].sql.replace('ALTER TABLE', 'ALTER VIEW') })
  assert.equal((await run(value)).get(1).length, 2)
})
test('accepts the actual pg_dump TABLE-qualified ACL TOC spelling', async () => {
  const value = mutate(value => { value.sections[2].name = 'TABLE ' + name })
  assert.equal((await run(value)).get(2).length, 3)
})
test('keeps source-exact already installed view and ACL as no-ops', async () => {
  const value = fixture(); value.before = structuredClone(value.after)
  assert.deepEqual([...await run(value)], [[1, []], [2, []]])
})
test('captures actual input bytes before asynchronous parsing', async () => {
  const value = fixture(), result = run(value)
  value.sections[1].sql = 'DROP VIEW ' + id
  value.after[1].definition.definition = 'SELECT 42'
  assert.equal((await result).get(1).length, 2)
})
test('does not take ownership of unrelated ordinary table sections when no view is expected', async () => {
  assert.equal((await plan([], [], [fixture().sections[0]])).size, 0)
})

for (const [label, change, code] of [
  ['query leaks a raw protected envelope', value => { value.sections[1].sql = value.sections[1].sql.replace('o.envelope_sha256', 'o.envelope') }, 'CREATE_SOURCE_AST_REQUIRED'],
  ['query drops tenant correlation', value => { value.sections[1].sql = value.sections[1].sql.replace('h.organization_id = o.organization_id AND ', '') }, 'CREATE_SOURCE_AST_REQUIRED'],
  ['query changes generation ordering', value => { value.sections[1].sql = value.sections[1].sql.replace('r.generation DESC', 'r.generation ASC') }, 'CREATE_SOURCE_AST_REQUIRED'],
  ['unknown underlying schema', value => { value.sections[1].sql = value.sections[1].sql.replace('FROM ue_decision_proof_obligations', 'FROM shadow.ue_decision_proof_obligations') }, 'CREATE_SOURCE_AST_REQUIRED'],
  ['replace existing query', value => { value.sections[1].sql = value.sections[1].sql.replace('CREATE VIEW', 'CREATE OR REPLACE VIEW') }, 'ADDITIVE_CREATE_REQUIRED'],
  ['missing invoker', value => { value.sections[1].sql = value.sections[1].sql.replace("security_invoker='true',", '') }, 'SOURCE_OPTIONS_REQUIRED'],
  ['definer interpretation', value => { value.sections[1].sql = value.sections[1].sql.replace("security_invoker='true'", "security_invoker='false'") }, 'SOURCE_OPTIONS_REQUIRED'],
  ['missing barrier', value => { value.sections[1].sql = value.sections[1].sql.replace(",security_barrier='true'", '') }, 'SOURCE_OPTIONS_REQUIRED'],
  ['duplicate options', value => { value.sections[1].sql = value.sections[1].sql.replace("security_barrier='true'", "security_invoker='true'") }, 'SOURCE_OPTIONS_REQUIRED'],
  ['extra statement', value => { value.sections[1].sql += '; DELETE FROM public.ue_decision_proof_obligations;' }, 'CREATE_AND_OWNER_ONLY_REQUIRED'],
  ['different owner', value => { value.sections[1].sql = value.sections[1].sql.replace('OWNER TO ue_v2_owner', 'OWNER TO union_eyes_runtime') }, 'EXACT_OWNER_STATEMENT_REQUIRED'],
  ['different owner target', value => { value.sections[1].sql = value.sections[1].sql.replace('ALTER TABLE public.' + name, 'ALTER TABLE public.other') }, 'EXACT_OWNER_STATEMENT_REQUIRED'],
  ['temporary view', value => { value.sections[1].sql = value.sections[1].sql.replace('CREATE VIEW public.', 'CREATE TEMP VIEW ') }, 'IDENTITY_REQUIRED'],
  ['materialized section', value => { value.sections[1].type = 'MATERIALIZED VIEW' }, 'DUMP_VIEW_SCOPE_REQUIRED'],
  ['unknown view', value => { value.sections[1].name = 'other' }, 'DUMP_VIEW_SCOPE_REQUIRED'],
  ['duplicate view section', value => { value.sections.push(structuredClone(value.sections[1])) }, 'SINGLE_SOURCE_VIEW_REQUIRED'],
  ['PUBLIC execution visibility', value => { value.sections[2].sql += ` GRANT SELECT ON TABLE ${id} TO PUBLIC;` }, 'ACL_READERS_REQUIRED'],
  ['grant option', value => { value.sections[2].sql = value.sections[2].sql.replace('TO union_eyes_runtime;', 'TO union_eyes_runtime WITH GRANT OPTION;') }, 'SELECT_ACL_ONLY_REQUIRED'],
  ['write privilege', value => { value.sections[2].sql = value.sections[2].sql.replace('GRANT SELECT', 'GRANT INSERT') }, 'SELECT_ACL_ONLY_REQUIRED'],
  ['column ACL', value => { value.sections[2].sql = value.sections[2].sql.replace('GRANT SELECT', 'GRANT SELECT(decision_id)') }, 'SELECT_ACL_ONLY_REQUIRED'],
  ['unrelated ACL target', value => { value.sections[2].sql = value.sections[2].sql.replace(id, 'public.other') }, 'IDENTITY_REQUIRED'],
  ['post-grant revoke', value => { value.sections[2].sql += ` REVOKE SELECT ON TABLE ${id} FROM union_eyes_runtime;` }, 'COMPLETE_SELECT_ACL_REQUIRED'],
  ['missing ACL evidence', value => { value.sections.pop() }, 'SINGLE_ACL_SECTION_REQUIRED'],
  ['forged source view metadata', value => { value.after[1].definition.definition = 'SELECT 1 AS decision_id' }, 'SOURCE_QUERY_REQUIRED'],
  ['forged invoker metadata', value => { value.after[1].definition.options = ['security_barrier=true'] }, 'INVOKER_BARRIER_REQUIRED'],
  ['forged catalogue grantor', value => { value.after[0].definition.acl = value.after[0].definition.acl.replaceAll('/ue_v2_owner', '/untrusted') }, 'EXACT_ACL_REQUIRED'],
  ['forged catalogue PUBLIC grant', value => { value.after[0].definition.acl = value.after[0].definition.acl.replace('}', `,=r/${owner}}`) }, 'EXACT_ACL_REQUIRED'],
  ['forged catalogue grant option', value => { value.after[0].definition.acl = value.after[0].definition.acl.replace('union_eyes_runtime=r/', 'union_eyes_runtime=r*/') }, 'EXACT_ACL_REQUIRED'],
  ['different section owner', value => { value.sections[1].owner = 'untrusted' }, 'DUMP_VIEW_SCOPE_REQUIRED'],
  ['different ACL section owner', value => { value.sections[2].owner = 'untrusted' }, 'ACL_OWNER_REQUIRED'],
  ['different explicit grantor', value => { value.sections[2].sql += ` GRANT SELECT ON TABLE ${id} TO union_eyes_runtime GRANTED BY untrusted;` }, 'ACL_GRANTOR_REQUIRED'],
  ['ordered column substitution', value => { value.after[1].definition.columns.reverse() }, 'SOURCE_COLUMN_SHAPE_REQUIRED'],
  ['cross-facet column type mismatch', value => { value.after[2].definition.type = 'text' }, 'COLUMN_FACET_BINDING_REQUIRED'],
  ['catalogue source type forgery', value => { value.after[1].definition.columns[0].type = 'text' }, 'SOURCE_COLUMN_SHAPE_REQUIRED'],
  ['pre-existing table collision', value => { value.before = [structuredClone(value.after[0])]; value.before[0].definition.kind = 'r' }, 'SOURCE_RELATION_REQUIRED'],
  ['pre-existing view drift', value => { value.before = structuredClone(value.after); value.before[1].definition.definition = 'SELECT 1' }, 'SOURCE_QUERY_REQUIRED'],
  ['pre-existing incomplete view metadata', value => { value.before = [structuredClone(value.after[0])] }, 'COMPLETE_UNIQUE_CATALOG_REQUIRED'],
  ['orphan ACL section', value => { value.after = []; value.sections.splice(1, 1) }, 'SINGLE_SOURCE_VIEW_REQUIRED'],
  ['unrelated source view facet', value => { value.after.push({ kind: 'view', id: 'public.other', definition: { kind: 'v' } }) }, 'UNKNOWN_OR_MATERIALIZED_REFUSED'],
  ['hidden second-header ACL', value => { value.sections.push({ type: 'ACL', schema: 'public', name: 'unrelated', owner, sql: `GRANT INSERT ON TABLE ${id} TO union_eyes_runtime;` }) }, 'UNBOUND_OWNED_OPERATION_REFUSED'],
  ['hidden unqualified ACL target', value => { value.sections.push({ type: 'ACL', schema: 'public', name: 'unrelated', owner, sql: `GRANT INSERT ON TABLE ${name} TO union_eyes_runtime;` }) }, 'UNBOUND_OWNED_OPERATION_REFUSED'],
  ['hidden Unicode-escaped identifier', value => { value.sections.push({ type: 'ACL', schema: 'public', name: 'unrelated', owner, sql: 'GRANT INSERT ON TABLE public.U&"ue_decision_proof_recovery_\\0069nventory" TO union_eyes_runtime;' }) }, 'UNBOUND_OWNED_OPERATION_REFUSED'],
  ['hidden schema-wide grant', value => { value.sections.push({ type: 'ACL', schema: 'public', name: 'unrelated', owner, sql: 'GRANT INSERT ON ALL TABLES IN SCHEMA public TO union_eyes_runtime;' }) }, 'UNBOUND_OWNED_OPERATION_REFUSED'],
  ['hidden schema-wide revoke', value => { value.sections.push({ type: 'ACL', schema: 'public', name: 'unrelated', owner, sql: 'REVOKE SELECT ON ALL TABLES IN SCHEMA public FROM union_eyes_runtime;' }) }, 'UNBOUND_OWNED_OPERATION_REFUSED'],
  ['hidden owner directive', value => { value.sections.push({ type: 'TABLE', schema: 'public', name: 'unrelated', owner, sql: `ALTER VIEW ${id} OWNER TO union_eyes_runtime;` }) }, 'UNBOUND_OWNED_OPERATION_REFUSED'],
  ['hidden drop directive', value => { value.sections.push({ type: 'TABLE', schema: 'public', name: 'unrelated', owner, sql: `DROP VIEW ${id};` }) }, 'UNBOUND_OWNED_OPERATION_REFUSED'],
  ['hidden composite type grant', value => { value.sections.push({ type: 'ACL', schema: 'public', name: 'unrelated', owner, sql: `GRANT USAGE ON TYPE ${id} TO PUBLIC;` }) }, 'UNBOUND_OWNED_OPERATION_REFUSED'],
  ['extra column default facet', value => { value.after.push({ kind: 'column_default', id: id + '.decision_id', definition: { expression: 'gen_random_uuid()' } }) }, 'EXTRA_CATALOG_FACET_REFUSED'],
  ['extra policy facet', value => { value.after.push({ kind: 'policy', id: id + '.unrelated', definition: {} }) }, 'EXTRA_CATALOG_FACET_REFUSED'],
  ['extra actual regclass-style trigger facet', value => { value.after.push({ kind: 'trigger', id: name + '.unrelated', definition: {} }) }, 'EXTRA_CATALOG_FACET_REFUSED'],
  ['extra actual regclass-style constraint facet', value => { value.after.push({ kind: 'constraint', id: name + '.unrelated', definition: {} }) }, 'EXTRA_CATALOG_FACET_REFUSED'],
  ['extra unknown facet', value => { value.after.push({ kind: 'unknown', id, definition: {} }) }, 'EXTRA_CATALOG_FACET_REFUSED'],
  ['missing composite type', value => { value.after.splice(15, 1) }, 'COMPLETE_UNIQUE_CATALOG_REQUIRED'],
  ['forged composite type owner', value => { value.after[15].definition.owner = 'untrusted' }, 'SOURCE_COMPOSITE_TYPES_REQUIRED'],
  ['forged automatic array element', value => { value.after[16].definition.element = 'other' }, 'COMPOSITE_TYPE_REFERENCE_REQUIRED'],
  ['forged automatic array ACL', value => { value.after[16].definition.acl = '{=U/ue_v2_owner}' }, 'SOURCE_COMPOSITE_TYPES_REQUIRED'],
]) test('refuses ' + label, async () => denied(mutate(change), code))

test('allows only the explicit public RangeVar qualification equivalence', async () => {
  const value = mutate(value => { value.sections[1].sql = value.sections[1].sql
    .replaceAll('FROM ue_decision_proof_obligations', 'FROM public.ue_decision_proof_obligations')
    .replaceAll('FROM ue_decision_proof_recovery_attempts', 'FROM public.ue_decision_proof_recovery_attempts') })
  assert.equal((await run(value)).get(1).length, 2)
})
test('does not interpret a function-body string or comment as an executed owned identifier', async () => {
  const value = fixture()
  value.sections.push({ type: 'FUNCTION', schema: 'public', name: 'unrelated()', owner,
    sql: `-- GRANT INSERT ON TABLE ${id} TO PUBLIC;\nCREATE FUNCTION public.unrelated() RETURNS text LANGUAGE sql AS $$SELECT '${id}'::text$$;` })
  assert.deepEqual([...await run(value)].map(([index]) => index), [1, 2])
})
test('executed source inputs remain byte-identical after the test population', () => {
  assert.equal(readFileSync(sourceFile, 'utf8'), helperSource)
  assert.equal(readFileSync(storageFile, 'utf8'), storageSource)
  assert.equal(readFileSync(parserFile, 'utf8'), parserSource)
})
