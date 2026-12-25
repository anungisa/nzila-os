import type { StorageAuthorityEntry } from './types'
export const BRANCH_REPORTING_TABLE = 'ue_branch_reporting_snapshots'
export const branchReportingSnapshotEntry: StorageAuthorityEntry = {
  table: BRANCH_REPORTING_TABLE,
  classification: 'TENANT_RLS_REQUIRED',
  reason: '0148: one immutable source-computed primary-intake publication per branch. No runtime/system table privileges. Closed session-bound helpers publish only under exact adopted critical policy and return only complete22-branch count bands to the exact recipient.',
  supportingCapability: ['lib/governance/branch-reporting.ts'],
  requiredRuntimePrivileges: [], requiredSystemPrivileges: [],
  invocationAuthority: 'TENANT_USER', dbExecutionPrincipal: 'TENANT_RUNTIME', reviewPriority: 'NONE',
}
export function compileBranchReportingStorageSql(): string {
  return `CREATE TABLE public.ue_branch_reporting_snapshots (
    organization_id uuid PRIMARY KEY REFERENCES public.organizations(id),
    id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    policy_version_id uuid NOT NULL REFERENCES public.ue_governance_instrument_versions(id),
    policy_content_sha256 text NOT NULL CHECK(policy_content_sha256~'^[0-9a-f]{64}$'),
    publisher_user_id text NOT NULL,
    publication_month text NOT NULL CHECK(publication_month~'^20[0-9]{2}-(0[1-9]|1[0-2])$'),
    active_count integer NOT NULL CHECK(active_count=0 OR active_count>=20),
    resolved_count integer NOT NULL CHECK(resolved_count=0 OR resolved_count>=20),
    source_sha256 text NOT NULL CHECK(source_sha256~'^[0-9a-f]{64}$'),
    published_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(published_at))
  );
  ALTER TABLE public.ue_branch_reporting_snapshots OWNER TO ue_v2_owner;
  ALTER TABLE public.ue_branch_reporting_snapshots ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.ue_branch_reporting_snapshots FORCE ROW LEVEL SECURITY;
  REVOKE ALL ON public.ue_branch_reporting_snapshots FROM PUBLIC,union_eyes_runtime,union_eyes_system;`
}
