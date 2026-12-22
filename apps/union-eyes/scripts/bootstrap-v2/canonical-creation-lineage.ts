/** Declaration/constructor SOURCE evidence only. Never a migration registration,
 * bootstrap execution receipt, native qualification or target observation. */
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core'
import { parseSql, type ParseNode } from '../lib/sql-census/parse'
import { followonSourceProgrammes, renderFollowonSource, FOLLOWON_SOURCE_REGISTRY_PATH } from './followon-source-programmes'
import type { V2Plan } from './source'
import { CURRENT_PUBLIC_TABLE_CREATION_SQL } from './uuid-default-bindings'
import { columnType } from './source-schema-shape'
import { canonicalConstructorDeclarations, CANONICAL_CONSTRUCTOR_DECLARATIONS_PATH } from './canonical-constructor-declarations'

export const CANONICAL_CREATION_PLAN_PATH = 'docs/union-eyes/bootstrap-v2/UE_CANONICAL_SCHEMA_V2_SOURCE_PLAN.json'
export const CANONICAL_CREATION_ORACLE_PATH = 'apps/union-eyes/scripts/bootstrap-v2/canonical-creation-lineage.ts'
const CONSTRUCTOR_PRODUCER = 'apps/union-eyes/scripts/bootstrap-v2/source.ts'
const LOCKFILE = 'pnpm-lock.yaml'
const CLI = 'apps/union-eyes/scripts/generate-followon-authority-source.ts'
const digest = (text: string) => createHash('sha256').update(text).digest('hex')
function requireSource(condition: unknown, code: string): asserts condition {
  if (!condition) throw Error('UE_ORACLE_CANONICAL_SOURCE_' + code)
}
const programmes = () => followonSourceProgrammes({ tables: [] })
export const prospectiveFollowonPaths = () => programmes().flatMap(programme =>
  ['.sql', '.rollback.sql'].map(suffix => `apps/union-eyes/db/migrations-platform/${programme.name}${suffix}`))
export function canonicalCreationRequiredSources(): string[] {
  const required = new Set([CLI, FOLLOWON_SOURCE_REGISTRY_PATH, CANONICAL_CREATION_ORACLE_PATH, CANONICAL_CONSTRUCTOR_DECLARATIONS_PATH, LOCKFILE,
    'apps/union-eyes/scripts/bootstrap-v2/source.ts', 'apps/union-eyes/scripts/bootstrap-v2/installer.ts',
    'apps/union-eyes/scripts/bootstrap-v2/uuid-default-bindings.ts',
    'apps/union-eyes/scripts/bootstrap-v2/source-schema-shape.ts'])
  for (const producer of programmes()) {
    for (const source of producer.sources ?? [producer.source]) required.add(`apps/union-eyes/db/auth/${source}.ts`)
    for (const declaration of producer.declarations ?? []) required.add(declaration.source)
  }
  for (const declaration of canonicalConstructorDeclarations()) required.add(declaration.source)
  return [...required].sort()
}

export interface CanonicalCreationEvidence {
  table: string
  file: string
  match: string
  binding: {
    producerKind: 'FIXED_FOLLOWON_SOURCE' | 'CANONICAL_DRIZZLE_CONSTRUCTOR'
    declarationSymbol?: string
    planSha256: string; declarationSource: string; declarationSha256: string
    // Direct registered producers. The production loader also verifies every
    // supplied plan commitment, including transitive compiler dependencies;
    // this small attribution map is not a full dependency/admission census.
    registrySha256: string; compilerSources: Record<string, string>
    compiledSourceSha256: string; constructorStatementSha256: string
    creationNamespaceSqlSha256: string
    authority: 'SOURCE_ONLY_NOT_EXECUTION_OR_QUALIFICATION'
  }
}
export interface CanonicalCreationInputs {
  planText: string
  sourceFiles: Readonly<Record<string, string>>
  artifacts: Readonly<Record<string, string>>
}

async function sqlStatements(text: string) {
  const parsed = await parseSql(text)
  requireSource(parsed.ok, 'SQL_PARSE_REQUIRED')
  return parsed.statements
}

