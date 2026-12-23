import { compileBranchReportingAuthoritySql, BRANCH_REPORTING_CATALOG_QUERY, branchReportingAuthorityViolations, BRANCH_REPORTING_SCOPE } from './branch-reporting-authority'
import { compileSsoProviderCurrentAuthoritySql, SSO_PROVIDER_CURRENT_CATALOG_QUERY, ssoProviderCurrentAuthorityViolations, SSO_PROVIDER_CURRENT_SCOPE } from './sso-provider-current-authority'
import { compileSsoSessionAuthoritySql, SSO_SESSION_AUTHORITY_CATALOG_QUERY, ssoSessionAuthorityViolations, SSO_SESSION_AUTHORITY_SCOPE } from './sso-session-authority'
import { compileDocumentCopyCustodyAuthoritySql } from './document-copy-custody'
import { DOCUMENT_COPY_CUSTODY_CATALOG_QUERY, DOCUMENT_COPY_PUBLIC_SCOPE, documentCopyCustodyViolations } from './document-copy-inspector'
import { compileScheduledInboundExpirySql, scheduledInboundExpiryViolations, SCHEDULED_INBOUND_EXPIRY_CATALOG_QUERY, SCHEDULED_INBOUND_EXPIRY_POLICY_TABLES } from './scheduled-inbound-expiry-provisioning'
import { compileRetentionPrimaryAuthoritySql, compileRetentionPrimaryForTables, inspectRetentionPrimaryForTables, RETENTION_PRIMARY_SCOPE, RETENTION_PRIMARY_CATALOG_QUERY, retentionPrimaryAuthorityViolations } from './retention-primary-disposition'
import { compileAdoptedCriticalInstrumentSql, ADOPTED_CRITICAL_INSTRUMENT_CATALOG_QUERY, adoptedCriticalInstrumentViolations } from './adopted-critical-instrument-authority'
import { exitCatalogueColumns } from './institution-exit-composition'
import { INSTITUTION_EXIT_COMPANION } from './institution-exit-companion'
import { compilePrivacyNoticeDeliveryAuthoritySql, PRIVACY_NOTICE_DELIVERY_SCOPE, PRIVACY_NOTICE_DELIVERY_CATALOG_QUERY, privacyNoticeDeliveryViolations } from './privacy-notice-delivery'
import { compileNarSigningCurrentAuthoritySql, NAR_SIGNING_CURRENT_READER_COLUMNS, NAR_SIGNING_CURRENT_CATALOG_QUERY, narSigningCurrentAuthorityViolations } from './nar-signing-current-authority'
import { compileTenantExitAuthoritySql, TENANT_EXIT_AUTHORITY_READER_COLUMNS, TENANT_EXIT_AUTHORITY_AUTHORITY_SCOPE, TENANT_EXIT_AUTHORITY_AUTHORITY_CATALOG_QUERY, tenantExitAuthorityViolations } from './tenant-exit-runtime-authority'
import { compilePrivateAuthorTransitionSql, PRIVATE_AUTHOR_SCOPE, PRIVATE_AUTHOR_CATALOG_QUERY, privateAuthorTransitionViolations } from './private-author-transition'
import { compileInstrumentApprovalAuthoritySql, INSTRUMENT_APPROVAL_AUTHORITY_CATALOG_QUERY, INSTRUMENT_APPROVAL_READER_COLUMNS, INSTRUMENT_APPROVAL_AUTHORITY_SCOPE, instrumentApprovalAuthorityViolations } from './instrument-approval-authority'
import { compileCanonicalAuditFamilySql, CANONICAL_AUDIT_FAMILY_CATALOG_QUERY, canonicalAuditFamilyViolations } from './canonical-audit-head-authority'
import {compileHandoffPacketJsonSql,HANDOFF_PACKET_JSON_CATALOG_QUERY,handoffPacketJsonViolations} from './handoff-packet-json-source'
import {compileHandoffPacketReadSql,HANDOFF_PACKET_READ_CATALOG_QUERY,handoffPacketReadViolations,HANDOFF_PACKET_READ_SCOPE} from './handoff-packet-read-authority'
import {compileCaseDecisionJsonSql,CASE_DECISION_JSON_CATALOG_QUERY,caseDecisionJsonViolations} from './case-decision-json-source'
import {compileCatalogInstalledProfileSql,CATALOG_INSTALLED_PROFILE_CATALOG_QUERY,catalogInstalledProfileViolations,CATALOG_INSTALLED_PROFILE_SOURCE_PATH} from './catalog-installed-profile-source'
import {scopeCompleteCompanionSourceContext} from '../../../../tooling/scripts/lib/union-eyes-companion-source-context'
/** One reviewed registration binds installation, projection and catalogue verification.
 * Function identities come from each SQL producer, never a second name allowlist. */
