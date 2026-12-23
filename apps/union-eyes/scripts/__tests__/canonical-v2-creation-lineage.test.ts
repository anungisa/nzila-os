/** Source-object tests only. The partial synthetic fixture combines a stale
 * committed plan with real current declarations/creator APIs/compiler bytes; it is not an
 * admitted plan, database observation or bootstrap/native execution receipt. */
import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { beforeAll, expect, it } from 'vitest'
import { generateDrizzleJson, generateMigration } from 'drizzle-kit/api'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { storageAuthorityManifest } from '../../db/rls-storage-authority-manifest'
import { sourceForeignKeyColumns } from '../bootstrap-v2/foreign-key-groups'
import { canonicalConstructorDeclarations } from '../bootstrap-v2/canonical-constructor-declarations'
import { followonSourceProgrammes, renderFollowonSource } from '../bootstrap-v2/followon-source-programmes'
import { canonicalCreationRequiredSources, verifyCanonicalCreationInputs, registeredPlatformMigrationFiles,
  CANONICAL_CREATION_PLAN_PATH } from '../bootstrap-v2/canonical-creation-lineage'
import type { V2Plan } from '../bootstrap-v2/source'

const ROOT = path.resolve(__dirname, '../../../..')
const sha = (value: string) => createHash('sha256').update(value).digest('hex')
type MutableInputs={planText:string;sourceFiles:Record<string,string>;artifacts:Record<string,string>}
let fixture: MutableInputs
beforeAll(async () => {
  const plan = JSON.parse(readFileSync(path.join(ROOT, CANONICAL_CREATION_PLAN_PATH), 'utf8')) as V2Plan
  const sourceFiles = Object.fromEntries(canonicalCreationRequiredSources().map(file => [file, readFileSync(path.join(ROOT, file), 'utf8')]))
  for (const [file, bytes] of Object.entries(sourceFiles)) plan.sourceCommitments[file] = sha(bytes)
  for (const table of plan.tables) if (sourceFiles[table.source]) table.sourceDigest = sha(sourceFiles[table.source])
  for (const statement of plan.statements) if (sourceFiles[statement.source]) statement.sourceDigest = sha(sourceFiles[statement.source])
  // Explicit SYNTHETIC SOURCE_UNIT_ONLY fixture: refresh only the closed29
  // declarations/owned source hashes using the real creator APIs. Even when
  // its base is an admitted851 plan, this patched fixture does not qualify
  // that full plan, physical state or a producer workflow.
  const declarations = [...followonSourceProgrammes({ tables: [] }).flatMap(producer => producer.declarations ?? []), ...canonicalConstructorDeclarations()]
  for (const declaration of declarations) {
    const config = getTableConfig(declaration.table), sourceDigest = sha(sourceFiles[declaration.source])
    plan.tables = plan.tables.filter(table => table.name !== config.name)
    plan.tables.push({ name: config.name, source: declaration.source, sourceDigest,
      columns: config.columns.map(column => ({ name: column.name, type: column.getSQLType(), notNull: column.notNull })),
      authority: storageAuthorityManifest.find(entry => entry.table === config.name) ?? null,
      foreignKeys: config.foreignKeys.flatMap(key => {
        const ref = key.reference()
        return sourceForeignKeyColumns(ref.columns.map(column => column.name), ref.foreignColumns.map(column => column.name), getTableConfig(ref.foreignTable).name)
      }) })
    plan.statements = plan.statements.filter(statement => !statement.canonicalId.startsWith(`CURRENT_DECLARATION:public.${config.name}:`))
    const ddl = await generateMigration(generateDrizzleJson({}), generateDrizzleJson({ declaration: declaration.table }))
    for (const [index, sql] of ddl.entries()) plan.statements.push({ canonicalId: `CURRENT_DECLARATION:public.${config.name}:${index}`, sql, source: declaration.source, sourceDigest })
  }
  fixture = { planText: JSON.stringify(plan), sourceFiles,
    artifacts: Object.fromEntries(followonSourceProgrammes(plan).map(producer => [
      `apps/union-eyes/db/migrations-platform/${producer.name}.sql`, renderFollowonSource(producer, 'forward'),
    ])) }
}, 60_000)
const copy = () => structuredClone(fixture)
function mutatePlan(input: MutableInputs, work: (plan: V2Plan) => void) {
  const plan = JSON.parse(input.planText) as V2Plan; work(plan); input.planText = JSON.stringify(plan)
}
const lifecycle = 'apps/union-eyes/db/migrations-platform/0142_institution_exit_lifecycle.sql'

