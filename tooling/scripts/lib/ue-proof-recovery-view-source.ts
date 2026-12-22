/** Closed source-only planning for the redacted proof-recovery inventory view.
 * No target-derived query, replacement, drop, provider effect or business DML.
 */
import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { parseSql, type ParseNode } from '../../../apps/union-eyes/scripts/lib/sql-census/parse'
import { PROOF_RECOVERY_INVENTORY_DEFINITION } from '../../../apps/union-eyes/db/auth/decision-proof-recovery-storage'
import type { DumpSection, UpgradeObject, UpgradeStatement } from './ue-v2-forward-upgrade'

const NAME = 'ue_decision_proof_recovery_inventory'
const ID = `public.${NAME}`
const ARRAY_ID = `public._${NAME}`
const OWNER = 'ue_v2_owner'
const READERS = ['union_eyes_runtime', 'union_eyes_system'] as const
// The projection is source-owned (decision-proof-{obligations,recovery}-schema),
// including the explicit integer aggregates in the literal SELECT above.
const COLUMNS = [
  ['decision_id', 'uuid'], ['organization_id', 'uuid'], ['claim_id', 'uuid'],
  ['envelope_sha256', 'text'], ['status', 'text'], ['attempts', 'integer'],
  ['failure_code', 'text'], ['recovery_generation', 'integer'],
  ['lifetime_attempts', 'integer'], ['generation_budget', 'integer'],
  ['active_recovery_id', 'uuid'], ['audit_record_id', 'uuid'],
  ['created_at', 'timestamp with time zone'],
] as const
const OPTIONS = ['security_barrier=true', 'security_invoker=true']
function refuse(condition: unknown, code: string): asserts condition {
  assert(condition, `UE_PROOF_RECOVERY_VIEW_${code}`)
}

/** Only parser positions and an explicit public qualifier on a RangeVar are
 * irrelevant. Literals, aliases, casts, operators, predicates and other schemas
 * remain part of the comparison. */
function normalized(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalized)
  if (!value || typeof value !== 'object') return value
  const result: Record<string, unknown> = {}
  for (const [key, child] of Object.entries(value)) {
    if (['location', 'stmt_location', 'stmt_len'].includes(key)) continue
    if (key === 'RangeVar' && child && typeof child === 'object' && !Array.isArray(child)) {
      const range = { ...child } as Record<string, unknown>
      if (range.schemaname === 'public') delete range.schemaname
      result[key] = normalized(range)
    } else result[key] = normalized(child)
  }
  return result
}

async function statements(sql: string) {
  const parsed = await parseSql(sql)
  refuse(parsed.ok, 'SQL_PARSE_REQUIRED')
  return parsed
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[], code: string) {
  refuse(isDeepStrictEqual(Object.keys(value).sort(), [...keys].sort()), code)
}

function viewRange(range: ParseNode | undefined) {
  refuse(range?.schemaname === 'public' && range.relname === NAME &&
    range.relpersistence === 'p' && !range.catalogname && range.inh === true, 'IDENTITY_REQUIRED')
}

function sourceAcl(value: unknown) {
  const entries = typeof value === 'string' && value.startsWith('{') && value.endsWith('}')
    ? value.slice(1, -1).split(',') : Array.isArray(value) ? value : []
  const expected = [
    `${OWNER}=arwdDxt/${OWNER}`,
    ...READERS.map(role => `${role}=r/${OWNER}`),
  ]
  refuse(entries.every(entry => typeof entry === 'string') &&
    isDeepStrictEqual([...entries].sort(), expected.sort()), 'EXACT_ACL_REQUIRED')
}

function selected(objects: readonly UpgradeObject[], kind: string, id: string) {
  const rows = objects.filter(object => object.kind === kind && object.id === id)
  refuse(rows.length === 1, 'COMPLETE_UNIQUE_CATALOG_REQUIRED')
  return rows[0]
}