import { compileMemberAccessProjectionSql, MEMBER_ACCESS_PROJECTION_CATALOG_QUERY, memberAccessProjectionViolations } from './member-access-projection'
import { compileCaseAssigneePredicateSql, CASE_ASSIGNEE_CATALOG_QUERY, caseAssigneePredicateViolations } from './case-assignee-predicate'
import { compileConversationAssigneePredicateSql, CONVERSATION_ASSIGNEE_CATALOG_QUERY, conversationAssigneePredicateViolations } from './conversation-assignee-predicate'
import { compileQueuedCaseMailSql, QUEUED_CASE_MAIL_FUNCTION_CATALOG_QUERY, queuedCaseMailFunctionViolations } from './queued-case-mail'
import { compileCaseDomainSupportSql, CASE_DOMAIN_SUPPORT_CATALOG_QUERY, caseDomainSupportViolations } from './case-primary-domain-guards'
import { compileDecisionProofObligationPolicies, DECISION_PROOF_OBLIGATION_CATALOG_QUERY, DECISION_PROOF_OBLIGATION_SCOPE, decisionProofObligationStorageViolations } from './decision-proof-obligation-storage'
import { compileDecisionProofRecoveryAuthoritySql, PROOF_RECOVERY_AUTHORITY_CATALOG_QUERY, PROOF_RECOVERY_AUTHORITY_TABLES, PROOF_RECOVERY_AUTHORITY_SCOPE, decisionProofRecoveryAuthorityViolations } from './decision-proof-recovery-authority'
import { compileTrusteeshipApprovalAuthoritySql, TRUSTEESHIP_APPROVAL_AUTHORITY_CATALOG_QUERY, TRUSTEESHIP_APPROVAL_READER_COLUMNS, TRUSTEESHIP_APPROVAL_AUTHORITY_SCOPE, trusteeshipApprovalAuthorityViolations } from './trusteeship-approval-authority'
import { compileExitPortabilityPrivacySql, EXIT_PORTABILITY_PRIVACY_CATALOG_QUERY, EXIT_PORTABILITY_PRIVATE_SCOPE, exitPortabilityPrivacyViolations } from './tenant-exit-portability-privacy'
import { compilePrivacyNoticeParentAuthoritySql, PRIVACY_NOTICE_PARENT_CATALOG_QUERY, PRIVACY_NOTICE_PARENT_SCOPE, privacyNoticeParentAuthorityViolations } from './privacy-notice-parent-authority'
import { compilePrivacyNoticeAuditAuthoritySql, PRIVACY_NOTICE_AUDIT_CATALOG_QUERY, PRIVACY_NOTICE_AUDIT_SCOPE, privacyNoticeAuditAuthorityViolations } from './privacy-notice-audit-authority'
import { compilePrivateGovernanceAuthoritySql, PRIVATE_GOVERNANCE_CATALOG_QUERY, PRIVATE_GOVERNANCE_SCOPE, privateGovernanceAuthorityViolations } from './private-governance-authority'
import { compilePrivacyAssessmentCurrentSql, PRIVACY_ASSESSMENT_CURRENT_CATALOG_QUERY, PRIVACY_ASSESSMENT_CURRENT_SCOPE, privacyAssessmentCurrentViolations } from './privacy-assessment-current-authority'
import { compileProofRecoveryStorageSql, PROOF_RECOVERY_TABLES, PROOF_RECOVERY_STORAGE_CATALOG_QUERY, PROOF_RECOVERY_STORAGE_SCOPE, proofRecoveryStorageViolations } from './decision-proof-recovery-storage'
import { DECISION_PROOF_OBLIGATION_TABLE } from '../rls-storage-authority/decision-proof-obligations'
import { compileDeadlineReminderAuthoritySql, DEADLINE_REMINDER_FUNCTION_CATALOG_QUERY, deadlineReminderFunctionViolations } from './deadline-reminder-authority'
import { compileTenantExitStorageSql, TENANT_EXIT_STORAGE_CATALOG_QUERY, tenantExitStorageViolations, TENANT_EXIT_STORAGE_SCOPE } from './tenant-exit-storage-contract'
import { compileNotificationProviderIdentitySql, NOTIFICATION_PROVIDER_CATALOG_QUERY, notificationProviderIdentityViolations } from './notification-provider-identity'
import { compileSurveyAnonymitySql, SURVEY_ANONYMITY_CATALOG_QUERY, surveyAnonymityViolations, SURVEY_ANONYMITY_POLICY_TABLES } from './survey-anonymity-authority'
import { compileInstitutionExitStorageSql, INSTITUTION_EXIT_STORAGE_CATALOG_QUERY, INSTITUTION_EXIT_STORAGE_SCOPE, institutionExitStorageViolations } from './institution-exit-storage-contract'
import { compileFormalPersonIdentitySql, FORMAL_PERSON_IDENTITY_CATALOG_QUERY, FORMAL_PERSON_SOURCE_CATALOG_QUERY, FORMAL_PERSON_READ_CATALOG_QUERY, formalPersonIdentityViolations, formalPersonSourceViolations, formalPersonReadViolations, FORMAL_PERSON_MIRROR_CATALOG_QUERY, formalPersonMirrorViolations } from './formal-person-identity'
import { compileCasePersonReviewAuthoritySql, CASE_PERSON_REVIEW_CONTEXT_CATALOG_QUERY, casePersonReviewContextViolations } from './case-person-review-authority'
import { compilePacketReceiptAuthoritySql, PACKET_RECEIPT_CATALOG_QUERY, packetReceiptAuthorityViolations } from './packet-lifecycle-authority'
import { compileSupportGrantCurrentSql } from './support-grant-current-programme'
import { SUPPORT_GRANT_AUTHORITY_CATALOG_QUERY, SUPPORT_GRANT_POLICY_TABLES, supportGrantAuthorityViolations } from './support-grant-authority'
import { compileHealthSafetyWorkflowCurrentInstallationSql } from './health-safety-workflow-programme'
import { healthSafetyWorkflowCatalogueQuery, healthSafetyWorkflowAuthorityViolations } from './health-safety-workflow-current-contract'
import { HS_WORKFLOW_POLICY_TABLES } from './health-safety-workflow-authority'
import {compileExternalPacketCurrentInstallationSql,externalPacketCatalogueQuery,externalPacketCompanionViolations,COMPLETE_EXTERNAL_PACKET_SCOPE} from './external-packet-companion'
import { compileExternalReadPrerequisiteGrantsSql } from '../../lib/external-resource-read/source'
import type { CompleteCompanionSourceContext } from '../../../../tooling/scripts/lib/union-eyes-companion-source-context'

