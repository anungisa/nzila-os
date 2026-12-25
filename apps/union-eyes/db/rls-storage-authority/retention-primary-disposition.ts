import type {StorageAuthorityEntry} from './types'
export const retentionPrimaryDispositionEntries:StorageAuthorityEntry[]=[{table:'ue_retention_primary_dispositions',classification:'TENANT_RLS_REQUIRED',
 reason:'Immutable primary retention effect receipts. Only a closed source-owned executor may insert after exact current critical2 kernel adoption, immutable source digest, current retention period and holds. Runtime may only read within its canonical organization/private instrument scope; no SYSTEM, generic message UPDATE or receipt rewrite. Canonical audit is mandatory at deferred transaction settlement.',
 supportingCapability:['lib/retention/retention-obligation.ts','db/auth/retention-primary-disposition.ts','app/api/admin/retention/obligations/[id]/route.ts'],
 requiredRuntimePrivileges:['SELECT'],requiredSystemPrivileges:[],invocationAuthority:'TENANT_USER',dbExecutionPrincipal:'TENANT_RUNTIME',reviewPriority:'HIGH'}]
