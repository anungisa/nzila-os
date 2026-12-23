/** Exact contribution of the institution-exit companion to relations owned by
 * other companions. It freezes every organization-owned relation and lets its
 * closed custodians read them. Those owners' own inspectors admit this and
 * nothing else: a renamed, re-timed, conditional, disabled or repointed trigger,
 * or any other extra grantee, privilege or column, remains a violation.
 *
 * Presence is not decided here. The complete source projection requires the
 * trigger and grants wherever the exit programme is installed.
 */
import { EXIT_CATALOGUE_READER, EXIT_CLOSURE_EXECUTOR } from './institution-exit-roles'

export const EXIT_SOURCE_FREEZE_TRIGGER = {
  name: 'zz_ue_exit_source_freeze',
  function_schema: 'public',
  function_name: 'ue_exit_source_freeze_write_guard',
  tgtype: 31,
} as const
type Row = Record<string, unknown>
/** Catalogue queries name the same facts differently; every fact must be reported and exact. */
const exact = (row: Row, keys: readonly string[], value: unknown) => {
  const reported = keys.filter(key => key in row)
  return reported.length > 0 && reported.every(key => row[key] === value)
}
export function isExactExitSourceFreezeTrigger(row: Row): boolean {
  return row.name === EXIT_SOURCE_FREEZE_TRIGGER.name
    && row.function_schema === EXIT_SOURCE_FREEZE_TRIGGER.function_schema
    && row.function_name === EXIT_SOURCE_FREEZE_TRIGGER.function_name
    && Number(row.tgtype) === EXIT_SOURCE_FREEZE_TRIGGER.tgtype
    && row.tgenabled === 'O' && row.tgdeferrable === false && row.tginitdeferred === false
    && ('unconditional' in row ? row.unconditional === true : row.has_condition === false)
    && row.columns === '' && exact(row, ['args', 'args_hex'], '')
    && row.old_table === null && row.new_table === null
    && (!('is_constraint' in row) || row.is_constraint === false)
}
/** At most one exact freeze per relation belongs to the companion; duplicates stay visible to the owner. */
export function withoutExitSourceFreeze<T extends Row>(triggers: readonly T[], relationKey?: string): T[] {
  const admitted = new Set<unknown>()
  return triggers.filter(row => {
    const relation = relationKey === undefined ? '' : row[relationKey]
    if (admitted.has(relation) || !isExactExitSourceFreezeTrigger(row)) return true
    admitted.add(relation)
    return false
  })
}

export interface ExitCompositionTable { name: string; columns?: readonly { name: string }[] }
const EXIT_COMPANION_TABLES = ['ue_tenant_exit_programmes', 'ue_tenant_exit_lifecycle_events',
  'ue_tenant_exit_source_freezes', 'ue_tenant_exit_closure_capabilities'] as const
/** Settled-proof census columns read by the finite closure operation. */
export const EXIT_CLOSURE_PROOF_CENSUS_COLUMNS = ['decision_id', 'organization_id', 'claim_id', 'operation',
  'status', 'finished_at', 'audit_record_id', 'envelope_sha256'] as const
export { EXIT_CATALOGUE_READER, EXIT_CLOSURE_EXECUTOR }

export type ExitCatalogueColumns = (relation: string) => readonly string[]
/** Undefined when current source does not install the exit programme: no custodian read is then expected. */
export function exitCatalogueColumns(tables: readonly ExitCompositionTable[]): ExitCatalogueColumns | undefined {
  if (!EXIT_COMPANION_TABLES.every(name => tables.some(table => table.name === name))) return undefined
  return relation => {
    const columns = tables.find(table => table.name === relation)?.columns
    if (!columns?.length) throw new Error('UE_EXIT_COMPOSITION_SOURCE_COLUMNS_REQUIRED:' + relation)
    return columns.map(column => column.name)
  }
}
