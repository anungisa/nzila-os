import { compileBranchReportingAuthoritySql, compileBranchReportingStorageSql, compileBranchReportingGuardSql } from '../db/auth/branch-reporting-authority'
import { compileDocumentCopyCustodySql } from '../db/auth/document-copy-custody'
import { compileRetentionPrimarySql } from '../db/auth/retention-primary-disposition'
import { compileExitClosurePolicyGuardSql } from '../db/auth/tenant-exit-closure-policy-guard'
import { compileAdoptedCriticalInstrumentSql } from '../db/auth/adopted-critical-instrument-authority'
import { compilePrivacyNoticeDeliverySql, PRIVACY_VERIFIED_NOTICE_CLOSURE_GUARD } from '../db/auth/privacy-notice-delivery'
import { RETENTION_CURRENT_POLICY_GUARD } from '../db/auth/retention-current-policy-guard'
import { compileGuardFunction, type PhysicalGuardContract } from '../db/auth/physical-guard-catalog'
import { compileNarSigningCurrentAuthoritySql } from '../db/auth/nar-signing-current-authority'
import { compilePrivateAuthorTransitionInstallationSql } from '../db/auth/private-author-transition'
import { compileInstitutionExitSourceForTables } from '../db/auth/institution-exit-source-contract'
import { assertCurrentSourceCommitments, type V2Plan } from './bootstrap-v2/source'
import { compileInstrumentApprovalInstallationSql } from '../db/auth/instrument-approval-authority'
/** Prospective source artefacts only. Does not connect to a database or register a migration. */
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { compileExitPortabilityPrivacySql } from '../db/auth/tenant-exit-portability-privacy'
import { compileTrusteeshipApprovalAuthoritySql } from '../db/auth/trusteeship-approval-authority'
import { compilePrivacyNoticeParentAuthoritySql } from '../db/auth/privacy-notice-parent-authority'
import { compilePrivateGovernanceAuthoritySql } from '../db/auth/private-governance-authority'
import { compilePrivacyAssessmentCurrentSql } from '../db/auth/privacy-assessment-current-authority'
import { compilePrivacyNoticeAuditAuthoritySql } from '../db/auth/privacy-notice-audit-authority'
import { compileSsoProviderCurrentAuthoritySql, compileSsoProviderCurrentAuthorityRollbackSql } from '../db/auth/sso-provider-current-authority'
import { compileSsoSessionAuthorizationStorageSql, compileSsoSessionAuthoritySql, compileSsoSessionAuthorityRollbackSql } from '../db/auth/sso-session-authority'