async function validateCatalog(objects: readonly UpgradeObject[], query: unknown) {
  for (const object of objects.filter(object => ownedFacet(object.id))) {
    refuse(object.id === ID && ['relation', 'view', 'type'].includes(object.kind) ||
      object.id === ARRAY_ID && object.kind === 'type' ||
      object.kind === 'column' && COLUMNS.some(([name]) => object.id === `${ID}.${name}`), 'EXTRA_CATALOG_FACET_REFUSED')
  }
  const relation = selected(objects, 'relation', ID).definition
  exactKeys(relation, ['kind', 'owner', 'rls', 'force', 'acl'], 'RELATION_FACETS_REQUIRED')
  refuse(relation.kind === 'v' && relation.owner === OWNER && relation.rls === false && relation.force === false,
    'SOURCE_RELATION_REQUIRED')
  sourceAcl(relation.acl)
  const view = selected(objects, 'view', ID).definition
  exactKeys(view, ['kind', 'definition', 'options', 'columns'], 'VIEW_FACETS_REQUIRED')
  refuse(view.kind === 'v' && isDeepStrictEqual(view.options, OPTIONS) && typeof view.definition === 'string',
    'INVOKER_BARRIER_REQUIRED')
  const definition = await statements(view.definition)
  refuse(definition.statements.length === 1 && definition.statements[0].SelectStmt &&
    isDeepStrictEqual(normalized(definition.statements[0]), normalized(query)), 'SOURCE_QUERY_REQUIRED')
  refuse(Array.isArray(view.columns) && view.columns.length === COLUMNS.length, 'SOURCE_COLUMNS_REQUIRED')
  const generic = objects.filter(object => object.kind === 'column' && object.id.startsWith(ID + '.'))
  refuse(generic.length === COLUMNS.length, 'COMPLETE_COLUMNS_REQUIRED')
  for (const [index, [name, type]] of COLUMNS.entries()) {
    const column = view.columns[index] as Record<string, unknown>
    exactKeys(column, ['position', 'name', 'type', 'notnull', 'identity', 'generated', 'acl', 'collation'], 'COLUMN_FACETS_REQUIRED')
    const collation = type === 'text' ? '"default"' : null
    refuse(column.position === index + 1 && column.name === name && column.type === type &&
      column.notnull === false && column.identity === '' && column.generated === '' && column.acl === null &&
      column.collation === collation, 'SOURCE_COLUMN_SHAPE_REQUIRED')
    const actual = selected(generic, 'column', `${ID}.${name}`).definition
    refuse(isDeepStrictEqual(actual, { type, notnull: false, identity: '', generated: '', acl: null,
      collation, default: null }), 'COLUMN_FACET_BINDING_REQUIRED')
  }
  // PostgreSQL creates both row and array types with the view. Their source
  // shapes are fixed too; do not ignore an inconsistent type/ACL observation.
  for (const array of [false, true]) {
    const type = selected(objects, 'type', array ? ARRAY_ID : ID).definition
    const reference = array ? type.element : type.relation
    refuse(reference === NAME || reference === ID, 'COMPOSITE_TYPE_REFERENCE_REQUIRED')
    const expected = { kind: array ? 'b' : 'c', owner: OWNER, category: array ? 'A' : 'C', base: null,
      element: array ? reference : null, relation: array ? null : reference, notnull: false,
      default: null, acl: null, input: array ? 'array_in' : 'record_in',
      output: array ? 'array_out' : 'record_out', collation: null }
    refuse(isDeepStrictEqual(type, expected), 'SOURCE_COMPOSITE_TYPES_REQUIRED')
  }
}

function ownedFacet(id: string) {
  // Existing trigger/constraint inspectors use regclass::text, which may omit
  // public. Reject their bare aliases too; required facets stay qualified.
  return [ID, ARRAY_ID, NAME, `_${NAME}`].some(name => id === name || id.startsWith(name + '.'))
}

function ownedRange(range: ParseNode | undefined) {
  return range?.relname === NAME && (!range.schemaname || range.schemaname === 'public')
}

/** Inspect actual identifiers, never SQL substrings or function-body text. A
 * disguised header must not send owned-view effects to the generic ACL lane. */
