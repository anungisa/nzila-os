/**
 * The storage-grant census: every API handler, followed through the functions it can reach to the tables they name, against the privileges
 * the canonical source grants (lib/operations/catalog-v2-decisions.json). A handler that needs a verb neither the runtime nor the system role
 * holds always fails with a database permission error, whoever calls it: a feature that looks served and cannot work.
 *
 * A finding is fixed by granting the verb in db/rls-storage-authority (when the feature is part of the release) or by refusing before the first
 * statement (requireContainedStorageAuthority, requireBaseFinancialAuthority and the other barriers below). What the reader cannot follow (a
 * branch on configuration, a relation looked for before it is read) is accepted by name in ACCEPTED, with the reason.
 *
 * A column-level grant counts as holding the verb: whether the statement keeps to the granted columns is for the native tests.
 *
 * The reader is static: it follows names, imports, object methods and table references, and both branches of a condition. It does not run SQL.
 *
 * Usage (from apps/union-eyes):
 *   npx tsx scripts/runtime/storage-grant-census.ts [--strict]
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { APP_ROOT } from './frontend-api-census'

type Verb = 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE'
interface Declaration {
  name: string
  file: string
  node: ts.Node
  /** The table, when the declaration is one. */
  table?: string | null
  /** The class a `new X()` value is an instance of. */
  instanceOf?: string | null
  isClass?: boolean
  owner?: string
}
interface Module {
  source: ts.SourceFile
  imports: Map<string, { target: string; name: string }>
  declarations: Map<string, Declaration>
  exports: Map<string, { target: string | null; name: string }>
  stars: string[]
}
interface References { calls: Set<Declaration>; needs: Set<string>; crudTable?: string; refuses: boolean }

export interface GrantFinding { need: string; at: string; handlers: string[] }

const EARLIER_LINEAGE =
  'A canonical deployment answers in withExternalMatterResourceAuth (lib/external-resource-middleware.ts) through the private exact-resource reader, or refuses, before this statement; only the earlier lineage runs it.'
const NOT_INSTALLED =
  'The relation is looked for first (to_regclass) and does not exist in the canonical source: the caller answers that nothing was written.'

/** What the reader cannot see, and why each is true. `at` is where the statement is; an entry that no longer matches fails the census. */
export const ACCEPTED: ReadonlyArray<{ need: string; at: string; reason: string }> = [
  { need: 'SELECT external_document_access_grants', at: 'app/api/external/grievances/[id]/documents/route.ts#GET', reason: EARLIER_LINEAGE },
  { need: 'INSERT external_document_access_grants', at: 'app/api/external/grievances/[id]/documents/upload/route.ts#POST', reason: EARLIER_LINEAGE },
  { need: 'SELECT external_matter_access_grants', at: 'app/api/external/grievances/[id]/documents/upload/route.ts#POST', reason: EARLIER_LINEAGE },
  { need: 'SELECT external_document_access_grants', at: 'lib/services/external-resource-authorization-service.ts#authorizeExternalDocumentAccess', reason: EARLIER_LINEAGE },
  { need: 'SELECT external_matter_access_grants', at: 'lib/services/external-resource-authorization-service.ts#authorizeExternalDocumentAccess', reason: EARLIER_LINEAGE },
  { need: 'SELECT representation_authorities', at: 'lib/services/external-resource-authorization-service.ts#authorizeExternalDocumentAccess', reason: EARLIER_LINEAGE },
  { need: 'SELECT external_matter_access_grants', at: 'lib/services/external-resource-authorization-service.ts#authorizeExternalMatterAccess', reason: EARLIER_LINEAGE },
  { need: 'SELECT representation_authorities', at: 'lib/services/external-resource-authorization-service.ts#authorizeExternalMatterAccess', reason: EARLIER_LINEAGE },
  { need: 'SELECT representation_authorities', at: 'lib/services/external-resource-authorization-service.ts#holdsExternalAuthority', reason: EARLIER_LINEAGE },
  { need: 'SELECT election_organization_ownership', at: 'lib/authority/store/resources.ts#loadCouncilElection', reason: NOT_INSTALLED },
  { need: 'SELECT election_organization_ownership', at: 'lib/voting/election-succession-grant.ts#ELECTION_ROW', reason: NOT_INSTALLED },
  { need: 'INSERT election_certificate_successions', at: 'lib/voting/election-succession.ts#recordCertifiedSupersession', reason: NOT_INSTALLED },
  { need: 'INSERT election_organization_ownership', at: 'lib/voting/election-succession.ts#recordCertifiedSupersession', reason: NOT_INSTALLED },
  { need: 'SELECT election_certificate_successions', at: 'lib/voting/election-succession.ts#recordCertifiedSupersession', reason: NOT_INSTALLED },
  { need: 'SELECT election_organization_ownership', at: 'lib/voting/election-succession.ts#recordCertifiedSupersession', reason: NOT_INSTALLED },
]

