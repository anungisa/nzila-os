import {SUPPORT_GRANT_WRITE_BODY,SUPPORT_GRANT_AUDIT_BODY,SUPPORT_GRANT_AUDIT_IMMUTABLE_BODY} from '@/db/auth/support-grant-authority'
import {EXIT_BUSINESS_ACCESS_SURFACES} from '../access-surfaces'
import {INSTITUTION_EXIT_AUTH_POLICY_CATALOG_QUERY,institutionExitAuthPolicyViolations,INSTITUTION_EXIT_AUTH_TRIGGER_CATALOG_QUERY,institutionExitAuthTriggerViolations,INSTITUTION_EXIT_AUTH_ACL_CATALOG_QUERY,institutionExitAuthAclViolations,INSTITUTION_EXIT_SOURCE_FUNCTION_CATALOG_QUERY,institutionExitSourceFunctionViolations,INSTITUTION_EXIT_CLOSED_ROLES_CATALOG_QUERY,institutionExitClosedRoleViolations} from '@/db/auth/institution-exit-source-contract'
import {placeLegalHold,releaseLegalHold} from '@/lib/retention/legal-holds'
import {readInstitutionWorkbench,proposeInstitutionWorkbench} from '../institution-workbench'
import {openInstitutionKeyCapsule,readInstitutionRecipientExport,institutionKeyConfirmationMac,institutionKeyConfirmationMessage,usableInstitutionObjectSetDigest,institutionTransportSecret} from '../institution-key-capsule'
import {generateKeyPairSync,sign,createHash} from 'node:crypto'
import {getTableConfig} from 'drizzle-orm/pg-core'
import {ddl} from '@/lib/documents/test-support/pglite-document-database'
import {compileInstitutionEnrollmentGuardSql} from '@/db/auth/institution-exit-enrollment-guard'
import {compileExitClosureCapabilitySql} from '@/db/auth/institution-exit-closure-capability'
import {compileExitClosureExecutionSql} from '@/db/auth/institution-exit-closure-execution'
import {compileExitClosureFinalizationSql} from '@/db/auth/institution-exit-closure-finalization'
import {compileExitDocumentMaterialSql} from '@/db/auth/institution-exit-document-material'
import {compileExitAuthMetadataSql} from '@/db/auth/institution-exit-auth-metadata'
import {compileExitClosurePolicyGuardSql} from '@/db/auth/tenant-exit-closure-policy-guard'
import {ueIntegrationSources,ueIntegrationSourceCredentials} from '@/db/schema/domains/infrastructure/inbound-integration'
import {integrationApiKeys,integrationCredentialBindings} from '@/db/schema/domains/infrastructure/integrations'
import {ueSupportAccessGrants} from '@/db/schema/domains/infrastructure/support-access'
import {scimConfigurations,ssoSessions} from '@/db/schema/sso-scim-schema'
import {webhookSubscriptions,apiAccessTokens} from '@/db/schema/integration-schema'
import {documentAccessGrants} from '@/db/schema/documents-schema'
import {externalDocumentAccessGrants,externalMatterAccessGrants} from '@/db/schema/representation-authority-schema'
import {ueLegalHolds,uePrivacyIncidentNotices} from '@/db/schema/domains/infrastructure/retention'
import {privacyNoticeDeliveries} from '@/db/schema/privacy-notice-delivery-schema'
import {decisionProofObligations} from '@/db/schema/decision-proof-obligations-schema'
import {ROLE,seedMembership} from '@/db/__tests__/authority-kernel-harness'
import type {CaseDomainDb} from '@/db/__tests__/case-primary-domain-testkit'
import {prepareInstitutionTransfer,uploadInstitutionTransfer,verifyAndSettleInstitutionTransfer,type InstitutionTransferPorts} from '../institution-transfer'
import {readCurrentTransferEnrollment} from '../transfer-enrollment'
import {providerTransferWitnessKeyDigest,providerTransferObjectSetDigest,providerTransferWitnessMessage,transferIdentityChallengeMessage} from '../provider-transfer-verification'
import {readInstitutionResidualContinuity,acceptInstitutionResidualCustody} from '../institution-residuals'
import {terminateInstitutionAccess} from '../institution-termination'
import {EXIT_ACCESS_SURFACES} from '../closure-plan-contract'
import {RETENTION_POLICY_KEY} from '@/lib/retention/policy'
import {retentionObligationKey} from '@/lib/retention/retention-obligation-contract'
import {readOrganizationDecisionProofExitInventory} from '@/lib/audit/decision-proof-registry'
const fixtureState=vi.hoisted(()=>({db:undefined as unknown}))
vi.mock('@nzila/platform-auth/auth-execution',()=>({authDb:new Proxy({},{get(){throw Error('Separate auth connection forbidden in the prebound fixture')}}),withAuthContext:()=>{throw Error('Separate auth context forbidden in the prebound fixture')}}))
vi.mock('@/lib/audit/decision-proof-registry-runtime',()=>({inspectDecisionProofExitInventory:async(organizationId:string)=>{
 const db=fixtureState.db as {query:(query:string,params?:unknown[])=>Promise<{rows:unknown[]}>}
 await (db as unknown as {exec:(query:string)=>Promise<unknown>}).exec('SET LOCAL ROLE union_eyes_system')
 try{return {state:'observed',...await readOrganizationDecisionProofExitInventory(db as never,organizationId)}}finally{await (db as unknown as {exec:(query:string)=>Promise<unknown>}).exec('SET LOCAL ROLE union_eyes_runtime')}
}}))
import { exitSourceRelationsForTables } from '@/db/auth/institution-exit-source-relations'
import { RETENTION_SOURCE_CLASSES } from '@/lib/retention/retention-obligation-contract'
import { CASE_DOMAIN_ROW_CURRENT_BODY } from '@/db/auth/case-primary-domain-guards'
import { compileExitCatalogueReaderSql,compileExitCatalogueCensusSql } from '@/db/auth/institution-exit-catalogue-reader'
import { compileExitSourceFreezeSql } from '@/db/auth/institution-exit-source-freeze'
import { compileExitLifecycleSql } from '@/db/auth/institution-exit-lifecycle'
import { readInstitutionCatalogue } from '../institution-catalogue'
import { captureInstitutionBatch } from '../institution-capture'
import type { InstitutionClassification } from '../institution-catalogue-contract'
import { compileTenantExitAuthoritySql } from '@/db/auth/tenant-exit-runtime-authority'
import { installOfficeStandingFixture, installPrivateGovernanceFixture } from '@/db/__tests__/private-governance-testkit'
/** Actual kernel/store/session-fixture/source integration on disposable PGlite.
 * Synthetic identity/business fixtures remain distinct from nativePG16, served
 * browser, real recipient/provider and production qualification.
 */
