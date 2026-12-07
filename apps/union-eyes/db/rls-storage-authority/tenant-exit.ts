import type { StorageAuthorityEntry } from './types'
/** This scope is private request metadata/ciphertext, not a case-content/controller grant. */
export const tenantExitEntries: StorageAuthorityEntry[] = [
  {
    table: 'ue_tenant_exit_requests',
    classification: 'USER_RLS_REQUIRED',
    reason:
      'Requester-private selected-case export intent. Current canonical user+organization only; guarded phase changes and mandatory same-transaction audit. Institution/controller/retention/holds remain unverified and deletion blocked. Receipt confirmation is derived only from a server-signed immutable canonical audit proof, never a writable request phase.',
    supportingCapability: ['app/api/tenant-exit/requests/route.ts', 'lib/tenant-exit/service.ts'],
    requiredRuntimePrivileges: ['SELECT', 'INSERT', 'UPDATE'],
    requiredSystemPrivileges: [],
    invocationAuthority: 'TENANT_USER',
    dbExecutionPrincipal: 'TENANT_RUNTIME',
    reviewPriority: 'NONE',
  },
  {
    table: 'ue_tenant_exit_artifacts',
    classification: 'USER_RLS_REQUIRED',
    reason:
      'Immutable authenticated ciphertext of bounded, explicitly partial selected primary case fields/member-staff notes/typed audit headers. Ordinary row SELECT exposes no plaintext. Preparation and release require fresh case export/internal authority; every encrypted binding/inner manifest/digest is verified before use. No SYSTEM access or deletion.',
    supportingCapability: [
      'app/api/tenant-exit/requests/[id]/artifact/route.ts',
      'lib/tenant-exit/artifact-envelope.ts',
      'lib/tenant-exit/service.ts',
    ],
    requiredRuntimePrivileges: ['SELECT', 'INSERT'],
    requiredSystemPrivileges: [],
    invocationAuthority: 'TENANT_USER',
    dbExecutionPrincipal: 'TENANT_RUNTIME',
    reviewPriority: 'NONE',
  },
  {
    table: 'ue_tenant_exit_programmes',
    classification: 'TENANT_RLS_REQUIRED',
    reason:
      'Governed whole-organization exit (platform 0129, OPS-07): direct organization_id uuid NOT NULL, protected by scoped cache 0090 (FORCE RLS, ue_create_direct_org_rls_policy). Proposed by an administrator under its own critical two-approval kernel request; authorized only once the kernel satisfies it; exported with a bound manifest digest; delivered only on the undisclosed content digest; access revoked only on or after the effective date with no tenant-plane access remaining, recording disposal as authorized or held by live legal holds (guard). One live programme per organization; never deleted. Audited atomically.',
    supportingCapability: ['lib/tenant-exit/programme.ts', 'app/api/admin/tenant-exit/programmes/route.ts', 'app/api/admin/tenant-exit/programmes/[id]/route.ts'],
    requiredRuntimePrivileges: ['SELECT', 'INSERT', 'UPDATE'],
    requiredSystemPrivileges: [],
    invocationAuthority: 'TENANT_USER',
    dbExecutionPrincipal: 'TENANT_RUNTIME',
    reviewPriority: 'HIGH',
  },
  {
    table: 'ue_tenant_exit_export_parts',
    classification: 'TENANT_RLS_REQUIRED',
    reason:
      'Sealed parts of a governed organization export (platform 0129, OPS-07): direct organization_id uuid NOT NULL, protected by scoped cache 0090. AES-256-GCM ciphertext bound to organization, programme and part; written only while the programme is authorized (guard), never changed or deleted. Each decrypted download is audited.',
    supportingCapability: ['lib/tenant-exit/organization-export.ts', 'lib/tenant-exit/programme.ts', 'app/api/admin/tenant-exit/programmes/[id]/parts/[sequence]/route.ts'],
    requiredRuntimePrivileges: ['SELECT', 'INSERT'],
    requiredSystemPrivileges: [],
    invocationAuthority: 'TENANT_USER',
    dbExecutionPrincipal: 'TENANT_RUNTIME',
    reviewPriority: 'HIGH',
  },
]
