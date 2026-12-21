import type { StorageAuthorityEntry } from './types'
/** No generic business grant. Exact source-owned companion grants and fixed-purpose
 * closed readers govern lifecycle evidence, capture freeze and one-shot closure. */
export const institutionExitLifecycleEntries: StorageAuthorityEntry[] = [
  'ue_tenant_exit_lifecycle_events', 'ue_tenant_exit_source_freezes', 'ue_tenant_exit_closure_capabilities',
].map(table => ({
  table, classification: 'TENANT_RLS_REQUIRED',
  reason: 'Prospective whole-institution exit lifecycle. The current canonical programme and independently adopted critical quorum bind classified capture, retained freeze, verified transfer and exact finite closure operation. Runtime has only source-owned lifecycle metadata grants; closed catalogue/closure roles have explicit current-source column scopes. No generic runtime or SYSTEM grant, inherited role power, global offboarding, blanket disposal or external qualification is inferred.',
  supportingCapability: ['db/auth/institution-exit-companion.ts', 'lib/tenant-exit/institution-capture.ts', 'lib/tenant-exit/institution-transfer.ts', 'app/api/admin/tenant-exit/programmes/[id]/lifecycle/route.ts'],
  requiredRuntimePrivileges: [], requiredSystemPrivileges: [], invocationAuthority: 'MIXED', dbExecutionPrincipal: 'MIXED', reviewPriority: 'NONE',
}))
