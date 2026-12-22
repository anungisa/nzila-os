import type { StorageAuthorityEntry } from './types'

export const ssoSessionAuthorizationEntry: StorageAuthorityEntry = {
  table: 'ue_sso_session_authorizations', classification: 'SYSTEM_ONLY',
  reason: '0149: durable exact OIDC-session completion and monotonic deny-only recovery. Never a cookie, caller-supplied audit or tenant authority. Current provider/version and canonical binding are rechecked by the source-owned session verifier on every request and by restrictive raw-session RLS.',
  supportingCapability: ['lib/sso/oidc-runtime.ts', 'lib/sso/provider-session-authority.ts'],
  requiredRuntimePrivileges: [], requiredSystemPrivileges: ['SELECT', 'INSERT', 'UPDATE'],
  invocationAuthority: 'MIXED', dbExecutionPrincipal: 'SYSTEM_RUNTIME', reviewPriority: 'HIGH',
}

/** Only for prospective follow-on source; the canonical constructor derives
 * this table from the ordinary Drizzle schema before installing companions. */
export function compileSsoSessionAuthorizationStorageSql(): string {
  return `CREATE TABLE public.ue_sso_session_authorizations(
 session_id uuid PRIMARY KEY,attempt_id uuid NOT NULL CONSTRAINT ue_sso_session_authorizations_attempt_id_unique UNIQUE,organization_id uuid NOT NULL,
 provider_id uuid NOT NULL,provider_version integer NOT NULL CONSTRAINT ue_sso_session_authorizations_version_positive CHECK(provider_version>0),user_id text NOT NULL,
 completed_at timestamptz NOT NULL DEFAULT statement_timestamp() CONSTRAINT ue_sso_session_authorizations_completed_finite CHECK(isfinite(completed_at)),
 revoked_at timestamptz CONSTRAINT ue_sso_session_authorizations_revoked_finite CHECK(revoked_at IS NULL OR(isfinite(revoked_at) AND revoked_at>=completed_at)));
 ALTER TABLE public.ue_sso_session_authorizations OWNER TO ue_v2_owner;
 ALTER TABLE public.ue_sso_session_authorizations ENABLE ROW LEVEL SECURITY;
 ALTER TABLE public.ue_sso_session_authorizations FORCE ROW LEVEL SECURITY;
 REVOKE ALL ON public.ue_sso_session_authorizations FROM PUBLIC,union_eyes_runtime;
 GRANT SELECT,INSERT,UPDATE ON public.ue_sso_session_authorizations TO union_eyes_system;
 CREATE POLICY ue_sso_session_system ON public.ue_sso_session_authorizations TO union_eyes_system USING(true) WITH CHECK(true);`
}