/**
 * The sources of database functions and guards. Their text names tables the functions' owners may use; the application holds it to install a
 * function or to compare the installed body, and never runs it as a statement of its own.
 */
const FUNCTION_SOURCES =
  /^(?:\.\.\/\.\.\/packages\/db\/|db\/auth\/|lib\/external-resource-read\/(?:institutional-)?source\.ts$|lib\/representation-workflows\/external-[a-z-]+-program\.ts$)/

/** A function that calls one of these answers its refusal before any statement of its own, in a canonical deployment. */
const REFUSES =
  /requireBaseFinancialAuthority\(\)|requireContainedStorageAuthority\(|containedStorageHandlers\(|containedStorageRefusal\(|requireRewardsInstitutionalAuthority\(\)|retiredFinancialRoute\(|assertMemberDuesPaymentEnabled\(|isMemberDuesPaymentEnabled\(\)/
const CALLS: Readonly<Record<string, Verb>> = {
  insert: 'INSERT', update: 'UPDATE', delete: 'DELETE',
  from: 'SELECT', innerJoin: 'SELECT', leftJoin: 'SELECT', rightJoin: 'SELECT', fullJoin: 'SELECT',
}
const CRUD: Readonly<Record<string, Verb>> = { GET: 'SELECT', POST: 'INSERT', PATCH: 'UPDATE', PUT: 'UPDATE', DELETE: 'DELETE' }
const NAME = String.raw`"?((?:[a-z_]+"?\."?)?[a-z_][a-z0-9_]+)"?`
const STATEMENTS: ReadonlyArray<readonly [RegExp, Verb]> = [
  [new RegExp(String.raw`\binsert\s+into\s+${NAME}`, 'gi'), 'INSERT'],
  [new RegExp(String.raw`\bupdate\s+(?:only\s+)?${NAME}\s+(?:as\s+\w+\s+|[a-z]\w*\s+)?set\b`, 'gi'), 'UPDATE'],
  [new RegExp(String.raw`\bdelete\s+from\s+${NAME}`, 'gi'), 'DELETE'],
  [new RegExp(String.raw`(?<!delete\s)\b(?:from|join)\s+(?:only\s+)?${NAME}`, 'gi'), 'SELECT'],
]

export function runCensus(root: string = APP_ROOT): { handlers: number; findings: GrantFinding[] } {
  const decisions = JSON.parse(readFileSync(path.join(root, 'lib/operations/catalog-v2-decisions.json'), 'utf8')) as {
    entries: { table: string; runtime: Verb[]; system: Verb[] }[]
    currentSecurity: { approvedColumnGrants: { schema: string; table: string; role: string; privilege: Verb }[] }
  }
  const grants = new Map(decisions.entries.map((entry) => [entry.table, new Set<Verb>([...entry.runtime, ...entry.system])]))
  for (const grant of decisions.currentSecurity.approvedColumnGrants)
    if (grant.schema === 'public' && /^union_eyes_(?:runtime|system)$/.test(grant.role)) grants.get(grant.table)?.add(grant.privilege)
  const modules = new Map<string, Module>()
  const read = new Map<Declaration, References>()

  const resolve = (from: string, specifier: string): string | null => {
    const base = specifier.startsWith('@/') ? path.join(root, specifier.slice(2)) : specifier.startsWith('.') ? path.resolve(path.dirname(from), specifier) : null
    if (!base) return null
    return [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts'), path.join(base, 'index.tsx'), base.replace(/\.js$/, '.ts')]
      .find((file) => /\.tsx?$/.test(file) && existsSync(file) && statSync(file).isFile()) ?? null
  }

  const tableIn = (node: ts.Node, source: ts.SourceFile): string | null => {
    if (ts.isCallExpression(node) && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) {
      const callee = node.expression.getText(source)
      if (/(?:pgTable|\.table)$/.test(callee)) return `${/userManagement/i.test(callee) ? 'user_management.' : ''}${node.arguments[0].text}`
    }
    return ts.forEachChild(node, (child) => tableIn(child, source) ?? undefined) ?? null
  }

  const load = (file: string): Module => {
    const known = modules.get(file)
    if (known) return known
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
    const module: Module = { source, imports: new Map(), declarations: new Map(), exports: new Map(), stars: [] }
    modules.set(file, module)
    const declare = (name: string, node: ts.Node, extra: Partial<Declaration> = {}) => module.declarations.set(name, { name, file, node, ...extra })
    for (const statement of source.statements) {
      if (ts.isImportDeclaration(statement)) {
        const target = resolve(file, (statement.moduleSpecifier as ts.StringLiteral).text)
        const clause = statement.importClause
        if (!target || !clause || clause.isTypeOnly) continue
        if (clause.name) module.imports.set(clause.name.text, { target, name: 'default' })
        const bindings = clause.namedBindings
        if (bindings && ts.isNamespaceImport(bindings)) module.imports.set(bindings.name.text, { target, name: '*' })
        if (bindings && ts.isNamedImports(bindings))
          for (const element of bindings.elements)
            if (!element.isTypeOnly) module.imports.set(element.name.text, { target, name: (element.propertyName ?? element.name).text })
      } else if (ts.isExportDeclaration(statement)) {
        const target = statement.moduleSpecifier ? resolve(file, (statement.moduleSpecifier as ts.StringLiteral).text) : null
        if (!statement.exportClause) { if (target) module.stars.push(target) }
        else if (ts.isNamedExports(statement.exportClause))
          for (const element of statement.exportClause.elements)
            module.exports.set(element.name.text, { target, name: (element.propertyName ?? element.name).text })
      } else if (ts.isFunctionDeclaration(statement)) declare(statement.name?.text ?? 'default', statement)
      else if (ts.isClassDeclaration(statement)) {
        const owner = statement.name?.text ?? 'default'
        declare(owner, statement, { isClass: true })
        for (const member of statement.members) if (member.name) declare(`${owner}.${member.name.getText(source)}`, member, { owner })
      } else if (ts.isVariableStatement(statement)) {
        for (const declaration of statement.declarationList.declarations) {
          const { initializer } = declaration
          if (ts.isIdentifier(declaration.name))
            declare(declaration.name.text, declaration, {
              table: initializer ? tableIn(initializer, source) : null,
              instanceOf: initializer && ts.isNewExpression(initializer) ? initializer.expression.getText(source) : null,
            })
          else if (ts.isObjectBindingPattern(declaration.name))
            for (const element of declaration.name.elements) declare(element.name.getText(source), declaration)
        }
      } else if (ts.isExportAssignment(statement)) declare('default', statement)
    }
    return module
  }

  const find = (file: string, name: string, seen = new Set<string>()): Declaration | null => {
    const key = `${file}#${name}`
    if (seen.has(key)) return null
    seen.add(key)
    const module = load(file)
    const exported = module.exports.get(name)
    if (exported?.target) return find(exported.target, exported.name, seen)
    if (exported && exported.name !== name) return find(file, exported.name, seen)
    const declared = module.declarations.get(name)
    if (declared) return declared
    const imported = module.imports.get(name)
    if (imported) return imported.name === '*' ? null : find(imported.target, imported.name, seen)
    for (const target of module.stars) {
      const found = find(target, name, seen)
      if (found) return found
    }
    return null
  }

  const references = (declaration: Declaration): References => {
    const known = read.get(declaration)
    if (known) return known
    const module = load(declaration.file)
    const { source } = module
    const text = declaration.node.getText(source)
    const isFunctionSource = FUNCTION_SOURCES.test(path.relative(root, declaration.file))
    const out: References = { calls: new Set(), needs: new Set(), refuses: REFUSES.test(text) }
    read.set(declaration, out)
    if (declaration.table || declaration.isClass) return out

    const mentions = (name: string) => new RegExp(`\\b${name.replace(/\W/g, '')}\\b`).test(text)
    const tableOf = (node: ts.Node | undefined): string | null => {
      if (!node) return null
      if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
        const namespace = module.imports.get(node.expression.text)
        return namespace?.name === '*' ? find(namespace.target, node.name.text)?.table ?? null : null
      }
      if (!ts.isIdentifier(node)) return null
      const target = find(declaration.file, node.text)
      if (target?.table) return target.table
      // const reviewer = alias(users, 'reviewer')
      const value = target && ts.isVariableDeclaration(target.node) ? target.node.initializer : undefined
      return value && ts.isCallExpression(value) && value.expression.getText() === 'alias' && value.arguments[0] && ts.isIdentifier(value.arguments[0])
        ? find(target!.file, value.arguments[0].text)?.table ?? null
        : null
    }
    const follow = (target: Declaration | null) => {
      if (!target || target.table || target === declaration) return
      const type = target.instanceOf ? find(target.file, target.instanceOf) : target
      if (!type?.isClass) { out.calls.add(type ?? target); return }
      // A class or an instance: the methods this function names.
      for (const [name, member] of load(type.file).declarations) {
        const method = name.startsWith(`${type.name}.`) ? name.slice(type.name.length + 1) : null
        if (method && method !== 'constructor' && new RegExp(`\\.${method.replace(/\W/g, '')}\\b`).test(text)) out.calls.add(member)
      }
    }
    const statement = (node: ts.CallExpression, callee: ts.PropertyAccessExpression) => {
      const verb = CALLS[callee.name.text]
      const table = verb && tableOf(node.arguments[0])
      if (!table) return
      out.needs.add(`${verb} ${table}`)
      if (verb === 'SELECT') return
      // PostgreSQL also asks for SELECT to answer RETURNING, and to evaluate a WHERE.
      let end: ts.Node = node
      while (ts.isPropertyAccessExpression(end.parent) || (ts.isCallExpression(end.parent) && end.parent.expression === end)) end = end.parent
      const rest = end.getText(source).slice(node.getText(source).length)
      if (/\.returning\(/.test(rest) || (verb !== 'INSERT' && /\.where\(/.test(rest))) out.needs.add(`SELECT ${table}`)
    }
    const visit = (node: ts.Node): void => {
      if (ts.isTypeNode(node)) return
      if (ts.isCallExpression(node)) {
        if (ts.isPropertyAccessExpression(node.expression)) statement(node, node.expression)
        const [argument] = node.arguments
        if (node.expression.getText(source) === 'crudRoutes' && argument && ts.isObjectLiteralExpression(argument)) {
          const property = argument.properties.find((candidate) => candidate.name?.getText(source) === 'table')
          out.crudTable = (property && ts.isPropertyAssignment(property) ? tableOf(property.initializer) : null) ?? out.crudTable
        }
        if (node.expression.kind === ts.SyntaxKind.ImportKeyword && argument && ts.isStringLiteral(argument)) {
          const target = resolve(declaration.file, argument.text)
          if (target) {
            for (const [name, item] of load(target).declarations) if (!name.includes('.') && mentions(name)) follow(item)
            for (const name of load(target).exports.keys()) if (mentions(name)) follow(find(target, name))
          }
        }
      }
      if (ts.isPropertyAccessExpression(node)) {
        // db.query.<table>
        if (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'query') {
          const table = find(path.join(root, 'db/schema/index.ts'), node.name.text)?.table
          if (table) out.needs.add(`SELECT ${table}`)
        }
        if (node.expression.kind === ts.SyntaxKind.ThisKeyword && declaration.owner)
          follow(module.declarations.get(`${declaration.owner}.${node.name.text}`) ?? null)
      }
      if (ts.isIdentifier(node)) {
        const { parent } = node
        const isName = (ts.isPropertyAccessExpression(parent) && parent.name === node) || (ts.isPropertyAssignment(parent) && parent.name === node)
        const imported = module.imports.get(node.text)
        if (!isName && imported?.name === '*') { if (ts.isPropertyAccessExpression(parent)) follow(find(imported.target, parent.name.text)) }
        else if (!isName) follow(find(declaration.file, node.text))
      }
      if (!isFunctionSource && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)))
        for (const [pattern, verb] of STATEMENTS)
          for (const match of node.getText(source).matchAll(pattern)) {
            const table = match[1].replaceAll('"', '').replace(/^public\./, '').toLowerCase()
            if (grants.has(table)) out.needs.add(`${verb} ${table}`)
          }
      ts.forEachChild(node, visit)
    }
    ts.forEachChild(declaration.node, visit)
    return out
  }

  const routes: string[] = []
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name)
      if (entry.isDirectory()) walk(file)
      else if (/^route\.tsx?$/.test(entry.name)) routes.push(file)
    }
  }
  walk(path.join(root, 'app/api'))

  let handlers = 0
  const found = new Map<string, GrantFinding>()
  for (const file of routes.sort()) {
    for (const method of Object.keys(CRUD)) {
      const handler = find(file, method)
      if (!handler) continue
      handlers += 1
      const seen = new Set([handler])
      for (const item of seen) {
        const facts = references(item)
        if (facts.refuses) continue
        const needs = facts.crudTable ? [...facts.needs, `${CRUD[method]} ${facts.crudTable}`] : [...facts.needs]
        for (const need of needs) {
          const [verb, table] = need.split(' ')
          const granted = grants.get(table)
          if (!granted || granted.has(verb as Verb)) continue
          const at = `${path.relative(root, item.file)}#${item.name}`
          const finding = found.get(`${need} ${at}`) ?? { need, at, handlers: [] }
          const name = `${method} ${path.relative(path.join(root, 'app'), path.dirname(file))}`
          if (!finding.handlers.includes(name)) finding.handlers.push(name)
          found.set(`${need} ${at}`, finding)
        }
        for (const next of facts.calls) seen.add(next)
      }
    }
  }
  return { handlers, findings: [...found.values()].sort((left, right) => `${left.at} ${left.need}`.localeCompare(`${right.at} ${right.need}`)) }
}

export const isAccepted = (finding: GrantFinding): boolean => ACCEPTED.some((entry) => entry.at === finding.at && entry.need === finding.need)

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  const { handlers, findings } = runCensus()
  const open = findings.filter((finding) => !isAccepted(finding))
  for (const finding of open) console.log(`${finding.need}  at ${finding.at}\n    ${finding.handlers.slice(0, 4).join(', ')}${finding.handlers.length > 4 ? ` and ${finding.handlers.length - 4} more` : ''}`)
  console.log(`${handlers} handlers read; ${open.length} findings; ${findings.length - open.length} accepted`)
  if (open.length && process.argv.includes('--strict')) process.exit(1)
}
