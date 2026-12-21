import type { StorageAuthorityEntry } from './types'
export const privacyNoticeDeliveryEntries:StorageAuthorityEntry[]=[{
 table:'ue_privacy_notice_deliveries',classification:'TENANT_RLS_REQUIRED',
 reason:'AFP10 actor-driven encrypted notice outbox. Canonical tenant session plus the original privacy-notice parent visibility is a restrictive AND boundary. Exact adopted assessment/routing/provider identity and independent notice approval bind every send. Bounded committed leases precede I/O; signed exact receipt readback precedes delivery reconciliation. Terminal readback may verify existing receipt but never reset/send. No scheduler, SYSTEM authority or production activation is inferred.',
 supportingCapability:['lib/operations/privacy-notice-delivery.ts','lib/operations/privacy-notice-provider.ts','app/api/admin/operations/incidents/[id]/notices/[noticeId]/delivery/route.ts'],
 requiredRuntimePrivileges:['SELECT','INSERT','UPDATE'],requiredSystemPrivileges:[],invocationAuthority:'TENANT_USER',dbExecutionPrincipal:'TENANT_RUNTIME',reviewPriority:'HIGH',
}]