function targetsOwnedView(node: ParseNode): boolean {
  const ownedName = (object: ParseNode | undefined) => {
    const names = object?.List?.items?.map((item: ParseNode) => item.String?.sval)
    return names && (names.length === 1 && [NAME, `_${NAME}`].includes(names[0]) ||
      names.length === 2 && names[0] === 'public' && [NAME, `_${NAME}`].includes(names[1]))
  }
  if (node.GrantStmt?.targtype === 'ACL_TARGET_ALL_IN_SCHEMA' && node.GrantStmt.objtype === 'OBJECT_TABLE' &&
      node.GrantStmt.objects?.some((object: ParseNode) => object.String?.sval === 'public')) return true
  if (node.GrantStmt?.objtype === 'OBJECT_TYPE' && node.GrantStmt.objects?.some(ownedName)) return true
  if (node.AlterOwnerStmt?.objectType === 'OBJECT_TYPE' && ownedName(node.AlterOwnerStmt.object)) return true
  if (node.RenameStmt?.renameType === 'OBJECT_TYPE' && ownedName(node.RenameStmt.object)) return true
  if (node.AlterObjectSchemaStmt?.objectType === 'OBJECT_TYPE' && ownedName(node.AlterObjectSchemaStmt.object)) return true
  if (node.DropStmt && ['OBJECT_VIEW', 'OBJECT_MATVIEW', 'OBJECT_TABLE', 'OBJECT_TYPE'].includes(node.DropStmt.removeType)) {
    if (node.DropStmt.objects?.some(ownedName)) return true
  }
  const visit = (value: unknown): boolean => {
    if (Array.isArray(value)) return value.some(visit)
    if (!value || typeof value !== 'object') return false
    const object = value as ParseNode
    // PostgreSQL embeds some RangeVars directly under relation/view/rel and
    // wraps others in RangeVar. Both are actual parser nodes, not string text.
    if (typeof object.relname === 'string' && ownedRange(object)) return true
    return Object.values(object).some(visit)
  }
  return visit(node)
}

function noOtherViews(objects: readonly UpgradeObject[]) {
  for (const object of objects) {
    if (object.kind === 'view' || object.kind === 'relation' && ['v', 'm'].includes(String(object.definition.kind)))
      refuse(object.id === ID && object.definition.kind === 'v', 'UNKNOWN_OR_MATERIALIZED_REFUSED')
  }
}

/** The caller consumes only returned indices. Unrelated sections remain subject
 * to the forward planner's existing strict grammar and catalogue admission. */