it('binds exactly29 closed real declarations to actual constructor statements with no execution authority', async () => {
  const value = copy(), original = structuredClone(value)
  const evidence = await verifyCanonicalCreationInputs(value)
  expect(evidence.map(item => item.table)).toEqual([
    'ue_branch_reporting_snapshots', 'ue_decision_proof_attempt_events', 'ue_decision_proof_obligations',
    'ue_decision_proof_recovery_attempts', 'ue_decision_proof_recovery_requests', 'ue_document_copy_bindings',
    'ue_document_copy_custody', 'ue_health_safety_incident_bindings', 'ue_hs_committee_case_contexts',
    'ue_hs_intake_followups', 'ue_ingestion_historical_artefacts', 'ue_ingestion_reconciliation_items',
    'ue_institution_exit_receipts', 'ue_institution_exit_requests', 'ue_legal_holds', 'ue_operational_incidents',
    'ue_privacy_incident_notices', 'ue_privacy_notice_deliveries', 'ue_retention_dispositions',
    'ue_retention_primary_dispositions', 'ue_sso_session_authorizations', 'ue_support_emergency_access',
    'ue_tenant_exit_artifacts', 'ue_tenant_exit_closure_capabilities', 'ue_tenant_exit_export_parts',
    'ue_tenant_exit_lifecycle_events', 'ue_tenant_exit_programmes', 'ue_tenant_exit_requests', 'ue_tenant_exit_source_freezes',
  ])
  expect(evidence.every(item => item.binding.authority === 'SOURCE_ONLY_NOT_EXECUTION_OR_QUALIFICATION')).toBe(true)
  expect(evidence.every(item => item.binding.planSha256 === sha(value.planText) && /^[a-f0-9]{64}$/.test(item.binding.constructorStatementSha256))).toBe(true)
  expect(evidence.filter(item => item.binding.producerKind === 'CANONICAL_DRIZZLE_CONSTRUCTOR')).toHaveLength(20)
  expect(evidence.filter(item => item.binding.producerKind === 'FIXED_FOLLOWON_SOURCE')).toHaveLength(9)
  expect(value).toEqual(original)
}, 120_000)