import type { CurrentFunctionDescriptor, CurrentPolicyDescriptor } from '../../../../tooling/scripts/lib/union-eyes-current-security-contract'
import type { PhysicalTriggerDescriptor } from './physical-guard-catalog'
import type { FunctionExecutionAttributes } from '../../../../tooling/scripts/lib/union-eyes-function-execution-attributes'
export interface SecurityCompanionInspectionContext {
  functions: readonly CurrentFunctionDescriptor[]
  executionAttributes?: readonly FunctionExecutionAttributes[]
  requiredPhysicalTriggers: readonly PhysicalTriggerDescriptor[]
  policies?: readonly CurrentPolicyDescriptor[]
  policyTables?: readonly string[]
  completeSource?: CompleteCompanionSourceContext
}

export interface SecurityCompanionSourceTable {
  name: string
  columns?: readonly { name: string; type: string; notNull: boolean; generated?: boolean; sourceOwnedExtension?: string; sourceProfile?: string }[]
  foreignKeys?: readonly { column: string; table: string; referencedColumn: string; constraintColumns?: readonly { column: string; referencedColumn: string }[] }[]
}
export interface SecurityCompanion {
  id: string
  source: string
  kind: 'FUNCTIONS' | 'POLICY_ONLY'
  compile: () => string
  /** Bind relation-specific grants and policies to current constructor source, never a target catalogue. */
  compileForTables?: (tables: readonly SecurityCompanionSourceTable[]) => string
  policyTablesForTables?: (tables: readonly SecurityCompanionSourceTable[]) => readonly string[]
  catalogQuery: string
  inspectForTables?: (rows: Record<string, unknown>[], tables: readonly SecurityCompanionSourceTable[]) => string[] | Promise<string[]>
  inspect: (rows: Record<string, unknown>[], context?: SecurityCompanionInspectionContext) => string[] | Promise<string[]>
  requiredTables?: readonly string[]
  policyTables?: readonly string[]
}
const source = (name: string) => `apps/union-eyes/db/auth/${name}.ts`
export const SECURITY_COMPANIONS: readonly SecurityCompanion[] = [
  { id:'tenant-exit-storage',source:source('tenant-exit-storage-contract'),kind:'POLICY_ONLY',compile:compileTenantExitStorageSql,catalogQuery:TENANT_EXIT_STORAGE_CATALOG_QUERY,inspect:tenantExitStorageViolations,requiredTables:['ue_tenant_exit_requests','ue_tenant_exit_artifacts'],policyTables:TENANT_EXIT_STORAGE_SCOPE },
  { id:'institution-exit-storage',source:source('institution-exit-storage-contract'),kind:'POLICY_ONLY',compile:compileInstitutionExitStorageSql,catalogQuery:INSTITUTION_EXIT_STORAGE_CATALOG_QUERY,inspect:institutionExitStorageViolations,requiredTables:['ue_institution_exit_requests','ue_institution_exit_receipts'],policyTables:INSTITUTION_EXIT_STORAGE_SCOPE },
  { id:'member-access-projection',source:source('member-access-projection'),kind:'POLICY_ONLY',compile:compileMemberAccessProjectionSql,catalogQuery:MEMBER_ACCESS_PROJECTION_CATALOG_QUERY,inspect:memberAccessProjectionViolations },
  { id:'case-assignee',source:source('case-assignee-predicate'),kind:'FUNCTIONS',compile:compileCaseAssigneePredicateSql,catalogQuery:CASE_ASSIGNEE_CATALOG_QUERY,inspect:caseAssigneePredicateViolations },
  { id:'conversation-assignee',source:source('conversation-assignee-predicate'),kind:'FUNCTIONS',compile:compileConversationAssigneePredicateSql,catalogQuery:CONVERSATION_ASSIGNEE_CATALOG_QUERY,inspect:conversationAssigneePredicateViolations },
  { id:'queued-case-mail',source:source('queued-case-mail'),kind:'FUNCTIONS',compile:compileQueuedCaseMailSql,catalogQuery:QUEUED_CASE_MAIL_FUNCTION_CATALOG_QUERY,inspect:queuedCaseMailFunctionViolations },
  { id:'formal-person-identity',source:source('formal-person-identity'),kind:'FUNCTIONS',compile:compileFormalPersonIdentitySql,catalogQuery:[FORMAL_PERSON_IDENTITY_CATALOG_QUERY,FORMAL_PERSON_SOURCE_CATALOG_QUERY,FORMAL_PERSON_READ_CATALOG_QUERY,FORMAL_PERSON_MIRROR_CATALOG_QUERY].map((query,index)=>`SELECT ${index} AS source_facet,to_jsonb(source_row) AS source_row FROM (${query}) source_row`).join(' UNION ALL '),inspect:rows=>{if(rows.some(row=>![0,1,2,3].includes(row.source_facet as number)||!row.source_row||typeof row.source_row!=='object'||Array.isArray(row.source_row)))return ['Complete formal-person catalogue facet transport required'];const facet=(index:number)=>rows.filter(row=>row.source_facet===index).map(row=>row.source_row as Record<string,unknown>);return [...formalPersonIdentityViolations(facet(0)),...formalPersonSourceViolations(facet(1)),...formalPersonReadViolations(facet(2)),...formalPersonMirrorViolations(facet(3))]},requiredTables:['claims','grievances','organization_members','ue_authority_requests'],policyTables:['public.claims','public.grievances','public.organization_members','public.ue_authority_requests'] },
  {id:'case-decision-json',source:source('case-decision-json-source'),kind:'FUNCTIONS',compile:compileCaseDecisionJsonSql,catalogQuery:CASE_DECISION_JSON_CATALOG_QUERY,inspect:rows=>caseDecisionJsonViolations(rows,false),requiredTables:['grievance_representation_records','arbitrations','grievances']},
  { id:'case-domain',source:source('case-primary-domain-guards'),kind:'FUNCTIONS',compile:()=>compileCaseDomainSupportSql()+'\n'+compileExternalReadPrerequisiteGrantsSql('case-domain'),catalogQuery:CASE_DOMAIN_SUPPORT_CATALOG_QUERY,inspect:caseDomainSupportViolations },
  { id:'decision-proof-obligations',source:source('decision-proof-obligation-storage'),kind:'POLICY_ONLY',compile:compileDecisionProofObligationPolicies,catalogQuery:DECISION_PROOF_OBLIGATION_CATALOG_QUERY,inspect:rows=>decisionProofObligationStorageViolations(rows,false),requiredTables:[DECISION_PROOF_OBLIGATION_TABLE],policyTables:DECISION_PROOF_OBLIGATION_SCOPE },
  { id:'proof-recovery-authority',source:source('decision-proof-recovery-authority'),kind:'FUNCTIONS',compile:compileDecisionProofRecoveryAuthoritySql,catalogQuery:PROOF_RECOVERY_AUTHORITY_CATALOG_QUERY,inspect:decisionProofRecoveryAuthorityViolations,requiredTables:PROOF_RECOVERY_AUTHORITY_TABLES,policyTables:PROOF_RECOVERY_AUTHORITY_SCOPE },
  { id:'proof-recovery-storage',source:source('decision-proof-recovery-storage'),kind:'POLICY_ONLY',compile:compileProofRecoveryStorageSql,catalogQuery:PROOF_RECOVERY_STORAGE_CATALOG_QUERY,inspect:proofRecoveryStorageViolations,requiredTables:PROOF_RECOVERY_TABLES,policyTables:PROOF_RECOVERY_STORAGE_SCOPE },
  { id:'instrument-current-approval',source:source('instrument-approval-authority'),kind:'FUNCTIONS',compile:compileInstrumentApprovalAuthoritySql,catalogQuery:INSTRUMENT_APPROVAL_AUTHORITY_CATALOG_QUERY,inspect:instrumentApprovalAuthorityViolations,requiredTables:Object.keys(INSTRUMENT_APPROVAL_READER_COLUMNS),policyTables:INSTRUMENT_APPROVAL_AUTHORITY_SCOPE },
  {id:'adopted-critical-instrument',source:source('adopted-critical-instrument-authority'),kind:'FUNCTIONS',compile:compileAdoptedCriticalInstrumentSql,catalogQuery:ADOPTED_CRITICAL_INSTRUMENT_CATALOG_QUERY,inspect:adoptedCriticalInstrumentViolations,requiredTables:Object.keys(INSTRUMENT_APPROVAL_READER_COLUMNS),policyTables:INSTRUMENT_APPROVAL_AUTHORITY_SCOPE},
  { id:'trusteeship-current-approval',source:source('trusteeship-approval-authority'),kind:'FUNCTIONS',compile:compileTrusteeshipApprovalAuthoritySql,catalogQuery:TRUSTEESHIP_APPROVAL_AUTHORITY_CATALOG_QUERY,inspect:trusteeshipApprovalAuthorityViolations,requiredTables:Object.keys(TRUSTEESHIP_APPROVAL_READER_COLUMNS),policyTables:TRUSTEESHIP_APPROVAL_AUTHORITY_SCOPE },
  { id:'exit-portability-privacy',source:source('tenant-exit-portability-privacy'),kind:'FUNCTIONS',compile:compileExitPortabilityPrivacySql,catalogQuery:EXIT_PORTABILITY_PRIVACY_CATALOG_QUERY,inspect:exitPortabilityPrivacyViolations,requiredTables:['ue_governance_instrument_versions','ue_authority_approval_requests',...PROOF_RECOVERY_TABLES],policyTables:EXIT_PORTABILITY_PRIVATE_SCOPE },
  {id:'privacy-notice-delivery',source:source('privacy-notice-delivery'),kind:'FUNCTIONS',compile:compilePrivacyNoticeDeliveryAuthoritySql,catalogQuery:PRIVACY_NOTICE_DELIVERY_CATALOG_QUERY,inspect:privacyNoticeDeliveryViolations,requiredTables:['ue_privacy_notice_deliveries','ue_privacy_incident_notices','ue_operational_incidents'],policyTables:PRIVACY_NOTICE_DELIVERY_SCOPE},
  { id:'privacy-notice-parent',source:source('privacy-notice-parent-authority'),kind:'POLICY_ONLY',compile:compilePrivacyNoticeParentAuthoritySql,catalogQuery:PRIVACY_NOTICE_PARENT_CATALOG_QUERY,inspect:privacyNoticeParentAuthorityViolations,requiredTables:['ue_privacy_incident_notices','ue_operational_incidents'],policyTables:PRIVACY_NOTICE_PARENT_SCOPE },
  { id:'privacy-notice-audit',source:source('privacy-notice-audit-authority'),kind:'POLICY_ONLY',compile:compilePrivacyNoticeAuditAuthoritySql,catalogQuery:PRIVACY_NOTICE_AUDIT_CATALOG_QUERY,inspect:privacyNoticeAuditAuthorityViolations,requiredTables:['audit_logs','ue_privacy_incident_notices','ue_operational_incidents'],policyTables:PRIVACY_NOTICE_AUDIT_SCOPE },
  {id:'nar-signing-current',source:source('nar-signing-current-authority'),kind:'FUNCTIONS',compile:compileNarSigningCurrentAuthoritySql,catalogQuery:NAR_SIGNING_CURRENT_CATALOG_QUERY,inspect:narSigningCurrentAuthorityViolations,requiredTables:Object.keys(NAR_SIGNING_CURRENT_READER_COLUMNS),policyTables:Object.keys(NAR_SIGNING_CURRENT_READER_COLUMNS).map(table=>'public.'+table)},
  {id:'tenant-exit-current',source:source('tenant-exit-runtime-authority'),kind:'FUNCTIONS',compile:compileTenantExitAuthoritySql,catalogQuery:TENANT_EXIT_AUTHORITY_AUTHORITY_CATALOG_QUERY,inspect:tenantExitAuthorityViolations,requiredTables:Object.keys(TENANT_EXIT_AUTHORITY_READER_COLUMNS),policyTables:TENANT_EXIT_AUTHORITY_AUTHORITY_SCOPE},
  INSTITUTION_EXIT_COMPANION,
  {id:'branch-reporting',source:source('branch-reporting-authority'),kind:'FUNCTIONS',compile:compileBranchReportingAuthoritySql,catalogQuery:BRANCH_REPORTING_CATALOG_QUERY,inspect:branchReportingAuthorityViolations,requiredTables:BRANCH_REPORTING_SCOPE.map(table=>table.slice(7)),policyTables:BRANCH_REPORTING_SCOPE},
  {id:'sso-provider-current',source:source('sso-provider-current-authority'),kind:'FUNCTIONS',compile:compileSsoProviderCurrentAuthoritySql,catalogQuery:SSO_PROVIDER_CURRENT_CATALOG_QUERY,inspect:ssoProviderCurrentAuthorityViolations,requiredTables:['sso_providers'],policyTables:SSO_PROVIDER_CURRENT_SCOPE},
  {id:'sso-session-current',source:source('sso-session-authority'),kind:'FUNCTIONS',compile:compileSsoSessionAuthoritySql,catalogQuery:SSO_SESSION_AUTHORITY_CATALOG_QUERY,inspect:ssoSessionAuthorityViolations,requiredTables:['ue_sso_session_authorizations','sso_providers','sso_provider_versions','sso_oidc_attempts','platform_identity_bindings'],policyTables:SSO_SESSION_AUTHORITY_SCOPE},
  {id:'document-copy-custody',source:source('document-copy-custody'),kind:'FUNCTIONS',compile:compileDocumentCopyCustodyAuthoritySql,catalogQuery:DOCUMENT_COPY_CUSTODY_CATALOG_QUERY,inspect:documentCopyCustodyViolations,requiredTables:DOCUMENT_COPY_PUBLIC_SCOPE.map(table=>table.slice(7)),policyTables:DOCUMENT_COPY_PUBLIC_SCOPE},
  {id:'retention-primary-disposition',source:source('retention-primary-disposition'),kind:'FUNCTIONS',compile:compileRetentionPrimaryAuthoritySql,compileForTables:compileRetentionPrimaryForTables,inspectForTables:inspectRetentionPrimaryForTables,catalogQuery:RETENTION_PRIMARY_CATALOG_QUERY,inspect:retentionPrimaryAuthorityViolations,requiredTables:RETENTION_PRIMARY_SCOPE.map(table=>table.slice(7)),policyTables:RETENTION_PRIMARY_SCOPE},
  {id:'private-author-transition',source:source('private-author-transition'),kind:'FUNCTIONS',compile:compilePrivateAuthorTransitionSql,catalogQuery:PRIVATE_AUTHOR_CATALOG_QUERY,inspect:privateAuthorTransitionViolations,requiredTables:PRIVATE_AUTHOR_SCOPE.map(table=>table.slice(7)),policyTables:PRIVATE_AUTHOR_SCOPE},
  { id:'private-governance',source:source('private-governance-authority'),kind:'FUNCTIONS',compile:compilePrivateGovernanceAuthoritySql,catalogQuery:PRIVATE_GOVERNANCE_CATALOG_QUERY,inspect:privateGovernanceAuthorityViolations,requiredTables:PRIVATE_GOVERNANCE_SCOPE.map(name=>name.slice(7)),policyTables:PRIVATE_GOVERNANCE_SCOPE },
  { id:'privacy-assessment-current',source:source('privacy-assessment-current-authority'),kind:'POLICY_ONLY',compile:compilePrivacyAssessmentCurrentSql,catalogQuery:PRIVACY_ASSESSMENT_CURRENT_CATALOG_QUERY,inspect:privacyAssessmentCurrentViolations,requiredTables:[...PRIVATE_GOVERNANCE_SCOPE.map(name=>name.slice(7)),'ue_operational_incidents'],policyTables:PRIVACY_ASSESSMENT_CURRENT_SCOPE },
  { id:'case-person-review',source:source('case-person-review-authority'),kind:'FUNCTIONS',compile:compileCasePersonReviewAuthoritySql,catalogQuery:CASE_PERSON_REVIEW_CONTEXT_CATALOG_QUERY,inspect:casePersonReviewContextViolations,requiredTables:['ue_authority_requests'],policyTables:['public.ue_authority_requests'] },
  { id:'deadline-reminder',source:source('deadline-reminder-authority'),kind:'FUNCTIONS',compile:compileDeadlineReminderAuthoritySql,catalogQuery:DEADLINE_REMINDER_FUNCTION_CATALOG_QUERY,inspect:deadlineReminderFunctionViolations },
  { id:'notification-provider',source:source('notification-provider-identity'),kind:'FUNCTIONS',compile:compileNotificationProviderIdentitySql,catalogQuery:NOTIFICATION_PROVIDER_CATALOG_QUERY,inspect:notificationProviderIdentityViolations,requiredTables:['notification_delivery_log'] },
  { id:'survey-anonymity',source:source('survey-anonymity-authority'),kind:'FUNCTIONS',compile:compileSurveyAnonymitySql,catalogQuery:SURVEY_ANONYMITY_CATALOG_QUERY,inspect:surveyAnonymityViolations,requiredTables:['satisfaction_surveys','satisfaction_survey_responded'],policyTables:SURVEY_ANONYMITY_POLICY_TABLES },
  { id:'operational-support',source:source('support-grant-current-programme'),kind:'FUNCTIONS',compile:compileSupportGrantCurrentSql,catalogQuery:SUPPORT_GRANT_AUTHORITY_CATALOG_QUERY,inspect:(rows,context)=>supportGrantAuthorityViolations(rows,context?.policies?.filter(p=>SUPPORT_GRANT_POLICY_TABLES.includes(`${p.schema}.${p.table}` as typeof SUPPORT_GRANT_POLICY_TABLES[number])),context?.completeSource?.ownerTopology,context?.completeSource?.programmes),requiredTables:['ue_operational_incidents','ue_support_access_grants'],policyTables:SUPPORT_GRANT_POLICY_TABLES },
  { id:'packet-receipt',source:source('packet-lifecycle-authority'),kind:'FUNCTIONS',compile:()=>compilePacketReceiptAuthoritySql()+'\n'+compileHandoffPacketJsonSql()+'\n'+compileHandoffPacketReadSql(),
    catalogQuery:[PACKET_RECEIPT_CATALOG_QUERY,HANDOFF_PACKET_READ_CATALOG_QUERY,HANDOFF_PACKET_JSON_CATALOG_QUERY].map((query,index)=>`SELECT ${index} source_facet,to_jsonb(source_row) source_row FROM (${query}) source_row`).join(' UNION ALL '),
    inspect:async(rows,context)=>{if(rows.some(row=>(row.source_facet!==0&&row.source_facet!==1&&row.source_facet!==2)||!row.source_row||typeof row.source_row!=='object'||Array.isArray(row.source_row)))return ['Packet receipt source facet differs'];const facet=(index:number)=>rows.filter(row=>row.source_facet===index).map(row=>row.source_row as Record<string,unknown>);return [...packetReceiptAuthorityViolations(facet(0)),...await handoffPacketReadViolations(facet(1),await scopeCompleteCompanionSourceContext(context?.completeSource,HANDOFF_PACKET_READ_SCOPE)),...await handoffPacketJsonViolations(facet(2))]},
    requiredTables:['grievance_handoff_packets','grievance_representation_records'],policyTables:['public.grievance_handoff_packets','public.grievance_representation_records','public.audit_logs'] },
  { id:'health-safety-workflows',source:source('health-safety-workflow-programme'),kind:'FUNCTIONS',compile:compileHealthSafetyWorkflowCurrentInstallationSql,catalogQuery:healthSafetyWorkflowCatalogueQuery(),inspect:async(rows,context)=>healthSafetyWorkflowAuthorityViolations(rows,await scopeCompleteCompanionSourceContext(context?.completeSource,HS_WORKFLOW_POLICY_TABLES)),requiredTables:['ue_health_safety_incident_bindings','ue_hs_committee_case_contexts','ue_hs_intake_followups'],policyTables:HS_WORKFLOW_POLICY_TABLES },
  {id:'external-packet',source:source('external-packet-companion'),kind:'FUNCTIONS',compile:compileExternalPacketCurrentInstallationSql,catalogQuery:externalPacketCatalogueQuery(),inspect:async(rows,context)=>externalPacketCompanionViolations(rows,await scopeCompleteCompanionSourceContext(context?.completeSource,COMPLETE_EXTERNAL_PACKET_SCOPE)),requiredTables:['ue_external_packet_requests','ue_external_packet_events'],policyTables:COMPLETE_EXTERNAL_PACKET_SCOPE},
  {id:'catalog-installed-profile',source:CATALOG_INSTALLED_PROFILE_SOURCE_PATH,kind:'FUNCTIONS',compile:compileCatalogInstalledProfileSql,catalogQuery:CATALOG_INSTALLED_PROFILE_CATALOG_QUERY,inspect:catalogInstalledProfileViolations},
  {id:'canonical-audit-hash-head',source:source('canonical-audit-head-authority'),kind:'FUNCTIONS',compile:compileCanonicalAuditFamilySql,catalogQuery:CANONICAL_AUDIT_FAMILY_CATALOG_QUERY,inspect:canonicalAuditFamilyViolations,requiredTables:['audit_logs'],policyTables:['public.audit_logs']},
  {id:'scheduled-inbound-expiry',source:source('scheduled-inbound-expiry-provisioning'),kind:'FUNCTIONS',compile:compileScheduledInboundExpirySql,catalogQuery:SCHEDULED_INBOUND_EXPIRY_CATALOG_QUERY,inspect:scheduledInboundExpiryViolations,requiredTables:SCHEDULED_INBOUND_EXPIRY_POLICY_TABLES.map(table=>table.slice(7)),policyTables:SCHEDULED_INBOUND_EXPIRY_POLICY_TABLES},
]
export function registeredSecurityCompanions(tables?: readonly SecurityCompanionSourceTable[]): readonly SecurityCompanion[] {
  const exitColumns = tables && exitCatalogueColumns(tables)
  return SECURITY_COMPANIONS.filter(companion => !tables || companion.requiredTables?.every(name => tables.some(table => table.name===name)) !== false).map(original=>{
    const companion = tables ? { ...original,
      ...(original.inspectForTables ? { inspect: (rows: Record<string, unknown>[]) => original.inspectForTables!(rows,tables) } : {}),
      ...(original.compileForTables ? { compile: () => original.compileForTables!(tables) } : {}),
      ...(original.policyTablesForTables ? { policyTables: original.policyTablesForTables(tables) } : {}),
    } : original
    if(companion.id==='institution-exit-storage') return {...companion,inspect:(rows,context)=>institutionExitStorageViolations(rows,context,exitColumns)}
    if(!tables || !PROOF_RECOVERY_TABLES.every(name=>tables.some(table=>table.name===name))) return companion
    if(companion.id==='decision-proof-obligations') return {...companion,inspect:(rows:Record<string,unknown>[])=>decisionProofObligationStorageViolations(rows,true,exitColumns)}
    if(companion.id==='proof-recovery-storage') return {...companion,inspect:(rows,context)=>proofRecoveryStorageViolations(rows,context,exitColumns)}
    if(companion.id==='case-decision-json') return {...companion,inspect:(rows:Record<string,unknown>[])=>caseDecisionJsonViolations(rows,true)}
    return companion
  })
}