async function bindConstructorDeclaration(captured: CanonicalCreationInputs, plan: V2Plan,
  declaration: { source: string; table: PgTable }, compiled: ParseNode, seen: Set<string>) {
  const actual = getTableConfig(declaration.table)
  const table = actual.name
  requireSource(!seen.has(table), 'DUPLICATE_DECLARATION_REFUSED'); seen.add(table)
  const source = captured.sourceFiles[declaration.source]
  const planned = plan.tables.filter(item => item.name === table)
  requireSource(planned.length === 1 && planned[0].source === declaration.source &&
    planned[0].sourceDigest === digest(source), 'DECLARATION_IDENTITY_REQUIRED')
  requireSource(isDeepStrictEqual(planned[0].columns, actual.columns.map(column => ({
    name: column.name, type: column.getSQLType(), notNull: column.notNull,
  }))), 'DECLARATION_COLUMNS_REQUIRED')
  const candidates = plan.statements.filter(statement => statement.canonicalId.startsWith(`CURRENT_DECLARATION:public.${table}:`))
  const constructor: { sql: string; create: ParseNode }[] = []
  for (const statement of candidates) {
    requireSource(statement.source === declaration.source && statement.sourceDigest === digest(source), 'CONSTRUCTOR_SOURCE_REQUIRED')
    const nodes = await sqlStatements(statement.sql)
    if (nodes.some(node => node.CreateStmt)) {
      requireSource(nodes.length === 1 && nodes[0].CreateStmt?.relation &&
        (!nodes[0].CreateStmt.relation.schemaname || nodes[0].CreateStmt.relation.schemaname === 'public') &&
        nodes[0].CreateStmt.relation.relname === table && !nodes[0].CreateStmt.if_not_exists &&
        nodes[0].CreateStmt.relation.relpersistence === 'p' && !nodes[0].CreateStmt.relation.catalogname, 'CONSTRUCTOR_TABLE_IDENTITY_REQUIRED')
      constructor.push({ sql: statement.sql, create: nodes[0].CreateStmt })
    }
  }
  requireSource(constructor.length === 1, 'CONSTRUCTOR_COLUMNS_REQUIRED')
  // Reuse the source compiler's unchanged built-in TypeName normalizer.
  // COLUMN/source-lineage only: defaults, CHECK/full constraints and actual
  // physical state remain constructor/catalogue/native qualification gates.
  // Fixed auth compilers also contain unnamed CHECK clauses, so the full
  // strict constraint projector must not be weakened for this projection.
  const columnShapes = (create: ParseNode) => {
    const primary = new Set<string>((create.tableElts ?? []).flatMap((item: ParseNode) =>
      item.Constraint?.contype === 'CONSTR_PRIMARY'
        ? (item.Constraint.keys ?? []).map((key: ParseNode) => key.String.sval) : []))
    return (create.tableElts ?? []).filter((item: ParseNode) => item.ColumnDef).map((item: ParseNode) => {
      const column = item.ColumnDef
      let notNull = primary.has(column.colname)
      for (const item of column.constraints ?? []) {
        const kind = item.Constraint.contype
        if (['CONSTR_NOTNULL', 'CONSTR_PRIMARY', 'CONSTR_IDENTITY'].includes(kind)) notNull = true
        else if (kind === 'CONSTR_NULL') notNull = false
      }
      return { name: column.colname, type: columnType(column.typeName), notNull }
    }).sort((a: {name: string}, b: {name: string}) => a.name.localeCompare(b.name))
  }
  requireSource(isDeepStrictEqual(columnShapes(constructor[0].create), columnShapes(compiled)), 'CONSTRUCTOR_COLUMNS_REQUIRED')
  return { table, source, constructor: constructor[0] }
}

/** Pure source-data validation; the production loader below owns all paths and
 * supplies real file bytes. No caller-supplied SQL is executed. */
