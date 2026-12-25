/** Exact operational metadata authority; sensitive case content remains governed separately. */
import type { StorageAuthorityEntry } from './types'
export const operationalControlsEntries: StorageAuthorityEntry[] = [{
  table: 'ue_operational_incidents', classification: 'TENANT_RLS_REQUIRED',
  reason: 'Prospective operational/privacy incident evidence. Real current tenant administrators/presidents, or platform-organization executives, create and manage their own organization records with coupled mandatory audit. Source-owned restrictive authority/intake policies remain an AND boundary over generic policies; original reports and closed evidence are retained. No SYSTEM incident access or case-content authority. Fresh and serving qualification pending.',
  supportingCapability: ['app/api/admin/operations/incidents/route.ts','app/api/admin/operations/incidents/[id]/route.ts','lib/operations/incident-control.ts'],
  requiredRuntimePrivileges: ['SELECT','INSERT','UPDATE'], requiredSystemPrivileges: [],
  invocationAuthority: 'TENANT_USER', dbExecutionPrincipal: 'TENANT_RUNTIME', reviewPriority: 'NONE',
}, {
  table: 'ue_legal_holds', classification: 'TENANT_RLS_REQUIRED',
  reason: 'Legal holds and preservation orders (platform 0128, AFP-10): direct organization_id uuid NOT NULL, protected by scoped 0089 (FORCE RLS, ue_create_direct_org_rls_policy). A hold names data classes (optionally resources), its legal authority and reason; it is placed by the acting administrator and released once by a different one (guard), never changed otherwise or deleted. The expiry guards of inbound payloads and held import sources refuse disposal while a hold covers the record. Audited atomically.',
  supportingCapability: ['lib/retention/legal-holds.ts', 'app/api/admin/retention/legal-holds/route.ts', 'app/api/admin/retention/legal-holds/[id]/release/route.ts'],
  requiredRuntimePrivileges: ['SELECT', 'INSERT', 'UPDATE'], requiredSystemPrivileges: [],
  invocationAuthority: 'TENANT_USER', dbExecutionPrincipal: 'TENANT_RUNTIME', reviewPriority: 'HIGH',
}, {
  table: 'ue_retention_dispositions', classification: 'TENANT_RLS_REQUIRED',
  reason: 'Retention disposition receipts (platform 0128, AFP-10): direct organization_id uuid NOT NULL, protected by scoped 0089. One insert-only row per retention run and data class: the policy applied, eligible, disposed and held counts and the acting administrator (guard). Audited atomically.',
  supportingCapability: ['lib/retention/disposition.ts', 'app/api/admin/retention/route.ts'],
  requiredRuntimePrivileges: ['SELECT', 'INSERT'], requiredSystemPrivileges: [],
  invocationAuthority: 'TENANT_USER', dbExecutionPrincipal: 'TENANT_RUNTIME', reviewPriority: 'NONE',
}, {
  table: 'ue_privacy_incident_notices', classification: 'TENANT_RLS_REQUIRED',
  reason: 'Privacy incident notices (platform 0128/0131, AFP-10 C2): direct organization_id uuid NOT NULL, protected by scoped 0089 plus the restrictive canonical-session and visible privacy-parent authority for all runtime operations. Ordinary organization membership cannot read or directly transition a notice. New service notices bind the exact adopted assessment version; historical notices are not silently rebound. A notice is approved once by someone other than its preparer, then internally recorded as delivered with evidence or failed, and acknowledged once (guard); never deleted. Closure requires every exact recipient scope delivered under the current independently adopted assessment and no pending attempt. Audited atomically; tenant audit projections for the notice and incident follow the same parent visibility. External provider delivery is not established.',
  supportingCapability: ['db/auth/privacy-notice-parent-authority.ts', 'db/auth/privacy-notice-audit-authority.ts', 'db/auth/privacy-assessment-current-authority.ts', 'lib/operations/privacy-notices.ts', 'app/api/admin/operations/incidents/[id]/notices/route.ts', 'app/api/admin/operations/incidents/[id]/notices/[noticeId]/route.ts'],
  requiredRuntimePrivileges: ['SELECT', 'INSERT', 'UPDATE'], requiredSystemPrivileges: [],
  invocationAuthority: 'TENANT_USER', dbExecutionPrincipal: 'TENANT_RUNTIME', reviewPriority: 'HIGH',
}]
