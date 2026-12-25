import type { StorageAuthorityEntry } from './types'
/** Tenant actors invoke closed functions; neither runtime receives raw custody DML. */
export const documentCopyCustodyEntries: StorageAuthorityEntry[] = ['ue_document_copy_custody','ue_document_copy_bindings'].map(table=>({
  table, classification:'TENANT_RLS_REQUIRED',
  reason:'Immutable server-observed exact-version document upload custody and accepted-version bindings. A closed NOLOGIN custodian alone reads/inserts through source-owned session and parent checks with transaction-coupled audit. No raw tenant or SYSTEM table privileges, historical binding inference, provider activation or disposal authority is implied.',
  supportingCapability:['lib/documents/provider-copy-custody.ts','lib/documents/intake-lifecycle.ts','lib/retention/document-provider-disposition.ts','db/auth/document-copy-custody.ts'],
  requiredRuntimePrivileges:[],requiredSystemPrivileges:[],invocationAuthority:'TENANT_USER',dbExecutionPrincipal:'TENANT_RUNTIME',reviewPriority:'HIGH',
}))