export async function verifyCanonicalCreationInputs(input: CanonicalCreationInputs): Promise<CanonicalCreationEvidence[]> {
  const captured = structuredClone(input)
  // The actual canonical installer runs this fixed prefix before current
  // declaration DDL. Bare Drizzle table names therefore mean public; another
  // namespace/cross-database spelling is never inferred from a caller.
  requireSource(CURRENT_PUBLIC_TABLE_CREATION_SQL === 'SET LOCAL search_path = public, pg_temp', 'PUBLIC_CREATION_NAMESPACE_REQUIRED')
  const plan = JSON.parse(captured.planText) as V2Plan
  requireSource(plan.contractVersion === '2.0' && plan.lineage === 'PROSPECTIVE_UE_BOOTSTRAP_V2' &&
    plan.scope === 'UE_OPERATIONAL' && Array.isArray(plan.tables) && Array.isArray(plan.statements) &&
    Array.isArray(plan.securityBlockers) && plan.securityBlockers.length === 0 &&
    plan.sourceCommitments && typeof plan.sourceCommitments === 'object', 'CURRENT_PLAN_REQUIRED')
  const producers = followonSourceProgrammes(plan)
  const required = canonicalCreationRequiredSources()
  for (const file of required) requireSource(typeof captured.sourceFiles[file] === 'string' &&
    plan.sourceCommitments[file] === digest(captured.sourceFiles[file]), 'COMMITMENT_REQUIRED')
  for (const [file, bytes] of Object.entries(captured.sourceFiles)) {
    requireSource(plan.sourceCommitments[file] === digest(bytes), 'COMMITMENT_DRIFT')
  }
  const result: CanonicalCreationEvidence[] = [], seen = new Set<string>()
  for (const producer of producers) {
    const file = `apps/union-eyes/db/migrations-platform/${producer.name}.sql`
    const expected = renderFollowonSource(producer, 'forward')
    requireSource(captured.artifacts[file] === expected, 'EXACT_PROSPECTIVE_SOURCE_REQUIRED')
    const parsed = await sqlStatements(producer.compile().trim())
    const creates = parsed.filter(node => node.CreateStmt).map(node => node.CreateStmt)
    const declarations = producer.declarations ?? []
    requireSource(creates.length === declarations.length, 'CLOSED_CREATION_POPULATION_REQUIRED')
    for (const declaration of declarations) {
      const tableName = getTableConfig(declaration.table).name
      const compiled = creates.filter(create => create.relation?.schemaname === 'public' && create.relation.relname === tableName &&
        create.relation.relpersistence === 'p' && !create.relation.catalogname && !create.if_not_exists)
      requireSource(compiled.length === 1, 'COMPILED_TABLE_IDENTITY_REQUIRED')
      const { table, source, constructor } = await bindConstructorDeclaration(captured, plan, declaration, compiled[0], seen)
      result.push({ table, file, match: `SOURCE-BOUND canonical V2 constructor declaration public.${table}`,
        binding: { producerKind: 'FIXED_FOLLOWON_SOURCE', planSha256: digest(captured.planText), declarationSource: declaration.source, declarationSha256: digest(source),
          registrySha256: digest(captured.sourceFiles[FOLLOWON_SOURCE_REGISTRY_PATH]),
          compilerSources: Object.fromEntries((producer.sources ?? [producer.source]).map(name => {
            const sourcePath = `apps/union-eyes/db/auth/${name}.ts`; return [sourcePath, digest(captured.sourceFiles[sourcePath])]
          })), compiledSourceSha256: digest(expected), constructorStatementSha256: digest(constructor.sql),
          creationNamespaceSqlSha256: digest(CURRENT_PUBLIC_TABLE_CREATION_SQL),
          authority: 'SOURCE_ONLY_NOT_EXECUTION_OR_QUALIFICATION' } })
    }
  }
  // These exact older owners are current Drizzle constructors only. There is
  // deliberately no older SQL path/header/artifact attribution or migration
  // registration here, and no new output in the fixed followon generator.
  const { generateDrizzleJson, generateMigration } = await import('drizzle-kit/api')
  for (const declaration of canonicalConstructorDeclarations()) {
    const actual = getTableConfig(declaration.table)
    requireSource((actual.schema ?? 'public') === 'public', 'COMPILED_TABLE_IDENTITY_REQUIRED')
    // source.ts uses these same supported APIs for a new current declaration.
    // No target or caller-supplied DDL contributes the expected column shape.
    const ddl = await generateMigration(generateDrizzleJson({}), generateDrizzleJson({ [declaration.symbol]: declaration.table }))
    const nodes = await sqlStatements(ddl.join('\n'))
    const creates = nodes.filter(node => node.CreateStmt).map(node => node.CreateStmt)
    requireSource(creates.length === 1 && creates[0].relation &&
      (!creates[0].relation.schemaname || creates[0].relation.schemaname === 'public') &&
      creates[0].relation.relname === actual.name && !creates[0].relation.catalogname &&
      creates[0].relation.relpersistence === 'p' && !creates[0].if_not_exists, 'COMPILED_TABLE_IDENTITY_REQUIRED')
    const { table, source, constructor } = await bindConstructorDeclaration(captured, plan, declaration, creates[0], seen)
    result.push({ table, file: declaration.source,
      match: `SOURCE-BOUND canonical Drizzle constructor declaration public.${table}`,
      binding: { producerKind: 'CANONICAL_DRIZZLE_CONSTRUCTOR', declarationSymbol: declaration.symbol,
        planSha256: digest(captured.planText), declarationSource: declaration.source, declarationSha256: digest(source),
        registrySha256: digest(captured.sourceFiles[CANONICAL_CONSTRUCTOR_DECLARATIONS_PATH]),
        compilerSources: Object.fromEntries([CONSTRUCTOR_PRODUCER, LOCKFILE].map(file => [file, digest(captured.sourceFiles[file])])),
        compiledSourceSha256: digest(JSON.stringify(ddl)), constructorStatementSha256: digest(constructor.sql),
        creationNamespaceSqlSha256: digest(CURRENT_PUBLIC_TABLE_CREATION_SQL),
        authority: 'SOURCE_ONLY_NOT_EXECUTION_OR_QUALIFICATION' } })
  }
  return result.sort((a, b) => a.table.localeCompare(b.table))
}