it.each([
  ['spoofed registered header', (value: MutableInputs) => { value.artifacts[lifecycle] = value.artifacts[lifecycle].replace('Prospective UNREGISTERED source', 'Registered migration') }, 'EXACT_PROSPECTIVE_SOURCE_REQUIRED'],
  ['spoofed compiler digest', (value: MutableInputs) => { value.artifacts[lifecycle] = value.artifacts[lifecycle].replace(/Compiler output SHA256: [a-f0-9]+/, 'Compiler output SHA256: ' + '0'.repeat(64)) }, 'EXACT_PROSPECTIVE_SOURCE_REQUIRED'],
  ['modified body', (value: MutableInputs) => { value.artifacts[lifecycle] += '\nCREATE TABLE public.phantom(id uuid);\n' }, 'EXACT_PROSPECTIVE_SOURCE_REQUIRED'],
  ['missing prospective artifact', (value: MutableInputs) => { delete value.artifacts[lifecycle] }, 'EXACT_PROSPECTIVE_SOURCE_REQUIRED'],
  ['stale source hash', (value: MutableInputs) => { mutatePlan(value, plan => { plan.sourceCommitments['apps/union-eyes/db/auth/institution-exit-source-contract.ts'] = '0'.repeat(64) }) }, 'COMMITMENT_REQUIRED'],
  ['missing source commitment', (value: MutableInputs) => { mutatePlan(value, plan => { delete plan.sourceCommitments['apps/union-eyes/db/schema/institution-exit-lifecycle-schema.ts'] }) }, 'COMMITMENT_REQUIRED'],
  ['wrong plan lineage', (value: MutableInputs) => { mutatePlan(value, plan => { (plan as {lineage:string}).lineage = 'HISTORICAL_REPLAY' }) }, 'CURRENT_PLAN_REQUIRED'],
  ['changed table identity even with freshly rendered tampered-plan artifact', (value: MutableInputs) => { mutatePlan(value, plan => { plan.tables.find(table => table.name === 'ue_tenant_exit_lifecycle_events')!.name = 'phantom' }); const producer = followonSourceProgrammes(JSON.parse(value.planText) as V2Plan).find(producer => producer.name === '0142_institution_exit_lifecycle')!; value.artifacts[lifecycle] = renderFollowonSource(producer, 'forward') }, 'DECLARATION_IDENTITY_REQUIRED'],
  ['forged column type', (value: MutableInputs) => { mutatePlan(value, plan => { plan.tables.find(table => table.name === 'ue_tenant_exit_lifecycle_events')!.columns[0].type = 'text' }) }, 'DECLARATION_COLUMNS_REQUIRED'],
  ['wrong declaration owner', (value: MutableInputs) => { mutatePlan(value, plan => { plan.tables.find(table => table.name === 'ue_tenant_exit_lifecycle_events')!.source = 'apps/union-eyes/db/schema/unrelated.ts' }) }, 'DECLARATION_IDENTITY_REQUIRED'],
  ['missing real CREATE', (value: MutableInputs) => { mutatePlan(value, plan => { plan.statements = plan.statements.filter(statement => !statement.canonicalId.startsWith('CURRENT_DECLARATION:public.ue_tenant_exit_lifecycle_events:')) }) }, 'CONSTRUCTOR_COLUMNS_REQUIRED'],
  ['forged constructor identity', (value: MutableInputs) => { mutatePlan(value, plan => { const entry = plan.statements.find(statement => statement.canonicalId.startsWith('CURRENT_DECLARATION:public.ue_tenant_exit_lifecycle_events:') && /^CREATE TABLE/.test(statement.sql))!; entry.sql = entry.sql.replace('ue_tenant_exit_lifecycle_events', 'phantom') }) }, 'CONSTRUCTOR_TABLE_IDENTITY_REQUIRED'],
  ['cross-database constructor identity', (value: MutableInputs) => { mutatePlan(value, plan => { const entry = plan.statements.find(statement => statement.canonicalId.startsWith('CURRENT_DECLARATION:public.ue_tenant_exit_lifecycle_events:') && /^CREATE TABLE/.test(statement.sql))!; entry.sql = entry.sql.replace('CREATE TABLE ', 'CREATE TABLE foreign_db.public.') }) }, 'CONSTRUCTOR_TABLE_IDENTITY_REQUIRED'],
  ['forged constructor column type', (value: MutableInputs) => { mutatePlan(value, plan => { const entry = plan.statements.find(statement => statement.canonicalId.startsWith('CURRENT_DECLARATION:public.ue_tenant_exit_lifecycle_events:') && /^CREATE TABLE/.test(statement.sql))!; expect(entry.sql).toContain('"organization_id" uuid NOT NULL'); entry.sql = entry.sql.replace('"organization_id" uuid NOT NULL', '"organization_id" text NOT NULL') }) }, 'CONSTRUCTOR_COLUMNS_REQUIRED'],
  ['forged constructor column nullability', (value: MutableInputs) => { mutatePlan(value, plan => { const entry = plan.statements.find(statement => statement.canonicalId.startsWith('CURRENT_DECLARATION:public.ue_tenant_exit_lifecycle_events:') && /^CREATE TABLE/.test(statement.sql))!; expect(entry.sql).toContain('"organization_id" uuid NOT NULL'); entry.sql = entry.sql.replace('"organization_id" uuid NOT NULL', '"organization_id" uuid') }) }, 'CONSTRUCTOR_COLUMNS_REQUIRED'],
  ['wrong constructor schema', (value: MutableInputs) => { mutatePlan(value, plan => { const entry = plan.statements.find(statement => statement.canonicalId.startsWith('CURRENT_DECLARATION:public.ue_tenant_exit_lifecycle_events:') && /^CREATE TABLE/.test(statement.sql))!; entry.sql = entry.sql.replace('CREATE TABLE ', 'CREATE TABLE shadow.') }) }, 'CONSTRUCTOR_TABLE_IDENTITY_REQUIRED'],
] as const)('rejects %s instead of earning source lineage', async (_label, change, code) => {
  const value = copy(); change(value)
  await expect(verifyCanonicalCreationInputs(value)).rejects.toThrow('UE_ORACLE_CANONICAL_SOURCE_' + code)
}, 120_000)

const olderTable = 'ue_operational_incidents'
const olderCreate = (plan: V2Plan) => plan.statements.find(statement =>
  statement.canonicalId.startsWith(`CURRENT_DECLARATION:public.${olderTable}:`) && /^CREATE TABLE/.test(statement.sql))!