const args = process.argv.slice(2)
if (args.some(arg => arg !== '--check' && !arg.startsWith('--source-plan=')) || args.filter(arg=>arg==='--check').length>1 || args.filter(arg=>arg.startsWith('--source-plan=')).length>1) throw Error('Only --check and one --source-plan=<current-source-plan> are supported')
const sourcePlanPath=args.find(arg=>arg.startsWith('--source-plan='))?.slice('--source-plan='.length)
const physical = (contracts: readonly PhysicalGuardContract[]) => contracts.flatMap(contract=>[...contract.functions.flatMap(compileGuardFunction),...contract.functions.map(fn=>`ALTER FUNCTION public.${fn.name}(${fn.args}) OWNER TO ue_v2_owner;`),...contract.triggers.map(trigger=>trigger.definition)]).join('\n')
const check = args.includes('--check')
const increments: {name:string;source:string;sources?:readonly string[];compile:()=>string;rollback?:()=>string}[] = [
  { name: '0134_exit_portability_privacy', source: 'tenant-exit-portability-privacy', compile: compileExitPortabilityPrivacySql },
  { name: '0135_trusteeship_current_approval', source: 'trusteeship-approval-authority', compile: compileTrusteeshipApprovalAuthoritySql },
  { name: '0136_privacy_notice_parent_authority', source: 'privacy-notice-parent-authority', compile: compilePrivacyNoticeParentAuthoritySql },
  { name: '0137_private_governance_authority', source: 'private-governance-authority', compile: compilePrivateGovernanceAuthoritySql },
  { name: '0138_privacy_assessment_current_authority', source: 'privacy-assessment-current-authority', compile: compilePrivacyAssessmentCurrentSql },
  { name: '0139_privacy_notice_audit_authority', source: 'privacy-notice-audit-authority', compile: compilePrivacyNoticeAuditAuthoritySql },
  { name: '0140_instrument_current_approval', source: 'instrument-approval-authority', compile: compileInstrumentApprovalInstallationSql },
  { name: '0141_privacy_notice_delivery_retention', source: 'privacy-notice-delivery', compile: ()=>compilePrivacyNoticeDeliverySql()+'\n'+physical([RETENTION_CURRENT_POLICY_GUARD,PRIVACY_VERIFIED_NOTICE_CLOSURE_GUARD]) },
  { name: '0143_nar_signing_current_identity', source: 'nar-signing-current-authority', compile: compileNarSigningCurrentAuthoritySql },
  { name: '0144_critical_instrument_consumption', source: 'adopted-critical-instrument-authority', compile: ()=>compileAdoptedCriticalInstrumentSql()+'\n'+compileExitClosurePolicyGuardSql() },
  { name: '0145_private_author_transition', source: 'private-author-transition', compile: compilePrivateAuthorTransitionInstallationSql },
  { name: '0146_primary_retention_disposition', source: 'retention-primary-disposition', compile: compileRetentionPrimarySql },
  { name: '0147_document_copy_custody', source: 'document-copy-custody', compile: compileDocumentCopyCustodySql },
  { name: '0148_branch_reporting_snapshots', source: 'branch-reporting-authority', compile: ()=>compileBranchReportingStorageSql()+'\n'+compileBranchReportingAuthoritySql()+'\n'+compileBranchReportingGuardSql() },
  { name: '0149_sso_provider_current_authority', source: 'sso-provider-current-authority', sources: ['sso-provider-current-authority','sso-session-authority'], compile: ()=>[compileSsoSessionAuthorizationStorageSql(),compileSsoProviderCurrentAuthoritySql(),compileSsoSessionAuthoritySql()].join('\n'), rollback: ()=>[compileSsoSessionAuthorityRollbackSql(),compileSsoProviderCurrentAuthorityRollbackSql()].join('\n') },
]
if(sourcePlanPath){
 const plan=JSON.parse(readFileSync(sourcePlanPath,'utf8')) as V2Plan
 if(plan.contractVersion!=='2.0'||plan.lineage!=='PROSPECTIVE_UE_BOOTSTRAP_V2')throw Error('Current canonical source plan required')
 assertCurrentSourceCommitments(plan)
 increments.push({name:'0142_institution_exit_lifecycle',source:'institution-exit-source-contract',compile:()=>compileInstitutionExitSourceForTables(plan.tables)})
}
for (const increment of increments) {
  const sql = increment.compile().trim()
  const source = (increment.sources ?? [increment.source]).map(name=>`db/auth/${name}.ts`).join(', ')
  const header = `-- Prospective UNREGISTERED source; not an independently deployable migration.
-- Generated by scripts/generate-followon-authority-source.ts from ${source}.
-- Compiler output SHA256: ${createHash('sha256').update(sql).digest('hex')}
-- Requires the reconciled canonical predecessor, its closed reader and exact authority policies.
-- No journal registration, host admission, retained evidence rewrite or scheduler activation is implied.
`
  const forward = header + sql + '\n'
  const rollback = increment.rollback ? header + increment.rollback().trim() + '\n' : `-- Prospective UNREGISTERED rollback refusal contract for ${increment.name}.
-- Removing a privacy/approval boundary or guessing shared-reader predecessor ACLs is unsafe.
-- Retained source, authorization and audit history must survive any reviewed compensation.
-- This file performs no DDL or evidence deletion.
DO $followon_rollback$ BEGIN
  RAISE EXCEPTION 'UE_${increment.name.toUpperCase()}_ROLLBACK_REQUIRES_FROZEN_PREDECESSOR_COMPENSATION';
END $followon_rollback$;
`
  for (const [suffix, content] of [['.sql', forward], ['.rollback.sql', rollback]]) {
    const target = fileURLToPath(new URL(`../db/migrations-platform/${increment.name}${suffix}`, import.meta.url))
    if (check) {
      if (readFileSync(target, 'utf8') !== content) throw Error(`Prospective authority source differs: ${target}`)
    } else writeFileSync(target, content)
  }
}
console.log(`${check ? 'Verified' : 'Generated'} ${increments.length * 2} unregistered source artefacts; no database or migration journal accessed${sourcePlanPath?'':'; 0142 requires an exact current --source-plan and is not generated from stale or target geometry'}`)