function regularCode(root: string, relative: string) {
  requireSource(!path.isAbsolute(relative) && !relative.includes('\\') &&
    relative.split('/').every(part => part && part !== '.' && part !== '..') &&
    (/\.(?:[cm]?[jt]sx?|json|sql|py|ya?ml|toml|txt|cjs|mts|cts)$/.test(relative) ||
      /(?:^|\/)(?:[^/]+\.)?Dockerfile$/.test(relative) ||
      ['.gitignore', 'apps/union-eyes/backend/requirements.lock'].includes(relative)), 'CANONICAL_CODE_PATH_REQUIRED')
  const file = path.join(root, relative), stat = lstatSync(file)
  requireSource(stat.isFile() && stat.size < 128 * 1024 * 1024 && !stat.isSymbolicLink() && realpathSync(file) === file, 'REGULAR_CODE_REQUIRED')
  return readFileSync(file, 'utf8')
}

/** The existing platform executor reads this journal, never every SQL file in
 * its directory. Header text cannot register a prospective migration. */
export function registeredPlatformMigrationFiles(root: string): string[] {
  const journal = JSON.parse(regularCode(root, 'apps/union-eyes/db/migrations-platform/meta/_journal.json'))
  requireSource(Array.isArray(journal.entries), 'PLATFORM_JOURNAL_REQUIRED')
  const files = journal.entries.map((entry: {tag?:unknown}) => {
    requireSource(typeof entry.tag === 'string' && /^[A-Za-z0-9_-]+$/.test(entry.tag), 'PLATFORM_JOURNAL_TAG_REQUIRED')
    return `apps/union-eyes/db/migrations-platform/${entry.tag}.sql`
  }) as string[]
  requireSource(new Set(files).size === files.length, 'DUPLICATE_PLATFORM_MIGRATION')
  const prospective = new Set(prospectiveFollowonPaths())
  requireSource(!files.some(file => prospective.has(file)), 'PROSPECTIVE_SOURCE_NOT_REGISTERED_MIGRATION')
  return files
}

export async function loadCanonicalCreationEvidence(root: string): Promise<{ evidence: CanonicalCreationEvidence[]; violations: string[] }> {
  try {
    const planText = regularCode(root, CANONICAL_CREATION_PLAN_PATH)
    const plan = JSON.parse(planText) as V2Plan
    requireSource(plan.sourceCommitments && typeof plan.sourceCommitments === 'object', 'CURRENT_PLAN_REQUIRED')
    const sourceFiles: Record<string, string> = {}
    for (const file of Object.keys(plan.sourceCommitments)) {
      if (file.startsWith('python:')) continue
      sourceFiles[file] = regularCode(root, file)
    }
    const artifacts = Object.fromEntries(prospectiveFollowonPaths().filter(file => !file.endsWith('.rollback.sql'))
      .map(file => [file, regularCode(root, file)]))
    return { evidence: await verifyCanonicalCreationInputs({ planText, sourceFiles, artifacts }), violations: [] }
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    return { evidence: [], violations: [/^UE_ORACLE_CANONICAL_SOURCE_[A-Z_]+$/.test(message) ? message : 'UE_ORACLE_CANONICAL_SOURCE_UNAVAILABLE_OR_INVALID'] }
  }
}