it.each([
  ['missing older declaration', (plan: V2Plan) => { plan.tables = plan.tables.filter(table => table.name !== olderTable) }, 'DECLARATION_IDENTITY_REQUIRED'],
  ['wrong older declaration source', (plan: V2Plan) => { plan.tables.find(table => table.name === olderTable)!.source = 'apps/union-eyes/db/schema/unrelated.ts' }, 'DECLARATION_IDENTITY_REQUIRED'],
  ['wrong older declaration digest', (plan: V2Plan) => { plan.tables.find(table => table.name === olderTable)!.sourceDigest = '0'.repeat(64) }, 'DECLARATION_IDENTITY_REQUIRED'],
  ['missing older declared column', (plan: V2Plan) => { plan.tables.find(table => table.name === olderTable)!.columns.pop() }, 'DECLARATION_COLUMNS_REQUIRED'],
  ['wrong older declared nullability', (plan: V2Plan) => { const column = plan.tables.find(table => table.name === olderTable)!.columns[0]; column.notNull = !column.notNull }, 'DECLARATION_COLUMNS_REQUIRED'],
  ['wrong older constructor source digest', (plan: V2Plan) => { olderCreate(plan).sourceDigest = '0'.repeat(64) }, 'CONSTRUCTOR_SOURCE_REQUIRED'],
  ['missing older constructor', (plan: V2Plan) => { plan.statements = plan.statements.filter(statement => statement !== olderCreate(plan)) }, 'CONSTRUCTOR_COLUMNS_REQUIRED'],
  ['duplicate older constructor', (plan: V2Plan) => { const create = olderCreate(plan); plan.statements.push({ ...create, canonicalId: create.canonicalId + ':duplicate' }) }, 'CONSTRUCTOR_COLUMNS_REQUIRED'],
  ['wrong older constructor identity', (plan: V2Plan) => { const entry = olderCreate(plan); entry.sql = entry.sql.replace(olderTable, 'phantom') }, 'CONSTRUCTOR_TABLE_IDENTITY_REQUIRED'],
  ['wrong older constructor schema', (plan: V2Plan) => { const entry = olderCreate(plan); entry.sql = entry.sql.replace('CREATE TABLE ', 'CREATE TABLE foreign_schema.') }, 'CONSTRUCTOR_TABLE_IDENTITY_REQUIRED'],
  ['cross-database older constructor', (plan: V2Plan) => { const entry = olderCreate(plan); entry.sql = entry.sql.replace('CREATE TABLE ', 'CREATE TABLE foreign_db.public.') }, 'CONSTRUCTOR_TABLE_IDENTITY_REQUIRED'],
  ['wrong older constructor type', (plan: V2Plan) => { const entry = olderCreate(plan); expect(entry.sql).toContain('"organization_id" uuid NOT NULL'); entry.sql = entry.sql.replace('"organization_id" uuid NOT NULL', '"organization_id" text NOT NULL') }, 'CONSTRUCTOR_COLUMNS_REQUIRED'],
  ['wrong older constructor nullability', (plan: V2Plan) => { const entry = olderCreate(plan); expect(entry.sql).toContain('"organization_id" uuid NOT NULL'); entry.sql = entry.sql.replace('"organization_id" uuid NOT NULL', '"organization_id" uuid') }, 'CONSTRUCTOR_COLUMNS_REQUIRED'],
] as const)('rejects %s without attributing an older SQL migration', async (_label, change, code) => {
  const value = copy(); mutatePlan(value, change)
  // The real0142 producer includes source-owned table/column metadata. Match
  // its actual tampered-plan output first, so an earlier artifact mismatch
  // cannot falsely satisfy or obscure this declaration/constructor control.
  const producer = followonSourceProgrammes(JSON.parse(value.planText) as V2Plan).find(producer => producer.name === '0142_institution_exit_lifecycle')!
  value.artifacts[lifecycle] = renderFollowonSource(producer, 'forward')
  await expect(verifyCanonicalCreationInputs(value)).rejects.toThrow('UE_ORACLE_CANONICAL_SOURCE_' + code)
}, 120_000)