import { readFileSync,writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { freshDb, kit, minutesAgo,appDrizzle } from '@/db/__tests__/authority-kernel-testkit'
import { ORG, U } from '@/db/__tests__/authority-kernel-harness'
import { compileExitPortabilityPrivacySql,
  EXIT_PORTABILITY_PRIVACY_CATALOG_QUERY, exitPortabilityPrivacyViolations } from '@/db/auth/tenant-exit-portability-privacy'
import { assignCase } from '@/lib/authority/store/lifecycle'
import { asRlsTx } from '@/lib/authority/store/audit'
import { appendCanonicalAuditLog } from '@/lib/audit/canonical-audit-chain'
import { appendInstrumentVersion, approveInstrumentVersion,readInstrumentHistory } from '@/lib/authority/store/governance-instruments'
import { recordApprovalDecision } from '@/lib/authority/store/mutations'
import type { SqlExecutor } from '@/lib/authority/store/executor'
import { DATA_CLASSES, DATA_CLASS_IDS } from '@/lib/retention/data-classes'
import { INFORMATION_INVENTORY_KEY } from '@/lib/retention/information-inventory-contract'
import { proposeTenantExit, authorizeTenantExit } from '../programme'
import { EXIT_PORTABILITY_PREFIX } from '../portability-contract'

vi.mock('@/lib/auth/canonical-bootstrap', () => ({ currentStateContextEnabled: () => true }))
let db: PGlite, k: ReturnType<typeof kit>, programmeId: string
const caseId = randomUUID(), moreCases = [randomUUID(),randomUUID()], actor = { organizationId: ORG, userId: U.president }, description = 'Synthetic institution-owned fixed case record'
const audit = (exec: SqlExecutor) => (entry: Parameters<typeof appendCanonicalAuditLog>[1]) => appendCanonicalAuditLog(asRlsTx(exec), entry).then(() => undefined)
async function adopt(key: string, content: unknown) {
  const version = await k.as(U.vp)(exec => appendInstrumentVersion(exec, k.deps, { organizationId: ORG,
    authorUserId: U.vp, kind: 'policy', key, content, approval: 'kernel', namedApproverIds: (['ue.exit-institution-classification.v1','ue.exit-closure-plan.v1'].includes((content as {schema?:string}).schema??'')||!!(content as {recipient?:{encryption?:unknown}}).recipient?.encryption)?[U.treasurer,U.officer]:[U.treasurer],
    sourceInstrument: 'Synthetic institution-approved portability fixture' }, audit(exec)))
  await k.as(U.treasurer)(exec => recordApprovalDecision(exec, k.deps, { organizationId: ORG,
    approvalRequestId: version.approvalRequestId!, approverUserId: U.treasurer, decision: 'approved' }))
  if((['ue.exit-institution-classification.v1','ue.exit-closure-plan.v1'].includes((content as {schema?:string}).schema??'')||!!(content as {recipient?:{encryption?:unknown}}).recipient?.encryption))await k.as(U.officer)(exec=>recordApprovalDecision(exec,k.deps,{organizationId:ORG,approvalRequestId:version.approvalRequestId!,approverUserId:U.officer,decision:'approved'}))
  await k.as(U.vp)(exec => approveInstrumentVersion(exec, k.deps, { organizationId: ORG, actorUserId: U.vp,
    kind: 'policy', key, versionId: version.versionId, approval: 'kernel' }, audit(exec)))
  return version
}
const assign = async () => {
  await k.as(U.officer)(exec => assignCase(exec, k.deps, { organizationId: ORG, issuerUserId: U.officer,
    caseId, assigneeUserId: U.president, permissions: ['read', 'read_internal'], effectiveAt: minutesAgo() }))
}

beforeAll(async () => {
  db = await freshDb({ canonicalAudit: true }); k = kit(db);fixtureState.db=db
  await k.asAdmin(async () => {
    await db.exec(`CREATE TABLE organizations(id uuid PRIMARY KEY); INSERT INTO organizations VALUES('${ORG}');`)
    await db.exec(readFileSync(new URL('../../../db/migrations-platform/0093_governance_instrument_versions.sql', import.meta.url), 'utf8'))
    await db.exec(readFileSync(new URL('../../../db/migrations-platform/0129_governed_tenant_exit.sql', import.meta.url), 'utf8'))
    for (const table of ['ue_governance_instrument_versions', 'ue_tenant_exit_programmes', 'ue_tenant_exit_export_parts']) {
      await db.exec(`SELECT ue_create_direct_org_rls_policy('${table}'); GRANT SELECT,INSERT,UPDATE ON ${table} TO union_eyes_runtime`)
    }
    // Existing CR25 closed-reader column prerequisites, mirrored only in this
    // disposable fixture. The portability compiler grants no table/column access.
    await db.exec(`ALTER TABLE ue_governance_instrument_versions OWNER TO ue_v2_owner;
      GRANT SELECT(id,organization_id,instrument_kind,instrument_key,version,content,content_sha256,authored_by,approved_by,approved_at,approval_request_id)
        ON ue_governance_instrument_versions TO nzila_auth_org_authority_reader;
      GRANT SELECT(id,organization_id,subject_type,subject_id,status,named_approver_ids,proposed_by,subject_author_id)
        ON ue_authority_approval_requests TO nzila_auth_org_authority_reader;`)
    await db.exec(compileExitPortabilityPrivacySql())
    await installPrivateGovernanceFixture(db)
    await installOfficeStandingFixture(db)
    await db.exec('ALTER TABLE ue_tenant_exit_programmes OWNER TO ue_v2_owner');await db.exec(compileTenantExitAuthoritySql())
    await db.exec('CREATE TABLE fixture_institution_records(id uuid PRIMARY KEY,organization_id uuid NOT NULL,title text NOT NULL,metadata jsonb NOT NULL,secret_token text); ALTER TABLE fixture_institution_records OWNER TO ue_v2_owner; ALTER TABLE fixture_institution_records ENABLE ROW LEVEL SECURITY; ALTER TABLE fixture_institution_records FORCE ROW LEVEL SECURITY; GRANT SELECT,INSERT,UPDATE,DELETE ON fixture_institution_records TO union_eyes_runtime; CREATE POLICY fixture_record_org ON fixture_institution_records TO union_eyes_runtime USING(organization_id=current_setting(\'app.current_org_id\')::uuid) WITH CHECK(organization_id=current_setting(\'app.current_org_id\')::uuid)');
    await db.exec('ALTER TABLE organization_members ADD COLUMN updated_at timestamptz DEFAULT now()')
    // Complete declared metadata columns for this synthetic auth/session
    // fixture. The source helper grants no permission/credential JSON access.
    await db.exec(`ALTER TABLE user_management.organization_users ADD COLUMN IF NOT EXISTS permissions jsonb DEFAULT '[]',ADD COLUMN IF NOT EXISTS is_primary boolean DEFAULT false,ADD COLUMN IF NOT EXISTS invited_by varchar(255),ADD COLUMN IF NOT EXISTS invited_at timestamptz,ADD COLUMN IF NOT EXISTS joined_at timestamptz,ADD COLUMN IF NOT EXISTS last_access_at timestamptz,ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now(),ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now()`)
    await db.exec('ALTER TABLE user_management.org_auth_policies OWNER TO ue_v2_owner;ALTER TABLE user_management.org_auth_policies ENABLE ROW LEVEL SECURITY;ALTER TABLE user_management.org_auth_policies FORCE ROW LEVEL SECURITY')
    for(const table of [ueIntegrationSources,ueIntegrationSourceCredentials,integrationApiKeys,integrationCredentialBindings,ueSupportAccessGrants,scimConfigurations,ssoSessions,webhookSubscriptions,apiAccessTokens,documentAccessGrants,externalDocumentAccessGrants,externalMatterAccessGrants,ueLegalHolds,uePrivacyIncidentNotices,privacyNoticeDeliveries,decisionProofObligations]){
      const config=getTableConfig(table)
      await db.exec(ddl(table));await db.exec(`ALTER TABLE public.${config.name} OWNER TO ue_v2_owner;ALTER TABLE public.${config.name} ENABLE ROW LEVEL SECURITY;ALTER TABLE public.${config.name} FORCE ROW LEVEL SECURITY;GRANT SELECT,INSERT,UPDATE ON public.${config.name} TO union_eyes_runtime;CREATE POLICY fixture_org ON public.${config.name} TO union_eyes_runtime USING(organization_id=current_setting('app.current_org_id')::uuid) WITH CHECK(organization_id=current_setting('app.current_org_id')::uuid)`)
    }
    await db.exec("GRANT SELECT(decision_id,organization_id,claim_id,operation,status) ON ue_decision_proof_obligations TO union_eyes_system;CREATE POLICY fixture_proof_worker ON ue_decision_proof_obligations FOR SELECT TO union_eyes_system USING(true);GRANT SELECT(claim_id,organization_id,metadata) ON claims TO union_eyes_system;")
    for(const [user,role] of Object.entries(ROLE))await db.query('INSERT INTO organization_members(organization_id,user_id,name,role,status) VALUES($1,$2,$2,$3,$4)',[ORG,user,role,'active'])
    await seedMembership(db,U.counsel,ORG,'member') // canonical-only organization binding, without a business directory row
    await db.exec(`CREATE FUNCTION public.ue_case_domain_row_current(row_xmin xid) RETURNS boolean LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $current$${CASE_DOMAIN_ROW_CURRENT_BODY}$current$;ALTER FUNCTION public.ue_case_domain_row_current(xid) OWNER TO ue_v2_owner;REVOKE ALL ON FUNCTION public.ue_case_domain_row_current(xid) FROM PUBLIC;GRANT EXECUTE ON FUNCTION public.ue_case_domain_row_current(xid) TO union_eyes_runtime,nzila_auth_org_authority_reader;`)
    await db.exec(compileExitLifecycleSql())
    const relations=exitSourceRelationsForTables([{name:'fixture_institution_records',columns:[{name:'id',type:'uuid',notNull:true},{name:'organization_id',type:'uuid',notNull:true},{name:'title',type:'text',notNull:true},{name:'metadata',type:'jsonb',notNull:true},{name:'secret_token',type:'text',notNull:false}]}])
    expect((await db.query<{rolname:string;rolinherit:boolean;memberships:string[];members:string[]}>("SELECT r.rolname,r.rolinherit,ARRAY(SELECT p.rolname::text FROM pg_auth_members e JOIN pg_roles p ON p.oid=e.roleid WHERE e.member=r.oid ORDER BY 1) memberships,ARRAY(SELECT p.rolname::text FROM pg_auth_members e JOIN pg_roles p ON p.oid=e.member WHERE e.roleid=r.oid ORDER BY 1) members FROM pg_roles r WHERE rolname='nzila_auth_exit_catalogue_reader'")).rows).toEqual([{rolname:'nzila_auth_exit_catalogue_reader',rolinherit:false,memberships:[],members:['ue_v2_owner']}])
    await db.exec(compileExitCatalogueReaderSql(relations));await db.exec(compileExitAuthMetadataSql());await db.exec(compileExitCatalogueCensusSql());await db.exec(compileExitDocumentMaterialSql(relations));await db.exec(compileExitSourceFreezeSql(relations))
    for(let index=0;index<3;index++)await db.query('INSERT INTO fixture_institution_records VALUES($1,$2,$3,$4,$5)',[randomUUID(),ORG,'Synthetic row '+index,JSON.stringify({public:{title:'Allowed'},restricted:{details:'never exported'}}),'never-export-secret'])
    await db.query('INSERT INTO fixture_institution_records VALUES($1,$2,$3,$4,$5)',[randomUUID(),'22222222-2222-4222-8222-222222222222','Other organization',JSON.stringify({public:{title:'Other'}}),'other-secret'])
    await db.exec(compileExitClosureCapabilitySql());await db.exec(compileExitClosureExecutionSql());await db.exec(compileExitClosureFinalizationSql());await db.exec(compileExitClosurePolicyGuardSql());await db.exec(compileInstitutionEnrollmentGuardSql())
    expect(exitPortabilityPrivacyViolations((await db.query<Record<string, unknown>>(EXIT_PORTABILITY_PRIVACY_CATALOG_QUERY)).rows)).toEqual([])
    for(const org of [ORG,otherOrg]){
     const source=randomUUID()
     await db.query("INSERT INTO ue_integration_sources(id,organization_id,source_key,authorized_by,status) VALUES($1,$2,'exit-fixture',$3,'active')",[source,org,U.president])
     await db.query("INSERT INTO ue_integration_source_credentials(organization_id,source_id,key_id,secret_ref,created_by,status) VALUES($1,$2,$3,'env://UE_INTEGRATION_FIXTURE',$4,'active')",[org,source,'fixture-key-'+org,U.president])
     await db.query("INSERT INTO integration_api_keys(organization_id,name,key_hash,key_prefix,scopes,created_by) VALUES($1,'Fixture API',$2,'fixture','{}',$3)",[org,'a'.repeat(64),U.president])
     await db.query("INSERT INTO integration_credential_bindings(organization_id,provider,version,secret_ref,created_by,status) VALUES($1,'custom',1,'env://UE_INTEGRATION_FIXTURE',$2,'active')",[org,U.president])
     await db.query("INSERT INTO scim_configurations(organization_id,base_url,user_attribute_mapping,created_by,enabled) VALUES($1,'https://fixture.invalid','{}',$2,true)",[org,U.president])
     await db.query("INSERT INTO ue_support_access_grants(organization_id,grantee_user_id,requested_by,reason,duration_minutes,status,decided_by,decided_at,expires_at) VALUES($1,$2,$3,'Synthetic retained approved grant',60,'approved',$4,now(),now()+interval '1 hour')",[org,U.officer,U.vp,U.treasurer])
     await db.query("INSERT INTO webhook_subscriptions(organization_id,name,url,events,created_by) VALUES($1,'Fixture webhook','https://fixture.invalid','{}',$2)",[org,U.president])
     await db.query("INSERT INTO api_access_tokens(organization_id,name,token_hash,token_prefix,scopes,created_by) VALUES($1,'Fixture token',$2,'fixture','{}',$3)",[org,org,U.president])
     await db.query("INSERT INTO document_access_grants(organization_id,document_id,user_id,granted_by,status) VALUES($1,$2,$3,$4,'active')",[org,randomUUID(),U.member,U.president])
     const matter=randomUUID(),grant=randomUUID(),authority=randomUUID()
     await db.query("INSERT INTO external_matter_access_grants(id,organization_id,authority_id,matter_type,matter_id,user_id,representative_organization_id,granted_by,status) VALUES($1,$2,$3,'claim',$4,$5,$6,$7,'active')",[grant,org,authority,matter,U.member,otherOrg,U.president])
     await db.query("INSERT INTO external_document_access_grants(organization_id,authority_id,matter_grant_id,matter_type,matter_id,document_id,user_id,representative_organization_id,granted_by,status) VALUES($1,$2,$3,'claim',$4,$5,$6,$7,$8,'active')",[org,authority,grant,matter,randomUUID(),U.member,otherOrg,U.president])
     await db.query("INSERT INTO sso_sessions(organization_id,provider_id,user_id,session_id,expires_at,status) VALUES($1,$2,$3,$4,now()+interval '1 day','active')",[org,randomUUID(),randomUUID(),randomUUID()])
    }
    // Actual current support write/audit sources; historical approved rows above
    // are seeded before attaching guards, as in a retained predecessor estate.
    await db.exec(`CREATE FUNCTION public.ue_support_grant_write_lock() RETURNS trigger LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $body$${SUPPORT_GRANT_WRITE_BODY}$body$;ALTER FUNCTION public.ue_support_grant_write_lock() OWNER TO ue_v2_owner;REVOKE ALL ON FUNCTION public.ue_support_grant_write_lock() FROM PUBLIC,union_eyes_runtime,union_eyes_system;
    CREATE TRIGGER ue_support_grant_write_lock BEFORE INSERT OR UPDATE ON public.ue_support_access_grants FOR EACH ROW EXECUTE FUNCTION public.ue_support_grant_write_lock();
    CREATE FUNCTION public.ue_support_grant_audit_guard() RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $body$${SUPPORT_GRANT_AUDIT_BODY}$body$;ALTER FUNCTION public.ue_support_grant_audit_guard() OWNER TO nzila_auth_org_authority_reader;REVOKE ALL ON FUNCTION public.ue_support_grant_audit_guard() FROM PUBLIC,union_eyes_runtime,union_eyes_system;
    GRANT SELECT(organization_id,user_id,resource_type,resource_id,action,created_at,content_hash,details,xmin) ON public.audit_logs TO nzila_auth_org_authority_reader;CREATE POLICY fixture_support_audit ON public.audit_logs FOR SELECT TO nzila_auth_org_authority_reader USING(organization_id::text=current_setting('ue.support_target_org',true));
    CREATE CONSTRAINT TRIGGER ue_support_grant_atomic_audit AFTER INSERT OR UPDATE ON public.ue_support_access_grants DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.ue_support_grant_audit_guard();
    CREATE FUNCTION public.ue_support_grant_audit_immutable() RETURNS trigger LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $body$${SUPPORT_GRANT_AUDIT_IMMUTABLE_BODY}$body$;ALTER FUNCTION public.ue_support_grant_audit_immutable() OWNER TO ue_v2_owner;REVOKE ALL ON FUNCTION public.ue_support_grant_audit_immutable() FROM PUBLIC,union_eyes_runtime,union_eyes_system;`)
    expect(institutionExitAuthPolicyViolations((await db.query<Record<string,unknown>>(INSTITUTION_EXIT_AUTH_POLICY_CATALOG_QUERY)).rows)).toEqual([])
    expect(institutionExitAuthTriggerViolations((await db.query<Record<string,unknown>>(INSTITUTION_EXIT_AUTH_TRIGGER_CATALOG_QUERY)).rows)).toEqual([])
    expect(institutionExitAuthAclViolations((await db.query<Record<string,unknown>>(INSTITUTION_EXIT_AUTH_ACL_CATALOG_QUERY)).rows)).toEqual([])
    expect(institutionExitSourceFunctionViolations((await db.query<Record<string,unknown>>(INSTITUTION_EXIT_SOURCE_FUNCTION_CATALOG_QUERY)).rows,relations)).toEqual([])
    expect(institutionExitClosedRoleViolations((await db.query<Record<string,unknown>>(INSTITUTION_EXIT_CLOSED_ROLES_CATALOG_QUERY)).rows)).toEqual([])
    if(process.env.UE_EXIT_CAPTURE_AUTH_METADATA)writeFileSync(process.env.UE_EXIT_CAPTURE_AUTH_METADATA,JSON.stringify((await db.query(INSTITUTION_EXIT_AUTH_POLICY_CATALOG_QUERY)).rows,null,2)+'\n')

    for(const id of [caseId,...moreCases]) await db.query(`INSERT INTO claims(claim_id,organization_id,member_id,description,metadata)
      VALUES($1,$2,$3,$4,'{"private":"never-portable-metadata"}')`, [id, ORG, U.member, description])
  })
  await k.adoptDefaultRules(ORG, (domain, operation) => (domain === 'supervisory' && operation === 'issue') ||
    (domain === 'case_assignment' && ['issue', 'revoke'].includes(operation)))
  await k.grantMandate('supervisory', U.officer, ['read', 'assign'], { scope: { resourceIds: [caseId,...moreCases] } })
  await assign()
  for(const id of moreCases)await k.as(U.officer)(exec=>assignCase(exec,k.deps,{organizationId:ORG,issuerUserId:U.officer,caseId:id,assigneeUserId:U.president,permissions:['read','read_internal'],effectiveAt:minutesAgo()}))
  const programme = await k.as(U.president)(exec => proposeTenantExit(asRlsTx(exec), actor, { operationId: randomUUID(),
    reason: 'Synthetic institutionally approved bounded portability preparation', effectiveAt: new Date().toISOString(), namedApproverIds: [U.vp, U.treasurer] }))
  programmeId = programme.programme.id
  for (const user of [U.vp, U.treasurer]) await k.as(user)(exec => recordApprovalDecision(exec, k.deps, {
    organizationId: ORG, approvalRequestId: programme.programme.approval_request_id, approverUserId: user, decision: 'approved' }))
  await k.as(U.president)(exec => authorizeTenantExit(asRlsTx(exec), actor, programmeId))
  await adopt('fixture.public-policy',{synthetic:'ordinary public normative rule'})
  const inventory = { schema: 'ue.information-inventory.v1', organizationId: ORG, basis: 'Synthetic institutional continuity inventory',
    controllerReference: 'fixture-controller', classes: DATA_CLASSES.map(entry => ({ dataClass: entry.id,
      purposes: ['Institutional continuity'], retentionBasis: 'Synthetic evidence; no disposal or provider verification',
      copies: [{ copyId: randomUUID(), systemId: 'synthetic-primary', locatorReference: 'fixture:' + entry.id,
        kind: 'primary', classification: 'restricted', custody: 'institution', obligationReference: 'fixture:retention',
        evidenceReference: 'fixture:inventory', evidenceSha256: 'a'.repeat(64) }] })) }
  const adoptedInventory = await adopt(INFORMATION_INVENTORY_KEY, inventory)
  const catalogue=await k.as(U.president)(exec=>readInstitutionCatalogue(exec))
  const now=Date.now()
  const institutionPlan:InstitutionClassification={schema:'ue.exit-institution-classification.v1',state:'active',organizationId:ORG,programmeId,capturePrincipalId:U.president,purpose:'institutional_successor',recipientId:'synthetic-recipient',destinationId:'synthetic-destination',transferOperationId:randomUUID(),recipientEncryption:{algorithm:'RSA-OAEP-256',sha256:hash(recipientEncryption.publicKey.export({format:'der',type:'spki'}))},informationInventory:{versionId:adoptedInventory.versionId,contentSha256:adoptedInventory.contentSha256},catalogueSha256:catalogue.catalogueSha256,validFrom:now-1000,expiresAt:now+3600000,documents:[],relations:catalogue.relations.map(relation=>({relation:relation.relation,dataClass:relation.relation==='fixture_institution_records'?'case_file':RETENTION_SOURCE_CLASSES[relation.relation]??'governance_shared',shapeSha256:relation.shapeSha256,disposition:relation.relation==='fixture_institution_records'?'portable':'retained',authorityReference:'Synthetic adopted institution-specific disclosure and retention authority',organizationColumn:relation.relation==='fixture_institution_records'?'organization_id':null,keyColumn:relation.relation==='fixture_institution_records'?'id':null,columns:relation.columns.map(column=>relation.relation==='fixture_institution_records'&&(column.name==='title'||column.name==='id')?{column:column.name,handling:'scalar'}:column.name==='metadata'&&relation.relation==='fixture_institution_records'?{column:column.name,handling:'json_leaves',paths:[['public','title']]}:{column:column.name,handling:'withhold'})})),sourceInstrument:'Synthetic critical independent institution catalogue classification'}
  const proposed=await k.as(U.president)(exec=>proposeInstitutionWorkbench(asRlsTx(exec),actor,programmeId,{action:'propose_classification',classification:institutionPlan,recipientEncryptionPublicKey:recipientEncryption.publicKey.export({format:'der',type:'spki'}).toString('base64'),namedApproverIds:[U.treasurer,U.officer]}))
  expect(proposed.adopted).toBe(false)
  for(const user of [U.treasurer,U.officer])await k.as(user)(exec=>recordApprovalDecision(exec,k.deps,{organizationId:ORG,approvalRequestId:proposed.approvalRequestId!,approverUserId:user,decision:'approved'}))
  await k.as(U.president)(exec=>approveInstrumentVersion(exec,k.deps,{organizationId:ORG,actorUserId:U.president,kind:'policy',key:EXIT_PORTABILITY_PREFIX+programmeId,versionId:proposed.versionId,approval:'kernel'},audit(exec)))
  expect(await k.as(U.president)(exec=>readInstitutionWorkbench(asRlsTx(exec),actor,programmeId))).toMatchObject({classification:{version:{id:proposed.versionId,liveQuorum:true},content:{recipientEncryption:institutionPlan.recipientEncryption}}})
}, 60_000)
afterAll(async () => db?.close())

const secret='fixture-full-institution-exit-key-0123456789abcdef'
const hash=(value:Uint8Array)=>createHash('sha256').update(value).digest('hex')
const recipientEncryption=generateKeyPairSync('rsa',{modulusLength:2048})
const recipient=generateKeyPairSync('ed25519'),destination=generateKeyPairSync('ed25519'),witness=generateKeyPairSync('ed25519')
const objects=new Map<string,{versionId:string;etag:string;bytes:Uint8Array;lockedUntil:number}>()
const otherOrg='22222222-2222-4222-8222-222222222222'
let ports:InstitutionTransferPorts,enrollmentVersionId:string,objectSetSha256:string
it('captures actual bounded source checkpoints and a final independently counted census',async()=>{
 for(let index=0;index<3;index++)expect(await k.as(U.president)(exec=>captureInstitutionBatch(asRlsTx(exec),actor,programmeId,{secret,maxParts:1,partMaxRows:1}))).toMatchObject({phase:'authorized',partsPersisted:index+1,finished:false})
 expect(await k.as(U.president)(exec=>captureInstitutionBatch(asRlsTx(exec),actor,programmeId,{secret,maxParts:1,partMaxRows:1}))).toMatchObject({phase:'exported',partsPersisted:4,finished:true})
},60000)
it('prepares durable intent, transfers encrypted parts, rejects a forged receipt, and settles independent signed actual provider readback',async()=>{
 const current=(await k.as(U.president)(exec=>readInstrumentHistory(exec,{organizationId:ORG,kind:'policy',key:EXIT_PORTABILITY_PREFIX+programmeId}))).current!
 const classification=current.content as InstitutionClassification
 const programme=(await k.as(U.president)(exec=>exec.query<{manifest_sha256:string}>('SELECT manifest_sha256 FROM ue_tenant_exit_programmes WHERE id=$1',[programmeId]))).rows[0]
 const now=Date.now()
 const enrollment=await adopt('exit-transfer-enrollment.'+classification.transferOperationId,{schema:'ue.exit-transfer-enrollment.v1',state:'active',organizationId:ORG,programmeId,operationId:classification.transferOperationId,manifestSha256:programme.manifest_sha256,initiatedBy:U.president,
  providerPrincipalId:'synthetic-provider',recipient:{principalId:classification.recipientId,enrollmentId:randomUUID(),spkiDerBase64:recipient.publicKey.export({format:'der',type:'spki'}).toString('base64'),encryption:{algorithm:'RSA-OAEP-256',spkiDerBase64:recipientEncryption.publicKey.export({format:'der',type:'spki'}).toString('base64'),sha256:classification.recipientEncryption.sha256}},destination:{principalId:classification.destinationId,enrollmentId:randomUUID(),spkiDerBase64:destination.publicKey.export({format:'der',type:'spki'}).toString('base64')},
  witnessId:'synthetic-independent-witness',witnessKeySha256:providerTransferWitnessKeyDigest(witness.publicKey),validFrom:now-1000,expiresAt:now+3600000,minimumRetentionUntil:now+86400000,sourceInstrument:'Synthetic independent enrollment of recipient, destination and witness'})
 enrollmentVersionId=enrollment.versionId
 ports={secret,transaction:work=>k.as(U.president)(exec=>{const orm=appDrizzle(db);return work(Object.assign(asRlsTx(exec),{update:orm.update.bind(orm),select:orm.select.bind(orm)}))}),witnessKey:{witnessId:'synthetic-independent-witness',publicKey:witness.publicKey},provider:{providerPrincipalId:'synthetic-provider',destinationId:classification.destinationId,
  async writeImmutableVersion(target,bytes){const value={versionId:'immutable-v1',etag:'"'+target.objectId+'"',bytes:Buffer.from(bytes),lockedUntil:target.requiredRetentionUntil};objects.set(target.objectId,value);return {objectId:target.objectId,versionId:value.versionId,etag:value.etag}},
  async inspectImmutableVersion(target){const value=objects.get(target.objectId);return value?{versionId:value.versionId,etag:value.etag,bytes:value.bytes.byteLength,immutability:'locked',lockedUntil:value.lockedUntil}:null},
  async readImmutableVersion(target,options){const value=objects.get(target.objectId);if(!value||value.etag!==options.ifMatch||value.bytes.byteLength>options.maxBytes)return null;return {versionId:value.versionId,etag:value.etag,bytes:value.bytes}},
 }}
 const attempt=await prepareInstitutionTransfer(ports,actor,programmeId,classification.transferOperationId)
 const partial=await uploadInstitutionTransfer(ports,actor,programmeId,classification.transferOperationId,{maxObjects:2})
 expect(partial).toMatchObject({uploadedParts:2,finished:false,capsule:null,providerVerified:false})
 const uploaded=await uploadInstitutionTransfer(ports,actor,programmeId,classification.transferOperationId,{maxObjects:2})
 expect(uploaded).toMatchObject({uploadedParts:4,finished:true,providerVerified:false})
 expect(uploaded.objectVersions).toHaveLength(4)
 expect((await uploadInstitutionTransfer(ports,actor,programmeId,classification.transferOperationId)).capsule).toEqual(uploaded.capsule)
 const capsuleBytes=objects.get(attempt.operationId)!.bytes
 const opened=openInstitutionKeyCapsule(capsuleBytes,attempt,recipientEncryption.privateKey)
 expect(opened.secret).not.toBe(secret)
 expect(opened.secret).not.toBe(institutionTransportSecret({...attempt,operationId:randomUUID()},secret))
 expect(()=>openInstitutionKeyCapsule(capsuleBytes,attempt,recipient.privateKey)).toThrow()
 expect(()=>openInstitutionKeyCapsule(capsuleBytes,{...attempt,operationId:randomUUID()},recipientEncryption.privateKey)).toThrow()
 const staged:string[]=[]
 const recovered=await readInstitutionRecipientExport({capsuleBytes,attempt,recipientPrivateKey:recipientEncryption.privateKey,readObject:async(object,max)=>{const stored=objects.get(object.objectId)!;expect(stored.versionId).toBe(object.versionId);expect(stored.etag).toBe(object.etag);expect(stored.bytes.length).toBeLessThanOrEqual(max);return stored.bytes},stagePart:async part=>{staged.push(part.plaintext.toString('utf8'))}})
 expect(recovered).toMatchObject({partsVerified:4,organizationComplete:false})
 expect(staged.join('')).toContain('Synthetic row')
 expect(staged.join('')).not.toContain('never-export')
 expect(staged.join('')).not.toContain('restricted')
 const enrolled=await k.as(U.president)(exec=>readCurrentTransferEnrollment(asRlsTx(exec),actor,attempt));expect(enrolled).not.toBeNull()
 const wireObjectSetSha256=providerTransferObjectSetDigest(uploaded.objectVersions.map(object=>({...object,sha256:hash(objects.get(object.objectId)!.bytes),bytes:objects.get(object.objectId)!.bytes.byteLength})))
 objectSetSha256=usableInstitutionObjectSetDigest(wireObjectSetSha256,uploaded.capsule!.sha256)
 const observedAt=Date.now(),commit=uploaded.capsule!
 const keyConfirmation={observedAt,capsule:commit,recipientMac:institutionKeyConfirmationMac(attempt,commit,wireObjectSetSha256,opened.capsule.contentSha256,observedAt,opened.secret),
 recipientSignature:sign(null,institutionKeyConfirmationMessage(attempt,commit,wireObjectSetSha256,opened.capsule.contentSha256,observedAt,'recipient'),recipient.privateKey).toString('hex'),
 witnessSignature:sign(null,institutionKeyConfirmationMessage(attempt,commit,wireObjectSetSha256,opened.capsule.contentSha256,observedAt,'witness'),witness.privateKey).toString('hex')}
 const proof={keyConfirmation,objectVersions:uploaded.objectVersions,witness:{witnessId:attempt.witnessId,observedAt,signature:sign(null,providerTransferWitnessMessage(attempt,wireObjectSetSha256,observedAt),witness.privateKey).toString('hex')},identityChallenge:{enrollmentVersionId:enrolled!.versionId,observedAt,
  recipientSignature:sign(null,transferIdentityChallengeMessage(attempt,enrolled!,'recipient',observedAt),recipient.privateKey).toString('hex'),destinationSignature:sign(null,transferIdentityChallengeMessage(attempt,enrolled!,'destination',observedAt),destination.privateKey).toString('hex')}}
 const refused=await verifyAndSettleInstitutionTransfer(ports,actor,programmeId,classification.transferOperationId,{...proof,witness:{...proof.witness,signature:'0'.repeat(128)}})
 expect(refused,JSON.stringify(refused)).toMatchObject({status:'unverified',reason:'witness_invalid'})
 expect((await k.as(U.president)(exec=>exec.query('SELECT phase FROM ue_tenant_exit_programmes WHERE id=$1',[programmeId]))).rows).toEqual([{phase:'exported'}])
 const unusable=await verifyAndSettleInstitutionTransfer(ports,actor,programmeId,classification.transferOperationId,{...proof,keyConfirmation:{...keyConfirmation,recipientMac:'0'.repeat(64)}})
 expect(unusable).toMatchObject({status:'unverified',reason:'recipient_key_confirmation_unverified'})
 const verified=await verifyAndSettleInstitutionTransfer(ports,actor,programmeId,classification.transferOperationId,proof)
 expect(verified,JSON.stringify(verified)).toMatchObject({status:'verified',receipt:{institutionalContentAuthorityVerified:true,recipientDecryptionVerified:true,manifestDelivered:true,objectCount:4,totalObjectCount:5,objectSetSha256}})
 expect((await k.as(U.president)(exec=>exec.query('SELECT phase FROM ue_tenant_exit_programmes WHERE id=$1',[programmeId]))).rows).toEqual([{phase:'delivered'}])
},60000)
it('reconciles accepted retained obligations through A actual readback and ends only this institution under a one-transaction closure',async()=>{
 const classificationVersion=(await k.as(U.president)(exec=>readInstrumentHistory(exec,{organizationId:ORG,kind:'policy',key:EXIT_PORTABILITY_PREFIX+programmeId}))).current!
 const classification=classificationVersion.content as InstitutionClassification
 const inventory=(await k.as(U.president)(exec=>readInstrumentHistory(exec,{organizationId:ORG,kind:'policy',key:INFORMATION_INVENTORY_KEY}))).current!
 const inventoryContent=inventory.content as {classes:{dataClass:string;copies:{copyId:string}[]}[]}
 const schedule=await adopt(RETENTION_POLICY_KEY,{schema:'ue.retention.v1',basis:'Synthetic continuing retention for every governed class',classes:Object.fromEntries(DATA_CLASS_IDS.map(id=>[id,{retainDays:180}]))})
 const obligationId=randomUUID(),now=Date.now(),catalogue=await k.as(U.president)(exec=>readInstitutionCatalogue(exec))
 const obligation=await adopt(retentionObligationKey(obligationId),{schema:'ue.retention-obligation.v1',state:'active',organizationId:ORG,obligationId,retentionPolicy:{versionId:schedule.versionId,contentSha256:schedule.contentSha256},informationInventory:{versionId:inventory.id,contentSha256:inventory.contentSha256},catalogueSha256:catalogue.catalogueSha256,
  exitScope:{programmeId,classificationVersionId:classificationVersion.id,classificationSha256:classificationVersion.contentSha256},purpose:'Retain every primary record and continuing copy after institutional access ends',validFrom:new Date(now-1000).toISOString(),expiresAt:new Date(now+3600000).toISOString(),
  classes:DATA_CLASS_IDS.map(dataClass=>({dataClass,retainDays:180,decision:'retain',basis:'Synthetic protected continuity with no disposal or erasure',reviewAt:new Date(now+86400000).toISOString()})),relations:classification.relations.map(r=>({relation:r.relation,shapeSha256:r.shapeSha256,dataClass:r.dataClass,retentionBasis:'Preserve the entire classified relation until its governed review'})),noticeIds:[]})
 const residuals=[{obligationId:randomUUID(),kind:'retention',recordId:obligationId,authority:{versionId:obligation.versionId,contentSha256:obligation.contentSha256},responsiblePrincipalId:U.officer,handling:'retain_and_review',reviewAt:now+86400000},
  ...inventoryContent.classes.flatMap(c=>c.copies.map(copy=>({obligationId:randomUUID(),kind:'contractual_continuity',recordId:copy.copyId,authority:{versionId:inventory.id,contentSha256:inventory.contentSha256},responsiblePrincipalId:U.officer,handling:'retain_and_review',reviewAt:now+86400000})))]
 const row=(await k.as(U.president)(exec=>exec.query<{manifest_sha256:string;effective:number}>('SELECT manifest_sha256,floor(extract(epoch FROM effective_at)*1000)::bigint AS effective FROM ue_tenant_exit_programmes WHERE id=$1',[programmeId]))).rows[0]
 const closureContent={schema:'ue.exit-closure-plan.v1',state:'active',organizationId:ORG,programmeId,initiatedBy:U.president,exportManifestSha256:row.manifest_sha256,informationInventory:{versionId:inventory.id,contentSha256:inventory.contentSha256},
  transfer:{operationId:classification.transferOperationId,enrollmentVersionId,recipientId:classification.recipientId,destinationId:classification.destinationId,objectSetSha256},effectiveAt:Number(row.effective),expiresAt:now+3600000,organizationOnly:true,globalAccountTermination:false,retainedRecordsDeletionAuthorized:false,
  accessSurfaces:EXIT_ACCESS_SURFACES.map(surface=>({surface,organizationId:ORG,handling:'terminate',residualObligationId:null,sourceInstrument:'Synthetic institution-only termination of this exact access surface'})),residualObligations:residuals,sourceInstrument:'Independent critical approval of synthetic institutional access closure with accepted retained continuity'}
 await adopt('exit-closure-plan.'+programmeId,closureContent)
 for(const item of residuals)await k.as(U.officer)(exec=>acceptInstitutionResidualCustody(asRlsTx(exec),{organizationId:ORG,userId:U.officer},programmeId,{operationId:randomUUID(),obligationId:item.obligationId}))
 const continuity=await k.as(U.president)(exec=>readInstitutionResidualContinuity(asRlsTx(exec),actor,programmeId))
 expect(continuity.population.find(r=>r.relation==='fixture_institution_records')).toMatchObject({observedRows:3,wholePopulationVerified:true,coverage:'authoritative_direct_organization'})
 expect(continuity).toMatchObject({retainedContinuityAccepted:true,wholePopulationVerified:false,disposalAuthorized:false})
 const hold=await k.as(U.president)(exec=>placeLegalHold(asRlsTx(exec),actor,{dataClasses:['case_file'],reason:'Synthetic hold to challenge exact release settlement',legalAuthority:'Synthetic case preservation order'}))
 const noticeId=randomUUID(),decisionId=randomUUID(),proofAuditId=randomUUID(),receiptPlanId=randomUUID()
 const settlements=[{kind:'legal_hold',recordId:hold.id},{kind:'privacy_notice',recordId:noticeId},{kind:'decision_proof',recordId:decisionId}].map(value=>({...value,obligationId:randomUUID(),authority:{versionId:inventory.id,contentSha256:inventory.contentSha256},responsiblePrincipalId:U.officer,handling:'settle_before_termination',reviewAt:now+86400000}))
 await adopt('exit-closure-plan.'+programmeId,{...closureContent,residualObligations:[...residuals,...settlements]})
 for(const item of residuals)await k.as(U.officer)(exec=>acceptInstitutionResidualCustody(asRlsTx(exec),{organizationId:ORG,userId:U.officer},programmeId,{operationId:randomUUID(),obligationId:item.obligationId}))
 await expect(k.as(U.president)(exec=>readInstitutionResidualContinuity(asRlsTx(exec),actor,programmeId))).rejects.toThrow('EXIT_RESIDUAL_PREBOUND_INVOCATION_REQUIRED')
 await expect(k.as(U.president)(exec=>exec.query('SELECT public.ue_exit_residual_settlements($1,$2,$3,$4)',[ORG,programmeId,randomUUID(),randomUUID()]))).rejects.toThrow('EXIT_RESIDUAL_PREBOUND_INVOCATION_REQUIRED')
 await expect(terminateInstitutionAccess(ports,actor,programmeId,randomUUID())).rejects.toThrow('EXIT_CLOSURE_HOLD_RELEASE_RECEIPT_REQUIRED')
 await k.as(U.officer)(exec=>releaseLegalHold(asRlsTx(exec),{organizationId:ORG,userId:U.officer},hold.id,{reason:'Synthetic independent release after preservation review'}))
 await expect(terminateInstitutionAccess(ports,actor,programmeId,randomUUID())).rejects.toThrow('EXIT_CLOSURE_VERIFIED_NOTICE_REQUIRED')
 // Controlled historical source receipts exercise exact exit reconciliation;
 // they do not claim a real provider delivery or platform-proof settlement.
 await k.asAdmin(async()=>{
  await db.query("INSERT INTO ue_privacy_incident_notices(id,organization_id,incident_id,recipient_kind,recipient_scope,content_digest,prepared_by) VALUES($1,$2,$3,'affected_individuals','Synthetic recipients',$4,$5)",[noticeId,ORG,randomUUID(),'a'.repeat(64),U.president])
  await db.query("INSERT INTO ue_privacy_notice_deliveries(notice_id,organization_id,incident_id,assessment_version_id,plan_version_id,plan_sha256,provider_id,recipient_id,content_digest,payload_ciphertext,queued_by,status,attempts,attempt_budget,provider_receipt) VALUES($1,$2,$3,$4,$5,$6,'fixture-provider','fixture-recipient',$6,'Synthetic encrypted payload placeholder',$7,'verified',1,3,$8)",[noticeId,ORG,randomUUID(),randomUUID(),receiptPlanId,'a'.repeat(64),U.president,{fixture:true}])
 })
 await expect(terminateInstitutionAccess(ports,actor,programmeId,randomUUID())).rejects.toThrow('EXIT_CLOSURE_EXACT_PROOF_SETTLEMENT_REQUIRED')
 await k.asAdmin(async()=>{await db.query("INSERT INTO ue_decision_proof_obligations(decision_id,organization_id,claim_id,operation,actor_id,envelope,envelope_sha256,status,attempts,finished_at,audit_record_id) VALUES($1,$2,$3,'intake',$4,'{}',$5,'settled',1,clock_timestamp(),$6)",[decisionId,ORG,caseId,U.president,'b'.repeat(64),proofAuditId])})
 await k.asAdmin(async()=>{
  await seedMembership(db,U.member,otherOrg,'member')
  await db.query("INSERT INTO user_management.user_sessions(session_id,user_id,organization_id,session_token,session_token_hash,is_active,expires_at) VALUES($1,$2,$3,$4,$4,true,now()+interval '1 day'),($5,$2,NULL,$6,$6,true,now()+interval '1 day')",[randomUUID(),U.member,otherOrg,hash(Buffer.from('other-session')),randomUUID(),hash(Buffer.from('global-session'))])
 })
 await k.asAdmin(async()=>{for(const surface of EXIT_BUSINESS_ACCESS_SURFACES)expect((await db.query(`SELECT count(*)::integer n FROM public.${surface.table} WHERE organization_id=$1 AND ${surface.live}`,[ORG])).rows,surface.surface).toEqual([{n:1}])})
 await k.asAdmin(async()=>{
  const previous=(await db.query<{isolation:string}>("SELECT current_setting('default_transaction_isolation') AS isolation")).rows[0].isolation
  if(!['read committed','read uncommitted','repeatable read','serializable'].includes(previous))throw Error('Unexpected institutional fixture isolation')
  try{
   for(const isolation of ['repeatable read','serializable'] as const){
    await db.exec(`SET default_transaction_isolation='${isolation}'`)
    const token='synthetic-global-isolation:'+randomUUID()
    await expect(db.query("INSERT INTO user_management.user_sessions(user_id,organization_id,session_token,is_active,expires_at) VALUES($1,$2,$3,true,now()+interval '1 day')",[U.member,ORG,token])).rejects.toThrow('EXIT_ORGANIZATION_SCOPE_READ_COMMITTED_REQUIRED')
    await expect(db.query("INSERT INTO api_access_tokens(organization_id,name,token_hash,token_prefix,scopes,created_by) VALUES($1,'Isolation refusal',$2,'fixture','{}',$3)",[ORG,token,U.president])).rejects.toThrow('EXIT_ORGANIZATION_SCOPE_READ_COMMITTED_REQUIRED')
    await expect(db.query('UPDATE user_management.user_sessions SET organization_id=NULL WHERE user_id=$1 AND organization_id=$2',[U.member,otherOrg])).rejects.toThrow('EXIT_ORGANIZATION_SCOPE_READ_COMMITTED_REQUIRED')
    const global=(await db.query<{session_id:string}>("INSERT INTO user_management.user_sessions(user_id,session_token,is_active,expires_at) VALUES($1,$2,true,now()+interval '1 day') RETURNING session_id",[U.member,token])).rows[0]
    await db.query('UPDATE user_management.user_sessions SET last_used_at=clock_timestamp() WHERE session_id=$1',[global.session_id])
    await expect(db.query('UPDATE user_management.user_sessions SET organization_id=$2 WHERE session_id=$1',[global.session_id,ORG])).rejects.toThrow('EXIT_ORGANIZATION_SCOPE_READ_COMMITTED_REQUIRED')
    await db.query('DELETE FROM user_management.user_sessions WHERE session_id=$1',[global.session_id])
   }
  }finally{await db.exec(`SET default_transaction_isolation='${previous}'`)}
 })
 const result=await(async()=>{
  // Only the native owned adapter has independent physical connections. Its
  // snapshot precedes the real governed closure; PGlite never claims this proof.
  const native=db as unknown as CaseDomainDb,stale=native.connect?await native.connect():null
  try{
   if(stale){
    await stale.exec("BEGIN ISOLATION LEVEL REPEATABLE READ;SET LOCAL statement_timeout='5s'")
    expect((await stale.query<{phase:string}>('SELECT phase FROM public.ue_tenant_exit_programmes WHERE id=$1',[programmeId])).rows[0].phase).toBe('delivered')
   }
   const closed=await terminateInstitutionAccess(ports,actor,programmeId,randomUUID()).catch(error=>{throw Error(JSON.stringify({message:error.message,cause:error.cause,where:error.where,detail:error.detail,internalQuery:error.internalQuery,routine:error.routine}))})
   if(stale)await expect(stale.query("INSERT INTO user_management.user_sessions(user_id,organization_id,session_token,is_active,expires_at) VALUES($1,$2,$3,true,now()+interval '1 day')",[U.member,ORG,'synthetic-stale-closure:'+randomUUID()])).rejects.toThrow('EXIT_ORGANIZATION_SCOPE_READ_COMMITTED_REQUIRED')
   return closed
  }finally{if(stale){try{await stale.exec('ROLLBACK')}finally{await stale.close()}}}
 })()
 expect(result.report).toMatchObject({allAccessEnded:true,residualClosureVerified:true,retainedContinuityVerified:true,disposalAuthorized:false,wholePopulationVerified:false})
 expect(result.report).toHaveProperty('settledObligations',expect.arrayContaining(settlements.map(value=>expect.objectContaining({obligationId:value.obligationId,kind:value.kind,recordId:value.recordId,sourceVerified:true}))))
 expect(result.effects.memberships.remaining).toBe(0)
 await k.asAdmin(async()=>{
  for(const surface of EXIT_BUSINESS_ACCESS_SURFACES){expect((await db.query(`SELECT count(*)::integer n FROM public.${surface.table} WHERE organization_id=$1 AND ${surface.live}`,[ORG])).rows).toEqual([{n:0}]);expect((await db.query(`SELECT count(*)::integer n FROM public.${surface.table} WHERE organization_id=$1 AND ${surface.live}`,[otherOrg])).rows).toEqual([{n:1}])}
  expect((await db.query('SELECT phase,revocation FROM ue_tenant_exit_programmes WHERE id=$1',[programmeId])).rows[0]).toMatchObject({phase:'access_revoked',revocation:{allAccessEnded:true,disposalAuthorized:false}})
  expect((await db.query('SELECT count(*)::integer n FROM user_management.organization_users WHERE organization_id=$1 AND is_active IS NOT FALSE',[ORG])).rows).toEqual([{n:0}])
  expect((await db.query('SELECT organization_id,is_active FROM user_management.user_sessions WHERE user_id=$1 AND(organization_id=$2 OR organization_id IS NULL) ORDER BY organization_id NULLS LAST',[U.member,otherOrg])).rows).toEqual([{organization_id:otherOrg,is_active:true},{organization_id:null,is_active:true}])
  expect((await db.query('SELECT count(*)::integer n FROM fixture_institution_records WHERE organization_id=$1',[ORG])).rows).toEqual([{n:3}])
  await expect(db.query("UPDATE webhook_subscriptions SET enabled=true WHERE organization_id=$1",[ORG])).rejects.toThrow('EXIT_ORGANIZATION_SCOPE_CLOSED')
  await expect(db.query("INSERT INTO api_access_tokens(organization_id,name,token_hash,token_prefix,scopes,created_by) VALUES($1,'New forbidden binding','terminal-new','fixture','{}',$2)",[ORG,U.president])).rejects.toThrow('EXIT_ORGANIZATION_SCOPE_CLOSED')
  await expect(db.query("UPDATE user_management.organization_users SET is_active=true WHERE organization_id=$1 AND user_id=$2",[ORG,U.member])).rejects.toThrow('EXIT_ORGANIZATION_SCOPE_CLOSED')
  await expect(db.query("INSERT INTO user_management.user_sessions(user_id,organization_id,session_token,is_active,expires_at) VALUES($1,$2,$3,true,now()+interval '1 day')",[U.member,ORG,'synthetic-closed-session:'+randomUUID()])).rejects.toThrow('EXIT_ORGANIZATION_SCOPE_CLOSED')
 })
},60000)
