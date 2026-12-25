/** Canonical registration adapter: exact current source descriptors determine
 * every relation-specific grant, policy and trigger. No target catalogue drives installation. */
import type { SecurityCompanion, SecurityCompanionSourceTable } from './security-companions'
import {
  INSTITUTION_EXIT_AUTH_METADATA_RELATION_CATALOG_QUERY,
  institutionExitAuthMetadataRelationViolations,
} from './institution-exit-auth-metadata'
import { exitSourceRelationsForTables, type ExitSourceTableInput } from './institution-exit-source-relations'
import {
  compileInstitutionExitAuthorityForTables, institutionExitPolicyTablesForTables,
  INSTITUTION_EXIT_SOURCE_FUNCTION_CATALOG_QUERY, institutionExitSourceFunctionViolations,
  INSTITUTION_EXIT_AUTH_POLICY_CATALOG_QUERY, institutionExitAuthPolicyViolations,
  INSTITUTION_EXIT_AUTH_ACL_CATALOG_QUERY, institutionExitAuthAclViolations,
  INSTITUTION_EXIT_CLOSED_ROLES_CATALOG_QUERY, institutionExitClosedRoleViolations,
  INSTITUTION_EXIT_AUTH_TRIGGER_CATALOG_QUERY, institutionExitAuthTriggerViolations,
} from './institution-exit-source-contract'
const sourceTables = (tables: readonly SecurityCompanionSourceTable[]): ExitSourceTableInput[] => tables.map(table => {
  if ((!table.name.includes('.') || table.name.startsWith('public.')) && !table.columns?.length)
    throw Error('EXIT_COMPANION_CURRENT_SOURCE_COLUMNS_REQUIRED:' + table.name)
  return { name: table.name, columns: table.columns ?? [], foreignKeys: table.foreignKeys }
})
const queries = [INSTITUTION_EXIT_SOURCE_FUNCTION_CATALOG_QUERY, INSTITUTION_EXIT_AUTH_POLICY_CATALOG_QUERY,
  INSTITUTION_EXIT_AUTH_ACL_CATALOG_QUERY, INSTITUTION_EXIT_CLOSED_ROLES_CATALOG_QUERY, INSTITUTION_EXIT_AUTH_TRIGGER_CATALOG_QUERY,
  INSTITUTION_EXIT_AUTH_METADATA_RELATION_CATALOG_QUERY]
function inspect(rows: Record<string, unknown>[], tables: readonly SecurityCompanionSourceTable[]) {
  if (rows.some(row => ![0, 1, 2, 3, 4, 5].includes(row.source_facet as number) || !row.source_row || typeof row.source_row !== 'object' || Array.isArray(row.source_row)))
    return ['Exact institution exit catalogue facet transport required']
  const facet = (index: number) => rows.filter(row => row.source_facet === index).map(row => row.source_row as Record<string, unknown>)
  return [...institutionExitSourceFunctionViolations(facet(0), exitSourceRelationsForTables(sourceTables(tables))),
    ...institutionExitAuthPolicyViolations(facet(1)), ...institutionExitAuthAclViolations(facet(2)), ...institutionExitClosedRoleViolations(facet(3)), ...institutionExitAuthTriggerViolations(facet(4)),
    ...institutionExitAuthMetadataRelationViolations(facet(5))]
}
export const INSTITUTION_EXIT_COMPANION: SecurityCompanion = {
  id: 'institution-exit-lifecycle', source: 'apps/union-eyes/db/auth/institution-exit-companion.ts', kind: 'FUNCTIONS',
  // Only function-catalogue projectors use the zero-scope form. It grants no
  // relation capture scope. Both canonical installation paths bind plan.tables.
  compile: () => compileInstitutionExitAuthorityForTables([]),
  compileForTables: tables => compileInstitutionExitAuthorityForTables(sourceTables(tables)),
  catalogQuery: queries.map((query, index) => `SELECT ${index} AS source_facet,to_jsonb(source_row) AS source_row FROM (${query}) source_row`).join(' UNION ALL '),
  inspect: rows => inspect(rows, []), inspectForTables: inspect,
  requiredTables: ['ue_tenant_exit_programmes', 'ue_tenant_exit_lifecycle_events', 'ue_tenant_exit_source_freezes', 'ue_tenant_exit_closure_capabilities'],
  policyTables: institutionExitPolicyTablesForTables([]),
  policyTablesForTables: tables => institutionExitPolicyTablesForTables(sourceTables(tables)),
}