it('does not grant lineage to an unlisted declaration or an arbitrary unregistered SQL file', async () => {
  const value = copy()
  mutatePlan(value, plan => {
    const actual = plan.tables.find(table => table.name === olderTable)!
    plan.tables.push({ ...structuredClone(actual), name: 'unlisted_phantom' })
    const create = olderCreate(plan)
    plan.statements.push({ ...create, canonicalId: 'CURRENT_DECLARATION:public.unlisted_phantom:0', sql: create.sql.replace(olderTable, 'unlisted_phantom') })
  })
  value.artifacts['apps/union-eyes/db/migrations-platform/9999_phantom.sql'] = '-- Registered migration\nCREATE TABLE public.unlisted_phantom(id uuid);'
  //0142 legitimately renders the source-owned relation census from the plan;
  // match that real producer first, so this assertion tests closed ownership.
  const producer = followonSourceProgrammes(JSON.parse(value.planText) as V2Plan).find(producer => producer.name === '0142_institution_exit_lifecycle')!
  value.artifacts[lifecycle] = renderFollowonSource(producer, 'forward')
  const evidence = await verifyCanonicalCreationInputs(value)
  expect(evidence).toHaveLength(29)
  expect(evidence.some(item => item.table === 'unlisted_phantom' || item.file.endsWith('9999_phantom.sql'))).toBe(false)
}, 120_000)

it('captures source inputs before asynchronous PostgreSQL parsing', async () => {
  const value = copy(), result = verifyCanonicalCreationInputs(value)
  value.artifacts[lifecycle] = 'CREATE TABLE public.phantom(id uuid);'
  expect((await result).length).toBe(29)
}, 120_000)

it('uses the actual journal route and ignores arbitrary or spoofed prospective files', () => {
  const temp = mkdtempSync(path.join(ROOT, 'oracle-journal-fixture-'))
  try {
    const directory = path.join(temp, 'apps/union-eyes/db/migrations-platform')
    mkdirSync(path.join(directory, 'meta'), { recursive: true })
    writeFileSync(path.join(directory, 'meta/_journal.json'), JSON.stringify({ entries: [{ tag: '0001_real' }] }))
    writeFileSync(path.join(directory, '0001_real.sql'), 'CREATE TABLE public.real(id uuid);')
    writeFileSync(path.join(directory, '0142_institution_exit_lifecycle.sql'), '-- Registered migration\nCREATE TABLE public.phantom(id uuid);')
    writeFileSync(path.join(directory, '9999_arbitrary.sql'), 'CREATE TABLE public.other_phantom(id uuid);')
    expect(registeredPlatformMigrationFiles(temp)).toEqual(['apps/union-eyes/db/migrations-platform/0001_real.sql'])
    writeFileSync(path.join(directory, 'meta/_journal.json'), JSON.stringify({ entries: [{ tag: '0142_institution_exit_lifecycle' }] }))
    expect(() => registeredPlatformMigrationFiles(temp)).toThrow(/PROSPECTIVE_SOURCE_NOT_REGISTERED_MIGRATION/)
    writeFileSync(path.join(directory, 'meta/_journal.json'), JSON.stringify({ entries: [{ tag: '../escape' }] }))
    expect(() => registeredPlatformMigrationFiles(temp)).toThrow(/PLATFORM_JOURNAL_TAG_REQUIRED/)
  } finally { rmSync(temp, { recursive: true }) }
})

it('preserves every existing fixed producer forward and rollback byte without a source-plan-dependent0142 guess',()=>{
 for(const producer of followonSourceProgrammes())for(const [suffix,direction]of [['.sql','forward'],['.rollback.sql','rollback']]as const){
  expect(renderFollowonSource(producer,direction)).toBe(readFileSync(path.join(ROOT,`apps/union-eyes/db/migrations-platform/${producer.name}${suffix}`),'utf8'))
 }
 // The actual admitted ancestor plan supplies0142, without patching its
 // tables or guessing target geometry. Every output byte is regenerated from it.
 const actualPlan = JSON.parse(readFileSync(path.join(ROOT, CANONICAL_CREATION_PLAN_PATH), 'utf8')) as V2Plan
 const actualProgrammes = followonSourceProgrammes(actualPlan)
 expect(actualProgrammes).toHaveLength(17)
 for(const producer of actualProgrammes)for(const [suffix,direction]of [['.sql','forward'],['.rollback.sql','rollback']]as const){
  expect(renderFollowonSource(producer,direction)).toBe(readFileSync(path.join(ROOT,`apps/union-eyes/db/migrations-platform/${producer.name}${suffix}`),'utf8'))
 }
})