export async function planProofRecoveryViewSections(
  beforeInput: readonly UpgradeObject[], afterInput: readonly UpgradeObject[], sectionInput: readonly DumpSection[],
): Promise<Map<number, UpgradeStatement[]>> {
  // All source/caller bytes are captured before the first asynchronous parse.
  const before = structuredClone(beforeInput), after = structuredClone(afterInput), sections = structuredClone(sectionInput)
  noOtherViews(before); noOtherViews(after)
  const viewSections = sections.map((section, index) => ({ section, index }))
    .filter(({ section }) => /VIEW/i.test(section.type))
  for (const { section } of viewSections) refuse(section.type === 'VIEW' && section.schema === 'public' &&
    section.name === NAME && section.owner === OWNER, 'DUMP_VIEW_SCOPE_REQUIRED')
  const target = after.some(object => ownedFacet(object.id))
  const existing = before.some(object => ownedFacet(object.id))
  const aclSections = sections.map((section, index) => ({ section, index }))
    .filter(({ section }) => section.type === 'ACL' && [NAME, `TABLE ${NAME}`].includes(section.name))
  const namedAcl = aclSections.map(value => value.section)
  refuse(namedAcl.every(value => value.schema === 'public'), 'DUMP_VIEW_SCOPE_REQUIRED')
  const claimed = new Set([...viewSections, ...aclSections].map(value => value.index))
  for (const [index, section] of sections.entries()) {
    if (claimed.has(index)) continue
    const parsed = await statements(section.sql)
    refuse(!parsed.statements.some(targetsOwnedView), 'UNBOUND_OWNED_OPERATION_REFUSED')
  }
  if (!target && !viewSections.length && !existing && !namedAcl.length) return new Map()
  refuse(target && viewSections.length === 1, 'SINGLE_SOURCE_VIEW_REQUIRED')
  const source = await statements(PROOF_RECOVERY_INVENTORY_DEFINITION)
  refuse(source.statements.length === 1 && source.statements[0].SelectStmt, 'LITERAL_SOURCE_REQUIRED')
  await validateCatalog(after, source.statements[0])
  if (existing) await validateCatalog(before, source.statements[0])

  const expectedCreate = await statements(`CREATE VIEW public.${NAME} WITH (security_barrier=true,security_invoker=true) AS ${PROOF_RECOVERY_INVENTORY_DEFINITION}`)
  const expectedOwner = await Promise.all(['VIEW', 'TABLE'].map(kind => statements(`ALTER ${kind} public.${NAME} OWNER TO ${OWNER}`)))
  const { section, index } = viewSections[0]
  const parsed = await statements(section.sql)
  refuse(parsed.statements.length === 2, 'CREATE_AND_OWNER_ONLY_REQUIRED')
  const create = parsed.statements[0].ViewStmt
  refuse(create && !create.replace && create.withCheckOption === 'NO_CHECK_OPTION', 'ADDITIVE_CREATE_REQUIRED')
  viewRange(create.view)
  const optionValues = (create.options ?? []).map((entry: ParseNode) => {
    const option = entry.DefElem
    refuse(option && option.defaction === 'DEFELEM_UNSPEC' && !option.defnamespace &&
      ['security_barrier', 'security_invoker'].includes(option.defname) && option.arg?.String?.sval === 'true', 'SOURCE_OPTIONS_REQUIRED')
    return `${option.defname}=true`
  }).sort()
  refuse(isDeepStrictEqual(optionValues, OPTIONS), 'SOURCE_OPTIONS_REQUIRED')
  const withoutOptions = (value: ParseNode) => { const copy = structuredClone(value); delete copy.ViewStmt.options; return normalized(copy) }
  refuse(isDeepStrictEqual(withoutOptions(parsed.statements[0]), withoutOptions(expectedCreate.statements[0])), 'CREATE_SOURCE_AST_REQUIRED')
  refuse(expectedOwner.some(owner => isDeepStrictEqual(normalized(owner.statements[0]), normalized(parsed.statements[1]))), 'EXACT_OWNER_STATEMENT_REQUIRED')
  const result = new Map<number, UpgradeStatement[]>()
  result.set(index, existing ? [] : parsed.texts.map(sql => ({ phase: 'view', object: ID, sql, role: OWNER })))

  refuse(aclSections.length === 1, 'SINGLE_ACL_SECTION_REQUIRED')
  const acl = aclSections[0]
  refuse(acl.section.owner === OWNER, 'ACL_OWNER_REQUIRED')
  const grants = await statements(acl.section.sql), effective = new Set<string>(), granted = new Set<string>()
  refuse(grants.statements.length > 0, 'ACL_STATEMENTS_REQUIRED')
  for (const node of grants.statements) {
    const grant = node.GrantStmt
    refuse(grant && Object.keys(node).length === 1 && grant.targtype === 'ACL_TARGET_OBJECT' &&
      grant.objtype === 'OBJECT_TABLE' && !grant.grant_option && grant.behavior === 'DROP_RESTRICT' &&
      grant.objects?.length === 1, 'SELECT_ACL_ONLY_REQUIRED')
    viewRange(grant.objects[0].RangeVar)
    refuse(!grant.grantor || grant.grantor.roletype === 'ROLESPEC_CSTRING' && grant.grantor.rolename === OWNER, 'ACL_GRANTOR_REQUIRED')
    const privileges = grant.privileges ?? []
    refuse((!grant.is_grant && privileges.length === 0) || privileges.length === 1 &&
      privileges[0].AccessPriv?.priv_name === 'select' && !privileges[0].AccessPriv.cols?.length, 'SELECT_ACL_ONLY_REQUIRED')
    const roles = (grant.grantees ?? []).map((entry: ParseNode) => entry.RoleSpec)
    refuse(roles.length > 0, 'ACL_READERS_REQUIRED')
    for (const role of roles) {
      const name = role?.roletype === 'ROLESPEC_PUBLIC' ? 'PUBLIC' : role?.roletype === 'ROLESPEC_CSTRING' ? role.rolename : undefined
      refuse(typeof name === 'string' && (READERS.includes(name as typeof READERS[number]) || !grant.is_grant && name === 'PUBLIC'), 'ACL_READERS_REQUIRED')
      if (grant.is_grant) {
        refuse(!granted.has(name), 'DUPLICATE_GRANT_REFUSED')
        granted.add(name); effective.add(name)
      } else effective.delete(name)
    }
  }
  refuse(isDeepStrictEqual([...effective].sort(), [...READERS]), 'COMPLETE_SELECT_ACL_REQUIRED')
  result.set(acl.index, existing ? [] : grants.texts.map(sql => ({ phase: 'target-acl', object: ID, sql, role: OWNER })))
  return result
}
