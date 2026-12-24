import { compileGuardFunction } from './physical-guard-catalog'
import { PRIVACY_VERIFIED_NOTICE_CLOSURE_GUARD, PRIVACY_NOTICE_DELIVERY_CATALOG_QUERY, privacyNoticeDeliveryViolations } from './privacy-notice-delivery'
import { compilePrivacyNoticeDeliverySql } from './privacy-notice-delivery'
import { queuePrivacyNotice, processPrivacyNoticeDelivery, reconcilePrivacyNoticeDelivery, revokePrivacyNoticeDelivery, type NoticeProvider, type NoticeCipher, type NoticeTransaction } from '@/lib/operations/privacy-notice-delivery'
import { privacyDeliveryKey, privacyReceiptTranscript, type PrivacyProviderReceipt } from '@/lib/operations/privacy-notice-delivery-contract'
import { generateKeyPairSync, sign, createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import {DATA_CLASSES} from '@/lib/retention/data-classes'
import {retentionObligationKey,RETENTION_SOURCE_CLASSES} from '@/lib/retention/retention-obligation-contract'
import {retentionObligationReadback,executeRetentionObligation} from '@/lib/retention/retention-obligation'
import {readInstitutionCatalogue} from '@/lib/tenant-exit/institution-catalogue'
import {INFORMATION_INVENTORY_KEY} from '@/lib/retention/information-inventory-contract'
import {compileAdoptedCriticalInstrumentSql} from './adopted-critical-instrument-authority'
import {compileRetentionPrimarySql,RETENTION_PRIMARY_CATALOG_QUERY,retentionPrimaryAuthorityViolations} from './retention-primary-disposition'
import {EXIT_DISPOSITION_DECLARE_SQL,EXIT_DISPOSITION_SETTLEMENT_SQL} from './institution-exit-disposition-settlement'
import {readInstrumentHistory} from '@/lib/authority/store/governance-instruments'
import {compileExitClosureFinalizationSql} from './institution-exit-closure-finalization'
import {compileExitClosureExecutionSql} from './institution-exit-closure-execution'
import {EXIT_ACCESS_SURFACES} from '@/lib/tenant-exit/closure-plan-contract'
import {compileExitPortabilityPrivacySql} from './tenant-exit-portability-privacy'
import {DOCUMENT_ADMISSION_GUARDS} from './document-admission-guards'
import {PRIMARY_REDACTION_MARKER} from '@/lib/retention/primary-content-contract'
import {MESSAGING_GUARD_FUNCTIONS,MESSAGING_GUARD_TRIGGERS} from './messaging-physical-guards'
import { createOperationalIncident,changeOperationalIncident } from '@/lib/operations/incident-control'
import { authorityKernelEntries } from '../rls-storage-authority/authority-kernel'
import { compilePrivacyNoticeAuditAuthoritySql, PRIVACY_NOTICE_AUDIT_CATALOG_QUERY, privacyNoticeAuditAuthorityViolations, PRIVACY_NOTICE_AUDIT_POLICY } from './privacy-notice-audit-authority'
import { compilePrivacyAssessmentCurrentSql } from './privacy-assessment-current-authority'
import { installOfficeStandingFixture, installPrivateGovernanceFixture } from '../__tests__/private-governance-testkit'
import { membershipSourceViaDefiner } from '@/lib/authority/store/platform-identity'
import { appendInstrumentVersion,approveInstrumentVersion } from '@/lib/authority/store/governance-instruments'
import { recordApprovalDecision } from '@/lib/authority/store/mutations'
import { privacyNotificationKey } from '@/lib/operations/privacy-notification-assessment'
import { preparePrivacyNotice,changePrivacyNotice,listPrivacyNotices,privacyNoticesResolved } from '@/lib/operations/privacy-notices'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { caseDomainFixture } from '../__tests__/case-primary-domain-testkit'
import { currentCanonicalAlertTableSql } from '../__tests__/operational-source-policy-testkit'
import { compileExternalReadRolePreparationSql, compileExternalReadRoleFinalizationSql } from '@/lib/external-resource-read/source'
import { OPERATIONAL_PREAUTH_SQL, compileOperationalDiagnosticsCurrentSql as compileOperationalDiagnosticsSql } from './operational-controls-authority'
import { appendCanonicalAuditLog } from '@/lib/audit/canonical-audit-chain'
import { asRlsTx } from '@/lib/authority/store/audit'
import { compilePrivacyNoticeParentAuthoritySql, PRIVACY_NOTICE_PARENT_CATALOG_QUERY, PRIVACY_NOTICE_PARENT_POLICY, privacyNoticeParentAuthorityViolations } from './privacy-notice-parent-authority'

vi.mock('@/lib/auth/canonical-bootstrap', () => ({ currentStateContextEnabled: () => true }))
let f: Awaited<ReturnType<typeof caseDomainFixture>>
const foreign = randomUUID(), incident = randomUUID(), foreignIncident = randomUUID(), operationalIncident = randomUUID()
const token = (user: string) => `synthetic-notice-parent-session:${user}`
type Tx = Parameters<Parameters<typeof f.tenant>[1]>[0]
const tenant = <T>(user: string, job: (tx: Tx) => Promise<T>) => f.tenant(user, async tx => {
  await tx.query("SELECT set_config('app.current_session_token',$1,true)", [token(user)])
  return job(tx)
})
const rawInsert = (id: string, parent = incident, organizationId = f.org) => tenant('ops-admin', tx => tx.query(`INSERT INTO ue_privacy_incident_notices
  (id,organization_id,incident_id,recipient_kind,recipient_scope,content_digest,prepared_by)
  VALUES($1,$2,$3,'affected_individuals','Synthetic private recipient scope',repeat('a',64),'ops-admin') RETURNING id`, [id, organizationId, parent]))
const get = (id: string) => f.db.query('SELECT * FROM ue_privacy_incident_notices WHERE id=$1', [id]).then(r => r.rows[0])
const actor = (userId: string, id: string, set: string) => tenant(userId, tx => tx.query(`UPDATE ue_privacy_incident_notices SET ${set} WHERE id=$1 AND $2::text IS NOT NULL RETURNING id`, [id, userId]))
const audit = (tx: Parameters<Parameters<typeof f.tenant>[1]>[0], id: string, userId: string) => appendCanonicalAuditLog(asRlsTx(tx), {
  organizationId: f.org, userId, action: 'privacy.notice.component', resourceType: 'ue_privacy_incident_notices', resourceId: id,
  details: { synthetic: true },
})

beforeAll(async () => {
  f = await caseDomainFixture(process.env.UE_AUTHORITY_KERNEL_NATIVE==='1')
  // Focused canonical fixture: actual auth/case and0109/0080 operational SQL. Alert DDL is prerequisite geometry only;
  // this suite makes no whole-plan, alert-programme, native or provider admission claim.
  await f.db.exec('CREATE TABLE organizations(id uuid PRIMARY KEY);ALTER TABLE organizations OWNER TO ue_v2_owner')
  await f.db.query('INSERT INTO organizations VALUES($1)', [f.org])
  await f.db.exec(readFileSync(new URL('../migrations-platform/0093_governance_instrument_versions.sql',import.meta.url),'utf8'))
  // This owned focused fixture uses the authoritative kernel privilege manifest plus tenant-policy geometry.
  // It does not claim the complete canonical constructor/lineage/catalog admission.
  await f.db.exec(`ALTER TABLE ue_governance_instrument_versions ENABLE ROW LEVEL SECURITY;ALTER TABLE ue_governance_instrument_versions FORCE ROW LEVEL SECURITY;
    CREATE POLICY component_governance_tenant ON ue_governance_instrument_versions TO union_eyes_runtime USING(organization_id::text=current_setting('app.current_org_id',true));
    GRANT SELECT,INSERT,UPDATE ON ue_governance_instrument_versions TO union_eyes_runtime`)
  for(const entry of authorityKernelEntries){
    if(entry.requiredRuntimePrivileges==='TBD')throw Error('Unresolved fixture privilege manifest')
    if(entry.requiredRuntimePrivileges.length)await f.db.exec(`GRANT ${entry.requiredRuntimePrivileges.join(',')} ON public.${entry.table} TO union_eyes_runtime`)
    await f.db.exec(`CREATE POLICY component_notice_kernel_tenant ON public.${entry.table} TO union_eyes_runtime USING(organization_id::text=current_setting('app.current_org_id',true))`)
  }
  await installPrivateGovernanceFixture(f.db);await installOfficeStandingFixture(f.db)
  await f.db.exec(compileAdoptedCriticalInstrumentSql())
  await f.db.exec(readFileSync(new URL('../migrations-platform/0100_support_access_grants.sql', import.meta.url), 'utf8'))
  await f.db.exec(`CREATE TABLE ingestion_batches(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid,status varchar(30),private_payload text);
    ALTER TABLE ue_support_access_grants OWNER TO ue_v2_owner;ALTER TABLE ue_support_access_grants ENABLE ROW LEVEL SECURITY;ALTER TABLE ue_support_access_grants FORCE ROW LEVEL SECURITY;
    ALTER TABLE ingestion_batches OWNER TO ue_v2_owner;ALTER TABLE ingestion_batches ENABLE ROW LEVEL SECURITY;ALTER TABLE ingestion_batches FORCE ROW LEVEL SECURITY;`)
  await f.db.exec(compileExternalReadRolePreparationSql()); await f.db.exec(compileExternalReadRoleFinalizationSql())
  await f.db.exec('BEGIN;SET LOCAL ROLE ue_v2_owner'); await f.db.exec(OPERATIONAL_PREAUTH_SQL); await f.db.exec('COMMIT')
  await f.db.exec(compileOperationalDiagnosticsSql())
  for (const sql of currentCanonicalAlertTableSql()) await f.db.exec(sql)
  await f.db.exec('ALTER TABLE alert_rules OWNER TO ue_v2_owner;ALTER TABLE alert_rules ENABLE ROW LEVEL SECURITY;ALTER TABLE alert_rules FORCE ROW LEVEL SECURITY;ALTER TABLE alert_executions OWNER TO ue_v2_owner;ALTER TABLE alert_executions ENABLE ROW LEVEL SECURITY;ALTER TABLE alert_executions FORCE ROW LEVEL SECURITY')
  await f.db.exec(readFileSync(new URL('../migrations-cache/0080_operational_controls_rls_closure.sql', import.meta.url), 'utf8'))
  await f.db.exec('GRANT SELECT,INSERT,UPDATE ON ue_operational_incidents TO union_eyes_runtime')
  await f.db.query("INSERT INTO user_management.users(user_id,email,email_verified,is_active,lifecycle_state) VALUES('ops-admin','ops-admin@example.invalid',true,true,'active')")
  await f.db.query("INSERT INTO user_management.organization_users VALUES('ops-admin',$1,'admin',true)", [f.org])
  await f.db.query("INSERT INTO user_management.user_sessions(user_id,organization_id,session_token_hash,is_active,expires_at) VALUES('ops-admin',$1,$2,true,now()+interval '1 hour')", [f.org, createHash('sha256').update(f.bearer).digest('hex')])
  for (const user of ['ops-admin', 'delegator', f.member]) await f.db.query('UPDATE user_management.user_sessions SET session_token_hash=$1 WHERE user_id=$2', [createHash('sha256').update(token(user)).digest('hex'), user])
  await f.db.exec('GRANT CREATE ON SCHEMA public TO ue_v2_owner;BEGIN;SET LOCAL ROLE ue_v2_owner')
  await f.db.exec(readFileSync(new URL('../migrations-platform/0128_governed_retention_and_privacy_notices.sql', import.meta.url), 'utf8'))
  await f.db.exec('COMMIT;REVOKE CREATE ON SCHEMA public FROM ue_v2_owner')
  await f.db.exec(readFileSync(new URL('../migrations-platform/0131_privacy_notification_inventory.sql',import.meta.url),'utf8'))
  await f.db.exec(`ALTER TABLE ue_privacy_incident_notices ENABLE ROW LEVEL SECURITY;ALTER TABLE ue_privacy_incident_notices FORCE ROW LEVEL SECURITY;
    GRANT SELECT,INSERT,UPDATE ON ue_privacy_incident_notices TO union_eyes_runtime;
    CREATE POLICY synthetic_notice_org ON ue_privacy_incident_notices TO union_eyes_runtime
      USING(organization_id::text=current_setting('app.current_org_id',true)) WITH CHECK(organization_id::text=current_setting('app.current_org_id',true));`)
  await f.db.exec(compilePrivacyNoticeDeliverySql())
  await f.db.exec(`ALTER TABLE ue_legal_holds OWNER TO ue_v2_owner;ALTER TABLE ue_legal_holds ENABLE ROW LEVEL SECURITY;ALTER TABLE ue_legal_holds FORCE ROW LEVEL SECURITY;
   GRANT SELECT,INSERT,UPDATE ON ue_legal_holds TO union_eyes_runtime;CREATE POLICY fixture_retention_holds ON ue_legal_holds TO union_eyes_runtime USING(organization_id::text=current_setting('app.current_org_id',true));`)
  for(const fn of PRIVACY_VERIFIED_NOTICE_CLOSURE_GUARD.functions)for(const sql of compileGuardFunction(fn))await f.db.exec(sql)
  for(const trigger of PRIVACY_VERIFIED_NOTICE_CLOSURE_GUARD.triggers)await f.db.exec(trigger.definition)
  await f.db.query('INSERT INTO organizations VALUES($1)', [foreign])
  // Synthetic already-reviewed parent records; actual auth SQL, parent authority, and notice guards remain installed.
  await f.seed(async () => {
    for (const [id, org, kind] of [[incident, f.org, 'privacy'], [foreignIncident, foreign, 'privacy'], [operationalIncident, f.org, 'operational']])
      await f.db.query(`INSERT INTO ue_operational_incidents(id,organization_id,kind,summary,severity,owner_user_id,created_by,client_request_id,request_hash,privacy_review)
        VALUES($1,$2,$3,'Synthetic controlled incident','medium','ops-admin','ops-admin',$4,repeat('a',64),$5::jsonb)`,
      [id, org, kind, randomUUID(), kind === 'privacy' ? JSON.stringify({ reviewerUserId: 'ops-admin', decision: 'notification_required', applicableLaw: 'Synthetic assessment', evidence: 'Synthetic retained review evidence' }) : null])
  })
  const acl = async () => (await f.db.query(`SELECT c.relname,c.relacl::text FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname IN('ue_privacy_incident_notices','ue_operational_incidents','ue_authority_approval_requests','audit_logs') ORDER BY c.relname`)).rows
  const before = await acl()
  await f.db.exec(compilePrivacyNoticeParentAuthoritySql())
  await f.db.exec(compilePrivacyNoticeAuditAuthoritySql())
  await f.db.exec(compilePrivacyAssessmentCurrentSql())
  expect(await acl()).toEqual(before)
  // Exact source fields used by the new bounded adapters; this is component prerequisite geometry, not whole-catalogue admission.
  await f.db.exec(`ALTER TABLE organization_members ADD COLUMN name text,ADD COLUMN email text,ADD COLUMN phone text,ADD COLUMN department text,ADD COLUMN location text,ADD COLUMN position text,ADD COLUMN updated_at timestamptz;
   ALTER TABLE claims ADD COLUMN description text,ADD COLUMN location text,ADD COLUMN desired_outcome text,ADD COLUMN witness_details text,ADD COLUMN previous_report_details text,ADD COLUMN ai_analysis jsonb,ADD COLUMN voice_transcriptions jsonb,ADD COLUMN updated_at timestamptz,ADD COLUMN claim_amount numeric DEFAULT 0;
   ALTER TABLE grievances ADD COLUMN description text,ADD COLUMN background text,ADD COLUMN desired_outcome text,ADD COLUMN updated_at timestamptz;
   CREATE TABLE documents(id uuid PRIMARY KEY,organization_id uuid NOT NULL,document_type text,status text NOT NULL,content_text text,description text,created_at timestamptz NOT NULL,updated_at timestamptz NOT NULL,uploaded_at timestamptz NOT NULL,deleted_at timestamptz);
   CREATE TABLE message_threads(id uuid PRIMARY KEY,organization_id uuid NOT NULL,subject text NOT NULL,member_id text NOT NULL,staff_id text,status text NOT NULL,is_archived boolean,category text,created_at timestamptz NOT NULL,updated_at timestamptz NOT NULL);
   CREATE TABLE messages(id uuid PRIMARY KEY,thread_id uuid NOT NULL REFERENCES message_threads(id),sender_id text NOT NULL,message_type text NOT NULL,content text,file_url text,file_name text,file_size text,metadata text,created_at timestamptz NOT NULL,updated_at timestamptz NOT NULL);
   CREATE TABLE message_thread_lifecycle(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),seq bigint GENERATED ALWAYS AS IDENTITY,organization_id uuid NOT NULL,thread_id uuid NOT NULL REFERENCES message_threads(id),action text NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),acted_by text NOT NULL,acted_via text NOT NULL,reference text);
   CREATE TABLE message_retention_policies(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL,retention_days int,superseded_at timestamptz);
   CREATE TABLE knowledge_base(id uuid PRIMARY KEY,organization_id uuid NOT NULL,title text NOT NULL,content text NOT NULL,summary text,source_url text,tags jsonb,keywords jsonb,is_active boolean NOT NULL,source_type text NOT NULL,source_id text,version int NOT NULL,created_at timestamptz NOT NULL,updated_at timestamptz NOT NULL);`)
  await f.db.exec('ALTER TABLE organization_members ALTER COLUMN name SET NOT NULL,ALTER COLUMN email SET NOT NULL;ALTER TABLE grievances ALTER COLUMN description SET NOT NULL,ALTER COLUMN updated_at SET NOT NULL')
  for(const table of ['organization_members','documents','message_threads','messages','message_thread_lifecycle','message_retention_policies','knowledge_base'])await f.db.exec(`ALTER TABLE ${table} OWNER TO ue_v2_owner;ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`)
  await f.db.exec(`GRANT SELECT,UPDATE ON documents,organization_members TO union_eyes_runtime;GRANT SELECT ON messages,message_threads,message_thread_lifecycle,message_retention_policies TO union_eyes_runtime;
   CREATE POLICY fixture_primary_members ON organization_members TO union_eyes_runtime USING(organization_id::text=current_setting('app.current_org_id',true));
   CREATE POLICY fixture_primary_documents ON documents TO union_eyes_runtime USING(organization_id::text=current_setting('app.current_org_id',true));
   CREATE POLICY fixture_primary_threads ON message_threads TO union_eyes_runtime USING(organization_id::text=current_setting('app.current_org_id',true));
   CREATE POLICY fixture_primary_messages ON messages TO union_eyes_runtime USING(EXISTS(SELECT FROM message_threads t WHERE t.id=messages.thread_id));`)
  const original=DOCUMENT_ADMISSION_GUARDS.flatMap(g=>g.functions).find(fn=>fn.name==='ue_member_submission_retention_guard')!
  for(const sql of compileGuardFunction(original))await f.db.exec(sql)
  await f.db.exec('CREATE TRIGGER member_submission_retention BEFORE INSERT OR UPDATE OR DELETE ON documents FOR EACH ROW EXECUTE FUNCTION ue_member_submission_retention_guard()')
  for(const fn of MESSAGING_GUARD_FUNCTIONS.filter(fn=>fn.name==='message_lifecycle_guard'))for(const sql of compileGuardFunction({...fn,args:'',returns:'trigger',language:'plpgsql',volatility:'v',path:'pg_catalog,public',callable:false}))await f.db.exec(sql)
  for(const trigger of MESSAGING_GUARD_TRIGGERS.filter(t=>t.name==='message_lifecycle_guard_write'))await f.db.exec(trigger.sql)
  await f.db.exec(compileRetentionPrimarySql())
}, 60_000)
afterAll(async () => f?.db.close())

it('pins the closed primary executor, exact source/grants/guards/policies and rejects authority drift',async()=>{
 const rows=(await f.db.query(RETENTION_PRIMARY_CATALOG_QUERY)).rows
 expect(retentionPrimaryAuthorityViolations(rows),JSON.stringify(rows)).toEqual([])
 await f.db.exec('BEGIN;SET LOCAL search_path=pg_catalog')
 try{const qualified=(await f.db.query(RETENTION_PRIMARY_CATALOG_QUERY)).rows;expect(retentionPrimaryAuthorityViolations(qualified),JSON.stringify(qualified)).toEqual([])}finally{await f.db.exec('ROLLBACK')}
 for(const mutation of ["ALTER FUNCTION ue_retention_primary_dispose(uuid,uuid,text,uuid,text,uuid) SECURITY INVOKER",'GRANT UPDATE ON messages TO nzila_auth_retention_primary_executor','GRANT SELECT ON user_management.users TO nzila_auth_retention_primary_executor','GRANT CREATE ON SCHEMA public TO nzila_auth_retention_primary_executor','GRANT USAGE ON SCHEMA user_management TO nzila_auth_retention_primary_executor WITH GRANT OPTION','GRANT EXECUTE ON FUNCTION public.ue_private_governance_visible(uuid,text,text) TO nzila_auth_retention_primary_executor','GRANT INSERT ON ue_retention_primary_dispositions TO union_eyes_runtime','ALTER ROLE nzila_auth_retention_primary_executor BYPASSRLS','ALTER TABLE ue_retention_primary_dispositions DISABLE TRIGGER ue_primary_retention_audit','ALTER POLICY ue_primary_retention_exact_source ON messages USING(true)']){
  await f.db.exec('BEGIN');try{await f.db.exec(mutation);expect(retentionPrimaryAuthorityViolations((await f.db.query(RETENTION_PRIMARY_CATALOG_QUERY)).rows),mutation).not.toEqual([])}finally{await f.db.exec('ROLLBACK')}
 }
})

it('pins the delivery source body, trigger, policies and custody and refuses independent drift', async () => {
  const inspect = async () => privacyNoticeDeliveryViolations((await f.db.query(PRIVACY_NOTICE_DELIVERY_CATALOG_QUERY)).rows)
  expect(await inspect(), JSON.stringify((await f.db.query(PRIVACY_NOTICE_DELIVERY_CATALOG_QUERY)).rows)).toEqual([])
  await f.db.exec('BEGIN;SET LOCAL search_path=pg_catalog')
  try { expect(await inspect(), JSON.stringify((await f.db.query(PRIVACY_NOTICE_DELIVERY_CATALOG_QUERY)).rows)).toEqual([]) } finally { await f.db.exec('ROLLBACK') }
  for (const mutation of [
    'ALTER FUNCTION ue_privacy_delivery_guard() SECURITY DEFINER',
    "CREATE OR REPLACE FUNCTION ue_privacy_delivery_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$BEGIN RETURN NEW;END;$$",
    'GRANT EXECUTE ON FUNCTION ue_privacy_delivery_guard() TO union_eyes_runtime',
    'ALTER TABLE ue_privacy_notice_deliveries DISABLE TRIGGER ue_privacy_delivery_guard',
    'ALTER POLICY ue_privacy_delivery_parent ON ue_privacy_notice_deliveries USING(true)',
    'ALTER POLICY ue_privacy_delivery_tenant ON ue_privacy_notice_deliveries TO PUBLIC',
    'ALTER TABLE ue_privacy_notice_deliveries NO FORCE ROW LEVEL SECURITY',
    'GRANT SELECT ON ue_privacy_notice_deliveries TO union_eyes_system',
  ]) {
    await f.db.exec('BEGIN')
    try { await f.db.exec(mutation); expect(await inspect(),mutation).not.toEqual([]) } finally { await f.db.exec('ROLLBACK') }
  }
})

it('matches the exact restrictive source and rejects role/body/parent-RLS drift without changing any ACL', async () => {
  const inspect = async () => privacyNoticeParentAuthorityViolations((await f.db.query(PRIVACY_NOTICE_PARENT_CATALOG_QUERY)).rows)
  expect(await inspect(), JSON.stringify((await f.db.query(PRIVACY_NOTICE_PARENT_CATALOG_QUERY)).rows)).toEqual([])
  for (const mutation of [`ALTER POLICY ${PRIVACY_NOTICE_PARENT_POLICY} ON ue_privacy_incident_notices USING(true)`,
    `ALTER POLICY ${PRIVACY_NOTICE_PARENT_POLICY} ON ue_privacy_incident_notices TO PUBLIC`, 'ALTER TABLE ue_operational_incidents NO FORCE ROW LEVEL SECURITY']) {
    await f.db.exec('BEGIN')
    try { await f.db.exec(mutation); expect(await inspect()).not.toEqual([]) } finally { await f.db.exec('ROLLBACK') }
  }
  await expect(f.db.exec(compilePrivacyNoticeParentAuthoritySql())).rejects.toThrow('REQUIRES_RECONCILIATION')
})

it('reproduces member raw approval before the AND boundary, then proves member SELECT and all transitions are refused unchanged', async () => {
  const id = randomUUID(); await rawInsert(id)
  await f.db.exec(`BEGIN;DROP POLICY ${PRIVACY_NOTICE_PARENT_POLICY} ON ue_privacy_incident_notices;SET LOCAL ROLE union_eyes_runtime`)
  try {
    await f.db.query(`SELECT set_config('app.current_org_id',$1,true),set_config('app.current_user_id',$2,true),set_config('app.current_session_token',$3,true)`, [f.org, f.member, token(f.member)])
    expect((await f.db.query('UPDATE ue_privacy_incident_notices SET approved_by=$2,approved_at=clock_timestamp() WHERE id=$1 RETURNING id', [id, f.member])).rows).toEqual([{ id }])
  } finally { await f.db.exec('ROLLBACK') }
  expect((await tenant(f.member, tx => tx.query('SELECT id FROM ue_privacy_incident_notices WHERE id=$1', [id]))).rows).toEqual([])
  for (const [stage, set] of [['prepared', 'approved_by=$2,approved_at=clock_timestamp()'],
    ['approved', "delivered_by=$2,delivered_at=clock_timestamp(),delivery_method='recorded test',delivery_evidence='Synthetic delivery evidence'"],
    ['prepared', "failed_at=clock_timestamp(),failure_reason='Synthetic failure reason'"],
    ['delivered', "acknowledged_at=clock_timestamp(),acknowledgment_evidence='Synthetic acknowledgment evidence'"]]) {
    const target = randomUUID(); await rawInsert(target)
    if (stage !== 'prepared') await actor('delegator', target, 'approved_by=$2,approved_at=clock_timestamp()')
    if (stage === 'delivered') await actor('ops-admin', target, "delivered_by=$2,delivered_at=clock_timestamp(),delivery_method='recorded test',delivery_evidence='Synthetic delivery evidence'")
    const before = await get(target)
    expect((await actor(f.member, target, set)).rows).toEqual([])
    expect(await get(target)).toEqual(before)
  }
})

it('denies foreign, forged canonical sessions, operational parents and cross-organization parent relationships', async () => {
  const id = randomUUID(); await rawInsert(id)
  for (const forged of ["SELECT set_config('app.current_session_token','forged-session',true)", `SELECT set_config('app.current_org_id','${foreign}',true)`]) {
    expect((await tenant('ops-admin', async tx => { await tx.exec(forged); return tx.query('SELECT id FROM ue_privacy_incident_notices WHERE id=$1', [id]) })).rows).toEqual([])
  }
  expect((await tenant(f.member, async tx => { await tx.exec("SELECT set_config('app.current_user_id','ops-admin',true)"); return tx.query('SELECT id FROM ue_privacy_incident_notices WHERE id=$1', [id]) })).rows).toEqual([])
  await expect(rawInsert(randomUUID(), foreignIncident)).rejects.toThrow(/row-level security|PREPARATION_REFUSED/)
  await expect(rawInsert(randomUUID(), operationalIncident)).rejects.toThrow(/row-level security|PREPARATION_REFUSED/)
  await expect(rawInsert(randomUUID(), incident, foreign)).rejects.toThrow(/row-level security|PREPARATION_REFUSED/)
})

it('retains authorized source-guarded transitions and atomically rolls back a mutation when canonical audit persistence fails', async () => {
  const id = randomUUID(); await rawInsert(id)
  const before = await get(id)
  await expect(tenant('delegator', async tx => {
    await tx.query('UPDATE ue_privacy_incident_notices SET approved_by=$2,approved_at=clock_timestamp() WHERE id=$1', [id, 'delegator'])
    await tx.query('INSERT INTO audit_logs(id) VALUES(NULL)')
  })).rejects.toThrow()
  expect(await get(id)).toEqual(before)
  await expect(actor('delegator', id, "approved_by='forged-actor',approved_at=clock_timestamp()" )).rejects.toThrow('TRANSITION_REFUSED')
  for (const [user, set] of [['delegator', 'approved_by=$2,approved_at=clock_timestamp()'],
    ['ops-admin', "delivered_by=$2,delivered_at=clock_timestamp(),delivery_method='recorded test',delivery_evidence='Synthetic delivery evidence'"],
    ['delegator', "acknowledged_at=clock_timestamp(),acknowledgment_evidence='Synthetic acknowledgment evidence'"]]) {
    await tenant(user, async tx => { expect((await tx.query(`UPDATE ue_privacy_incident_notices SET ${set} WHERE id=$1 AND $2::text IS NOT NULL RETURNING id`, [id, user])).rows).toEqual([{ id }]); await audit(tx, id, user) })
  }
  expect(await get(id)).toMatchObject({ approved_by: 'delegator', delivered_by: 'ops-admin' })
  const failed = randomUUID(); await rawInsert(failed)
  expect((await actor('ops-admin', failed, "failed_at=clock_timestamp(),failure_reason='Synthetic recorded failure'" )).rows).toEqual([{ id: failed }])
})

it('adds no SYSTEM authority dependency or incident/kernel read grants and does not intercept a separately admitted SYSTEM read', async () => {
  const id = randomUUID(); await rawInsert(id)
  expect((await f.db.query(`SELECT has_table_privilege('union_eyes_system','ue_operational_incidents','SELECT') AS incident,
    has_any_column_privilege('union_eyes_system','ue_operational_incidents','SELECT') AS incident_columns`)).rows).toEqual([{ incident: false, incident_columns: false }])
  await f.db.exec('BEGIN')
  try {
    // Isolated hypothetical admitted read only. No SYSTEM grant is installed by the source compiler.
    await f.db.exec(`GRANT SELECT(id) ON ue_privacy_incident_notices TO union_eyes_system;
      CREATE POLICY synthetic_notice_system ON ue_privacy_incident_notices FOR SELECT TO union_eyes_system USING(true);SET LOCAL ROLE union_eyes_system`)
    expect((await f.db.query('SELECT id FROM ue_privacy_incident_notices WHERE id=$1', [id])).rows).toEqual([{ id }])
  } finally { await f.db.exec('ROLLBACK') }
})

it('hides incident/notice audit metadata through the actual parent RLS while preserving coupled administrator audit and unrelated public history',async()=>{
 const id=randomUUID();await rawInsert(id)
 await tenant('ops-admin',async tx=>{
  await audit(tx,id,'ops-admin')
  await appendCanonicalAuditLog(asRlsTx(tx),{organizationId:f.org,userId:'ops-admin',action:'privacy.incident.component',resourceType:'ue_operational_incidents',resourceId:incident,details:{synthetic:true,privateReference:'restricted parent marker'}})
 })
 const normalRows=(await f.db.query<Record<string,unknown>>(PRIVACY_NOTICE_AUDIT_CATALOG_QUERY)).rows
 const normal=(normalRows.find(r=>r.facet==='audit_policy')!.value as Record<string,unknown>).using
 await f.db.exec('BEGIN;SET LOCAL search_path=pg_catalog')
 let qualified:unknown
 try{
  const qualifiedRows=(await f.db.query<Record<string,unknown>>(PRIVACY_NOTICE_AUDIT_CATALOG_QUERY)).rows
  expect(privacyNoticeAuditAuthorityViolations(qualifiedRows)).toEqual([])
  qualified=(qualifiedRows.find(r=>r.facet==='audit_policy')!.value as Record<string,unknown>).using
 }finally{await f.db.exec('ROLLBACK')}
 expect(privacyNoticeAuditAuthorityViolations(normalRows),'PRIVACY_NOTICE_AUDIT_SOURCE='+JSON.stringify([...new Set([normal,qualified])])).toEqual([])
 for(const actor of ['ops-admin','delegator'])expect((await tenant(actor,tx=>tx.query("SELECT details FROM audit_logs WHERE (resource_type='ue_privacy_incident_notices' AND resource_id=$1) OR(resource_type='ue_operational_incidents' AND resource_id=$2)",[id,incident]))).rows).toHaveLength(2)
 expect((await tenant(f.member,tx=>tx.query("SELECT details FROM audit_logs WHERE (resource_type='ue_privacy_incident_notices' AND resource_id=$1) OR(resource_type='ue_operational_incidents' AND resource_id=$2)",[id,incident]))).rows).toEqual([])
 await tenant(f.member,tx=>appendCanonicalAuditLog(asRlsTx(tx),{organizationId:f.org,userId:f.member,action:'fixture.public-after-hidden',resourceType:'claims',resourceId:f.caseId,details:{synthetic:true}}))
 const ordered=(await f.db.query<{content_hash:string;previous_hash:string|null}>('SELECT content_hash,previous_hash FROM audit_logs WHERE organization_id=$1 ORDER BY created_at,id',[f.org])).rows
 expect(ordered.every((row,i)=>i===0||row.previous_hash===ordered[i-1].content_hash)).toBe(true)
 for(const mutation of [`ALTER POLICY ${PRIVACY_NOTICE_AUDIT_POLICY} ON audit_logs USING(true)`,
  `ALTER POLICY ${PRIVACY_NOTICE_AUDIT_POLICY} ON audit_logs TO PUBLIC`,
  'ALTER TABLE ue_operational_incidents NO FORCE ROW LEVEL SECURITY']){
  await f.db.exec('BEGIN')
  try{await f.db.exec(mutation);expect(privacyNoticeAuditAuthorityViolations((await f.db.query<Record<string,unknown>>(PRIVACY_NOTICE_AUDIT_CATALOG_QUERY)).rows)).not.toEqual([])}finally{await f.db.exec('ROLLBACK')}
 }
 await f.db.exec(`BEGIN;DROP POLICY ${PRIVACY_NOTICE_AUDIT_POLICY} ON audit_logs;ALTER POLICY ${PRIVACY_NOTICE_PARENT_POLICY} ON ue_privacy_incident_notices USING(true)`)
 try{await expect(f.db.exec(compilePrivacyNoticeAuditAuthoritySql())).rejects.toThrow('PRIVACY_NOTICE_AUDIT_PARENT_AUTHORITY_REQUIRED')}finally{await f.db.exec('ROLLBACK')}

})

it('runs real incident/review and kernel assessment adoption, notice delivery and guarded closure without accepting an older visible assessment',async()=>{
 const actor={organizationId:f.org,userId:'ops-admin'},deps={memberships:membershipSourceViaDefiner}
 const created=await tenant('ops-admin',tx=>createOperationalIncident(asRlsTx(tx),actor,{kind:'privacy',severity:'medium',summary:'Synthetic owned privacy incident for source workflow qualification',clientRequestId:randomUUID()}))
 let current=created.incident
 current=await tenant('ops-admin',tx=>changeOperationalIncident(asRlsTx(tx),actor,current.id,{action:'contain',expectedVersion:current.version,evidence:'Synthetic containment; no provider activity'}))
 current=await tenant('ops-admin',tx=>changeOperationalIncident(asRlsTx(tx),actor,current.id,{action:'remediate',expectedVersion:current.version,evidence:'Synthetic remediation evidence; no production action'}))
 current=await tenant('ops-admin',tx=>changeOperationalIncident(asRlsTx(tx),actor,current.id,{action:'review_privacy',expectedVersion:current.version,decision:'notification_required',applicableLaw:'Synthetic fixture review; no legal conclusion',evidence:'Synthetic accountable review declaration for exact recipients'}))
 const incident=current.id,review=current.privacy_review
 const key=privacyNotificationKey(incident),recipient={recipientKind:'affected_individuals' as const,recipientScope:'Synthetic approved exact recipient population'}
 const append=()=>tenant('ops-admin',tx=>appendInstrumentVersion(tx,deps,{organizationId:f.org,authorUserId:actor.userId,kind:'policy',key,
  content:{schema:'ue.privacy-notification.v1',incidentId:incident,review,requiredRecipients:[recipient]},approval:'kernel',namedApproverIds:['delegator']},entry=>appendCanonicalAuditLog(asRlsTx(tx),entry).then(()=>undefined)))
 const adopt=async(version:Awaited<ReturnType<typeof append>>)=>{
  await tenant('delegator',tx=>recordApprovalDecision(tx,deps,{organizationId:f.org,approvalRequestId:version.approvalRequestId!,approverUserId:'delegator',decision:'approved'}))
  await tenant('ops-admin',tx=>approveInstrumentVersion(tx,deps,{organizationId:f.org,actorUserId:actor.userId,kind:'policy',key,versionId:version.versionId,approval:'kernel'},entry=>appendCanonicalAuditLog(asRlsTx(tx),entry).then(()=>undefined)))
 }
 const predecessor=await append();await adopt(predecessor)
 const version=await append();await adopt(version)
 expect(await tenant('ops-admin',tx=>privacyNoticesResolved(asRlsTx(tx),f.org,incident))).toBe(false)
 const content='Synthetic exact approved notice text bound to the provider and recipient.'
 const manual=await tenant('ops-admin',tx=>preparePrivacyNotice(asRlsTx(tx),actor,incident,{...recipient,content}))
 await tenant('delegator',tx=>changePrivacyNotice(asRlsTx(tx),{organizationId:f.org,userId:'delegator'},incident,manual.id,{action:'approve'}))
 await tenant('ops-admin',tx=>changePrivacyNotice(asRlsTx(tx),actor,incident,manual.id,{action:'deliver',method:'Synthetic recorded internal delivery',evidence:'Synthetic internal evidence is not a provider receipt'}))
 expect(await tenant('ops-admin',tx=>privacyNoticesResolved(asRlsTx(tx),f.org,incident))).toBe(false)
 const notice=await tenant('ops-admin',tx=>preparePrivacyNotice(asRlsTx(tx),actor,incident,{...recipient,content}))
 expect(notice.assessment_version_id).toBe(version.versionId)
 await tenant('delegator',tx=>changePrivacyNotice(asRlsTx(tx),{organizationId:f.org,userId:'delegator'},incident,notice.id,{action:'approve'}))
 const keys=generateKeyPairSync('ed25519'),deliveryKey=privacyDeliveryKey(incident)
 const plan={schema:'ue.privacy-delivery-plan.v1',organizationId:f.org,incidentId:incident,assessmentVersionId:version.versionId,assessmentSha256:version.contentSha256,
 providerId:'fixture-provider',origin:'https://notices.example.invalid',publicKeySpki:keys.publicKey.export({type:'spki',format:'der'}).toString('base64'),maxAttempts:3,routes:[{...recipient,recipientId:'fixture-group-alpha'}]}
 const adoptedPlan=await tenant('ops-admin',tx=>appendInstrumentVersion(tx,deps,{organizationId:f.org,authorUserId:actor.userId,kind:'policy',key:deliveryKey,content:plan,approval:'kernel',namedApproverIds:['delegator']},entry=>appendCanonicalAuditLog(asRlsTx(tx),entry).then(()=>undefined)))
 await tenant('delegator',tx=>recordApprovalDecision(tx,deps,{organizationId:f.org,approvalRequestId:adoptedPlan.approvalRequestId!,approverUserId:'delegator',decision:'approved'}))
 await tenant('ops-admin',tx=>approveInstrumentVersion(tx,deps,{organizationId:f.org,actorUserId:actor.userId,kind:'policy',key:deliveryKey,versionId:adoptedPlan.versionId,approval:'kernel'},entry=>appendCanonicalAuditLog(asRlsTx(tx),entry).then(()=>undefined)))
 const keyBytes=randomBytes(32)
 const cipher:NoticeCipher={encrypt:async plain=>{const iv=randomBytes(12),enc=createCipheriv('aes-256-gcm',keyBytes,iv),bytes=Buffer.concat([enc.update(plain,'utf8'),enc.final()]);return Buffer.concat([iv,enc.getAuthTag(),bytes]).toString('base64')},decrypt:async text=>{const b=Buffer.from(text,'base64'),dec=createDecipheriv('aes-256-gcm',keyBytes,b.subarray(0,12));dec.setAuthTag(b.subarray(12,28));return Buffer.concat([dec.update(b.subarray(28)),dec.final()]).toString('utf8')}}
 let depth=0
 const transaction:NoticeTransaction=job=>tenant('ops-admin',async exec=>{depth++;try{return await job(exec)}finally{depth--}})
 expect(await transaction(tx=>queuePrivacyNotice(tx,actor,incident,notice.id,content,cipher))).toMatchObject({status:'pending',replayed:false})
 expect(await transaction(tx=>queuePrivacyNotice(tx,actor,incident,notice.id,content,cipher))).toMatchObject({status:'pending',replayed:true})
 const held=(await f.db.query<{payload_ciphertext:string}>('SELECT payload_ciphertext FROM ue_privacy_notice_deliveries WHERE notice_id=$1',[notice.id])).rows[0]
 expect(held.payload_ciphertext).not.toContain(content)
 let sends=0,readBack:unknown=null,permitReadback=false
 const provider:NoticeProvider={providerId:plan.providerId,origin:plan.origin,send:async input=>{expect(depth).toBe(0);sends++;if(sends===1)throw Error('Controlled unavailable provider')
  const unsigned={schema:'ue.privacy-delivery-receipt.v1' as const,organizationId:input.organizationId,noticeId:input.noticeId,assessmentVersionId:input.assessmentVersionId,planVersionId:input.planVersionId,
   providerId:input.providerId,recipientId:input.recipientId,contentDigest:input.contentDigest,receiptId:'fixture-provider-receipt',deliveredAt:new Date().toISOString(),status:'delivered' as const}
  expect(input.content).toBe(content);readBack={...unsigned,signature:sign(null,Buffer.from(privacyReceiptTranscript(unsigned)),keys.privateKey).toString('base64')}
 },read:async input=>{expect(depth).toBe(0);expect(input).not.toHaveProperty('content');return permitReadback?readBack:null}}
 expect(await processPrivacyNoticeDelivery(transaction,actor,incident,notice.id,provider,cipher)).toMatchObject({status:'unconfirmed'})
 expect(await processPrivacyNoticeDelivery(transaction,actor,incident,notice.id,provider,cipher)).toMatchObject({status:'unconfirmed'})
 const premature={...(readBack as PrivacyProviderReceipt),deliveredAt:'2000-01-01T00:00:00.000Z'}
 premature.signature=sign(null,Buffer.from(privacyReceiptTranscript(premature)),keys.privateKey).toString('base64')
 await expect(tenant('ops-admin',tx=>tx.query("UPDATE ue_privacy_notice_deliveries SET status='verified',provider_receipt=$2::jsonb WHERE notice_id=$1",[notice.id,JSON.stringify(premature)]))).rejects.toThrow('PRIVACY_DELIVERY_RECEIPT_BINDING_REQUIRED')
 expect(await tenant('ops-admin',tx=>privacyNoticesResolved(asRlsTx(tx),f.org,incident))).toBe(false)
 expect((await f.db.query('SELECT delivered_at FROM ue_privacy_incident_notices WHERE id=$1',[notice.id])).rows).toEqual([{delivered_at:null}])
 permitReadback=true
 expect(await processPrivacyNoticeDelivery(transaction,actor,incident,notice.id,provider,cipher)).toMatchObject({status:'verified'})
 expect(sends).toBe(2) // Provider-before-ledger recovery reads the original receipt and never resends.
 const terminal=await tenant('ops-admin',tx=>preparePrivacyNotice(asRlsTx(tx),actor,incident,{...recipient,content}))
 await tenant('delegator',tx=>changePrivacyNotice(asRlsTx(tx),{organizationId:f.org,userId:'delegator'},incident,terminal.id,{action:'approve'}))
 await f.db.exec("CREATE FUNCTION fixture_refuse_delivery_audit() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'CONTROLLED_AUDIT_REFUSAL';END;$$;CREATE TRIGGER fixture_refuse_delivery_audit BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION fixture_refuse_delivery_audit()")
 try { await expect(transaction(tx=>queuePrivacyNotice(tx,actor,incident,terminal.id,content,cipher))).rejects.toThrow('CONTROLLED_AUDIT_REFUSAL') }
 finally { await f.db.exec('DROP TRIGGER fixture_refuse_delivery_audit ON audit_logs;DROP FUNCTION fixture_refuse_delivery_audit()') }
 expect((await f.db.query('SELECT notice_id FROM ue_privacy_notice_deliveries WHERE notice_id=$1',[terminal.id])).rows).toEqual([])
 await transaction(tx=>queuePrivacyNotice(tx,actor,incident,terminal.id,content,cipher))
 permitReadback=false
 for(let attempt=0;attempt<3;attempt++)expect(await processPrivacyNoticeDelivery(transaction,actor,incident,terminal.id,provider,cipher)).toMatchObject({status:'unconfirmed'})
 expect((await f.db.query('SELECT status,attempts FROM ue_privacy_notice_deliveries WHERE notice_id=$1',[terminal.id])).rows).toEqual([{status:'failed',attempts:3}])
 const sendsBeforeReadback=sends
 await expect(processPrivacyNoticeDelivery(transaction,actor,incident,terminal.id,provider,cipher)).rejects.toThrow('LEASE_OR_BUDGET_UNAVAILABLE')
 permitReadback=true
 expect(await reconcilePrivacyNoticeDelivery(transaction,actor,incident,terminal.id,provider)).toMatchObject({status:'verified'})
 expect(sends).toBe(sendsBeforeReadback)
 // Historical retention-age prerequisites only: the fresh notification/approval/recovery journey above used the real
 // PostgreSQL clock and kernel. This synthetic historical tuple establishes no historical authorization or provider claim.
 const historical={...(readBack as PrivacyProviderReceipt),deliveredAt:'2020-01-01T00:00:00.000Z'}
 historical.signature=sign(null,Buffer.from(privacyReceiptTranscript(historical)),keys.privateKey).toString('base64')
 await f.seed(async()=>{
  await f.db.query("UPDATE ue_privacy_incident_notices SET prepared_at='2019-01-01',approved_at='2019-01-02' WHERE id=$1",[terminal.id])
  await f.db.query("UPDATE ue_governance_instrument_versions SET authored_at='2019-01-01',approved_at='2019-01-02' WHERE id=$1",[adoptedPlan.versionId])
  await f.db.query('UPDATE ue_privacy_notice_deliveries SET provider_receipt=$2::jsonb WHERE notice_id=$1',[terminal.id,JSON.stringify(historical)])
 })
 const revoked=await tenant('ops-admin',tx=>preparePrivacyNotice(asRlsTx(tx),actor,incident,{...recipient,content}))
 await tenant('delegator',tx=>changePrivacyNotice(asRlsTx(tx),{organizationId:f.org,userId:'delegator'},incident,revoked.id,{action:'approve'}))
 await transaction(tx=>queuePrivacyNotice(tx,actor,incident,revoked.id,content,cipher))
 await transaction(tx=>revokePrivacyNoticeDelivery(tx,actor,incident,revoked.id))
 await expect(processPrivacyNoticeDelivery(transaction,actor,incident,revoked.id,provider,cipher)).rejects.toThrow('LEASE_OR_BUDGET_UNAVAILABLE')
 await expect(reconcilePrivacyNoticeDelivery(transaction,actor,incident,revoked.id,provider)).rejects.toThrow('TERMINAL_READBACK_ADMISSION_REQUIRED')
 await tenant('ops-admin',tx=>changePrivacyNotice(asRlsTx(tx),actor,incident,revoked.id,{action:'fail',reason:'Synthetic intent revoked before any provider action'}))
 const adoptPolicy=async(key:string,content:unknown)=>{
  const version=await tenant('ops-admin',tx=>appendInstrumentVersion(tx,deps,{organizationId:f.org,authorUserId:actor.userId,kind:'policy',key,content,approval:'kernel',namedApproverIds:['delegator']},entry=>appendCanonicalAuditLog(asRlsTx(tx),entry).then(()=>undefined)))
  await tenant('delegator',tx=>recordApprovalDecision(tx,deps,{organizationId:f.org,approvalRequestId:version.approvalRequestId!,approverUserId:'delegator',decision:'approved'}))
  await tenant('ops-admin',tx=>approveInstrumentVersion(tx,deps,{organizationId:f.org,actorUserId:actor.userId,kind:'policy',key,versionId:version.versionId,approval:'kernel'},entry=>appendCanonicalAuditLog(asRlsTx(tx),entry).then(()=>undefined)))
  return version
 }
 const retentionPolicy=await adoptPolicy('retention',{schema:'ue.retention.v1',basis:'Synthetic independently approved class retention obligations',classes:Object.fromEntries(DATA_CLASSES.map(c=>[c.id,{retainDays:c.floorDays??1}]))})
 const inventory=await adoptPolicy(INFORMATION_INVENTORY_KEY,{schema:'ue.information-inventory.v1',organizationId:f.org,basis:'Synthetic accountable institutional information inventory',controllerReference:'Synthetic accountable controller',classes:DATA_CLASSES.map(c=>({dataClass:c.id,purposes:['Synthetic retained institutional purpose'],retentionBasis:'Synthetic independently approved retention obligation',copies:[{copyId:randomUUID(),systemId:'source-database',locatorReference:'catalogue:'+c.id,kind:'primary',classification:'restricted',custody:'institution',obligationReference:'Synthetic retained institutional obligation',evidenceReference:'Synthetic declared primary evidence',evidenceSha256:'a'.repeat(64)},{copyId:randomUUID(),systemId:'source-backup',locatorReference:'backup:'+c.id,kind:'backup',classification:'restricted',custody:'processor',obligationReference:'Synthetic backup aging obligation',evidenceReference:'Synthetic declared backup evidence',evidenceSha256:'b'.repeat(64)}]}))})
 const catalogue=await readInstitutionCatalogue(f.db),obligationId=randomUUID()
 await adoptPolicy(retentionObligationKey(obligationId),{schema:'ue.retention-obligation.v1',state:'active',organizationId:f.org,obligationId,
  retentionPolicy:{versionId:retentionPolicy.versionId,contentSha256:retentionPolicy.contentSha256},informationInventory:{versionId:inventory.versionId,contentSha256:inventory.contentSha256},catalogueSha256:catalogue.catalogueSha256,
  purpose:'Synthetic governed preservation and exact verified-notice payload expiry',validFrom:'2020-01-01T00:00:00.000Z',expiresAt:'2099-01-01T00:00:00.000Z',classes:DATA_CLASSES.map(c=>({dataClass:c.id,retainDays:c.floorDays??1,decision:c.id==='communication'?'expire_verified_notice_payloads':'retain',basis:'Synthetic continued lawful institutional retention basis',reviewAt:'2099-01-01T00:00:00.000Z'})),
  relations:catalogue.relations.map(r=>({relation:r.relation,shapeSha256:r.shapeSha256,dataClass:RETENTION_SOURCE_CLASSES[r.relation]??'governance_shared',retentionBasis:'Synthetic explicit retained source classification'})),noticeIds:[notice.id,terminal.id]})
 const hold=(await tenant('ops-admin',tx=>tx.query<{id:string}>("INSERT INTO ue_legal_holds(organization_id,data_classes,resource_ids,reason,legal_authority,placed_by) VALUES($1,ARRAY['communication'],ARRAY[$2::uuid],'Synthetic exact notice preservation','Synthetic accountable authority','ops-admin') RETURNING id",[f.org,terminal.id]))).rows[0]
 await expect(tenant('ops-admin',tx=>tx.query("UPDATE ue_privacy_notice_deliveries SET payload_ciphertext='expired:privacy-notice-v1',payload_expired_at=clock_timestamp(),payload_expired_by='ops-admin' WHERE notice_id=$1",[terminal.id]))).rejects.toThrow('PRIVACY_DELIVERY_EXPIRY_REFUSED')
 const operationId=randomUUID(),heldReceipt=await tenant('ops-admin',tx=>executeRetentionObligation(asRlsTx(tx),actor,obligationId,{operationId,relationOffset:0}))
 expect(heldReceipt).toMatchObject({expiredVerifiedNoticePayloads:0,dispositionComplete:false,cryptographicErasure:false})
 expect(heldReceipt.noticeReadback).toContainEqual(expect.objectContaining({notice_id:terminal.id,held:true,payload_expired:false}))
 expect(heldReceipt.sourceReadback.copies).toHaveLength(16)
 expect(await tenant('ops-admin',tx=>executeRetentionObligation(asRlsTx(tx),actor,obligationId,{operationId,relationOffset:0}))).toMatchObject({replayed:true,expiredVerifiedNoticePayloads:0})
 await tenant('delegator',tx=>tx.query("UPDATE ue_legal_holds SET released_by='delegator',released_at=clock_timestamp(),release_reason='Synthetic independent preservation release' WHERE id=$1",[hold.id]))
 await f.db.exec("CREATE FUNCTION fixture_refuse_retention_audit() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'CONTROLLED_RETENTION_AUDIT_REFUSAL';END;$$;CREATE TRIGGER fixture_refuse_retention_audit BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION fixture_refuse_retention_audit()")
 try {await expect(tenant('ops-admin',tx=>executeRetentionObligation(asRlsTx(tx),actor,obligationId,{operationId:randomUUID(),relationOffset:0}))).rejects.toThrow('CONTROLLED_RETENTION_AUDIT_REFUSAL')}
 finally {await f.db.exec('DROP TRIGGER fixture_refuse_retention_audit ON audit_logs;DROP FUNCTION fixture_refuse_retention_audit()')}
 expect((await f.db.query('SELECT payload_expired_at FROM ue_privacy_notice_deliveries WHERE notice_id=$1',[terminal.id])).rows).toEqual([{payload_expired_at:null}])
 const disposed=await tenant('ops-admin',tx=>executeRetentionObligation(asRlsTx(tx),actor,obligationId,{operationId:randomUUID(),relationOffset:0}))
 expect(disposed).toMatchObject({expiredVerifiedNoticePayloads:1,dispositionComplete:false})
 expect(disposed.noticeReadback).toContainEqual(expect.objectContaining({notice_id:notice.id,payload_expired:false})) // young primary retained
 expect((await f.db.query('SELECT payload_ciphertext,provider_receipt FROM ue_privacy_notice_deliveries WHERE notice_id=$1',[terminal.id])).rows[0]).toMatchObject({payload_ciphertext:'expired:privacy-notice-v1',provider_receipt:expect.any(Object)})
 await expect(tenant(f.member,tx=>retentionObligationReadback(asRlsTx(tx),{organizationId:f.org,userId:f.member},obligationId))).rejects.toThrow()
 expect((await tenant(f.member,tx=>tx.query("SELECT details FROM audit_logs WHERE action='retention.obligation.executed'"))).rows).toEqual([])
 await f.db.exec('CREATE TABLE fixture_unclassified_retention(id uuid)')
 try {await expect(tenant('ops-admin',tx=>retentionObligationReadback(asRlsTx(tx),actor,obligationId))).rejects.toThrow('EXACT_CATALOGUE_REQUIRED')}
 finally {await f.db.exec('DROP TABLE fixture_unclassified_retention')}
 await adoptPolicy('retention',{schema:'ue.retention.v1',basis:'Synthetic superseding longer institutional communication retention',classes:Object.fromEntries(DATA_CLASSES.map(c=>[c.id,{retainDays:c.id==='communication'?20000:c.floorDays??1}]))})
 await expect(tenant('ops-admin',tx=>retentionObligationReadback(asRlsTx(tx),actor,obligationId))).rejects.toThrow('CURRENT_POLICY_AND_INVENTORY_REQUIRED')
 await expect(tenant('ops-admin',tx=>tx.query("UPDATE ue_privacy_notice_deliveries SET payload_ciphertext='expired:privacy-notice-v1',payload_expired_at=clock_timestamp(),payload_expired_by='ops-admin' WHERE notice_id=$1",[notice.id]))).rejects.toThrow('PRIVACY_DELIVERY_EXPIRY_REFUSED')
 await expect(tenant(f.member,tx=>queuePrivacyNotice(tx,{organizationId:f.org,userId:f.member},incident,notice.id,content,cipher))).rejects.toThrow()
 const view=await tenant('ops-admin',tx=>listPrivacyNotices(asRlsTx(tx),actor,incident))
 expect(view.assessment?.instrumentVersionId).toBe(version.versionId)
 expect(view.notices.find(row=>row.id===notice.id)?.state).toBe('delivered')
 expect(await tenant('ops-admin',tx=>privacyNoticesResolved(asRlsTx(tx),f.org,incident))).toBe(true)
 await f.db.exec(`CREATE POLICY fixture_hide_current_assessment ON ue_governance_instrument_versions AS RESTRICTIVE FOR SELECT TO union_eyes_runtime USING(id<>'${version.versionId}'::uuid)`)
 try{
  const hidden=await tenant('ops-admin',tx=>listPrivacyNotices(asRlsTx(tx),actor,incident))
  expect(hidden.assessment).toBeNull()
  expect(await tenant('ops-admin',tx=>privacyNoticesResolved(asRlsTx(tx),f.org,incident))).toBe(false)
  await expect(tenant('ops-admin',tx=>preparePrivacyNotice(asRlsTx(tx),actor,incident,{...recipient,content:'Synthetic attempt must not fall back to the earlier adopted recipient inventory.'}))).rejects.toThrow('privacy_review_required')
  await expect(tenant('ops-admin',tx=>changeOperationalIncident(asRlsTx(tx),actor,incident,{action:'close',expectedVersion:current.version,evidence:'Synthetic closure attempt must refuse a hidden current assessment'}))).rejects.toThrow('privacy_notices_unresolved')
  expect((await f.db.query<{status:string;version:number}>('SELECT status,version FROM ue_operational_incidents WHERE id=$1',[incident])).rows).toEqual([{status:'remediated',version:current.version}])
 }finally{await f.db.exec('DROP POLICY fixture_hide_current_assessment ON ue_governance_instrument_versions')}
 const closed=await tenant('ops-admin',tx=>changeOperationalIncident(asRlsTx(tx),actor,incident,{action:'close',expectedVersion:current.version,evidence:'Synthetic fully reconciled internal closure; external notification not established'}))
 expect(closed).toMatchObject({status:'closed',externalNotificationDispatched:false,legalDeadlineCalculated:false})
 expect((await f.db.query<{assessment_version_id:string}>('SELECT assessment_version_id::text FROM ue_privacy_incident_notices WHERE id=$1',[notice.id])).rows[0].assessment_version_id).toBe(version.versionId)
 expect((await f.db.query('SELECT id FROM ue_governance_instrument_versions WHERE id=ANY($1::uuid[])',[ [predecessor.versionId,version.versionId] ])).rows).toHaveLength(2)
 expect((await tenant(f.member,tx=>tx.query("SELECT details FROM audit_logs WHERE resource_type='ue_operational_incidents' AND resource_id=$1",[incident]))).rows).toEqual([])
})

it('executes exact critical2 primary redaction across directory, cases, documents and ordinary messages while preserving protected originals and coupled history',async()=>{
 const actor={organizationId:f.org,userId:'ops-admin'},deps={memberships:membershipSourceViaDefiner}
 await f.db.query("INSERT INTO user_management.users(user_id,email,email_verified,is_active,lifecycle_state) VALUES('primary-reviewer','primary-reviewer@example.invalid',true,true,'active')")
 await f.db.query("INSERT INTO user_management.organization_users VALUES('primary-reviewer',$1,'president',true)",[f.org])
 await f.db.query("INSERT INTO user_management.user_sessions(user_id,organization_id,session_token_hash,is_active,expires_at) VALUES('primary-reviewer',$1,$2,true,now()+interval '1 hour')",[f.org,createHash('sha256').update(token('primary-reviewer')).digest('hex')])
 const adopt=async(key:string,content:unknown,named=['delegator'])=>{
  const v=await tenant('ops-admin',tx=>appendInstrumentVersion(tx,deps,{organizationId:f.org,authorUserId:actor.userId,kind:'policy',key,content,approval:'kernel',namedApproverIds:named},entry=>appendCanonicalAuditLog(asRlsTx(tx),entry).then(()=>undefined)))
  for(const approver of named)await tenant(approver,tx=>recordApprovalDecision(tx,deps,{organizationId:f.org,approvalRequestId:v.approvalRequestId!,approverUserId:approver,decision:'approved'}))
  await tenant('ops-admin',tx=>approveInstrumentVersion(tx,deps,{organizationId:f.org,actorUserId:actor.userId,kind:'policy',key,versionId:v.versionId,approval:'kernel'},entry=>appendCanonicalAuditLog(asRlsTx(tx),entry).then(()=>undefined)))
  return v
 }
 const ids={member:randomUUID(),activeMember:randomUUID(),claim:randomUUID(),claimPublic:randomUUID(),young:randomUUID(),grievance:randomUUID(),document:randomUUID(),protectedDocument:randomUUID(),thread:randomUUID(),message:randomUUID(),heldMessage:randomUUID(),search:randomUUID()}
 const searchCopyId=randomUUID()
 // Historical source-age geometry only. Actor/session/kernel adoption, redaction, RLS, holds, receipt and canonical audit are real source.
 await f.seed(async()=>{
  for(const [id,status]of [[ids.member,'retired'],[ids.activeMember,'active']])await f.db.query("INSERT INTO organization_members(id,organization_id,user_id,status,deleted_at,name,email,phone,department,location,position,updated_at) VALUES($1,$2,$3,$4,'2019-01-01','Synthetic former personal name','private@example.invalid','secret-phone','secret-department','secret-location','secret-position','2019-01-01')",[id,f.org,'business-only:'+id,status])
  for(const [id,publicId,clock]of [[ids.claim,ids.claimPublic,'2019-01-01'],[ids.young,randomUUID(),new Date().toISOString()]])await f.db.query("INSERT INTO claims(id,claim_id,organization_id,member_id,status,closed_at,description,location,desired_outcome,witness_details,previous_report_details,ai_analysis,voice_transcriptions,updated_at,claim_amount,metadata) VALUES($1,$2,$3,'retained-subject-identity','closed',$4,'secret-claim-narrative','secret-location','secret-outcome','secret-witness','secret-report','{\"secret\":\"analysis\"}','[\"secret transcript\"]',$4,1200,'{\"retained\":\"proof-and-provenance\"}')",[id,publicId,f.org,clock])
  await f.db.query("INSERT INTO grievances(id,organization_id,status,closed_at,description,background,desired_outcome,updated_at,has_legal_implications,is_confidential) VALUES($1,$2,'closed','2019-01-01','secret-grievance','secret-background','secret-outcome','2019-01-01',false,false)",[ids.grievance,f.org])
  for(const [id,type]of [[ids.document,'ordinary'],[ids.protectedDocument,'member_submission']])await f.db.query("INSERT INTO documents VALUES($1,$2,$3,'archived','secret-extracted-text','secret-description','2019-01-01','2019-01-01','2019-01-01',NULL)",[id,f.org,type])
  await f.db.query("INSERT INTO message_threads VALUES($1,$2,'Immutable retained subject','retained-member',NULL,'closed',true,'general','2019-01-01','2019-01-01')",[ids.thread,f.org])
  for(const id of [ids.message,ids.heldMessage])await f.db.query("INSERT INTO messages VALUES($1,$2,'retained-sender','text','secret-message','https://objects.example.invalid/retained-copy','secret-file','100','secret-metadata','2019-01-01','2019-01-01')",[id,ids.thread])
  await f.db.query("INSERT INTO message_thread_lifecycle(organization_id,thread_id,action,created_at,acted_by,acted_via) VALUES($1,$2,'close','2019-01-01','ops-admin','current_assignee'),($1,$2,'archive','2019-01-01','ops-admin','current_assignee')",[f.org,ids.thread])
  await f.db.query("INSERT INTO message_retention_policies(organization_id,retention_days) VALUES($1,1)",[f.org])
  await f.db.query("INSERT INTO knowledge_base VALUES($1,$2,'secret-search-title','secret-search-content','secret-search-summary','https://retained.example.invalid/copy','[\"secret tag\"]','[\"secret key\"]',true,'case',$3,1,'2019-01-01','2019-01-01')",[ids.search,f.org,ids.claimPublic])
 })
 const hold=(await tenant('ops-admin',tx=>tx.query<{id:string}>("INSERT INTO ue_legal_holds(organization_id,data_classes,resource_ids,reason,legal_authority,placed_by) VALUES($1,ARRAY['communication'],ARRAY[$2::uuid],'Synthetic message content preservation','Synthetic proper authority','ops-admin') RETURNING id",[f.org,ids.heldMessage]))).rows[0]
 const policy=await adopt('retention',{schema:'ue.retention.v1',basis:'Synthetic current primary-field retention periods independently adopted',classes:Object.fromEntries(DATA_CLASSES.map(c=>[c.id,{retainDays:c.floorDays??1}]))})
 const inventory=await adopt(INFORMATION_INVENTORY_KEY,{schema:'ue.information-inventory.v1',organizationId:f.org,basis:'Synthetic complete class and retained-copy review',controllerReference:'Synthetic accountable institution',classes:DATA_CLASSES.map(c=>({dataClass:c.id,purposes:['Synthetic independently approved retention purpose'],retentionBasis:'Synthetic retained identity/history and object-copy obligations',copies:[{copyId:randomUUID(),systemId:'source-database',locatorReference:'primary:'+c.id,kind:'primary',classification:'restricted',custody:'institution',obligationReference:'Retained source identity and original obligations',evidenceReference:'Synthetic declared copy evidence',evidenceSha256:'a'.repeat(64)},...(c.id==='case_file'?[{copyId:searchCopyId,systemId:'union-eyes-postgres',locatorReference:'knowledge-base:'+ids.search,kind:'search',classification:'restricted',custody:'institution',obligationReference:'Governed exact derivative copy disposition',evidenceReference:'Synthetic exact source search copy',evidenceSha256:'b'.repeat(64)}]:[])]}))})
 const targets:Array<{relation:'organization_members'|'claims'|'grievances'|'documents'|'messages';resourceId:string}>=[]
 for(const [relation,resources]of [['organization_members',[ids.member,ids.activeMember]],['claims',[ids.claim,ids.young]],['grievances',[ids.grievance]],['documents',[ids.document,ids.protectedDocument]],['messages',[ids.message,ids.heldMessage]]] as const)for(const resourceId of resources)targets.push({relation,resourceId})
 const primaryTargets=[]
 for(const target of targets){const source=(await f.db.query<{sha:string}>(`SELECT encode(sha256(convert_to(to_jsonb(s)::text,'UTF8')),'hex') AS sha FROM public.${target.relation} s WHERE id=$1`,[target.resourceId])).rows[0];primaryTargets.push({...target,sourceSha256:source.sha,effect:'redact_content'})}
 const searchHash=(await f.db.query<{sha:string}>("SELECT encode(sha256(convert_to(to_jsonb(s)::text,'UTF8')),'hex') AS sha FROM knowledge_base s WHERE id=$1",[ids.search])).rows[0].sha
 const catalogue=await readInstitutionCatalogue(f.db),obligationId=randomUUID(),content={schema:'ue.retention-obligation.v1',state:'active',organizationId:f.org,obligationId,
  retentionPolicy:{versionId:policy.versionId,contentSha256:policy.contentSha256},informationInventory:{versionId:inventory.versionId,contentSha256:inventory.contentSha256},catalogueSha256:catalogue.catalogueSha256,
  purpose:'Synthetic exact approved bounded primary-field disposition preserving mandatory history',validFrom:'2020-01-01T00:00:00.000Z',expiresAt:'2099-01-01T00:00:00.000Z',classes:DATA_CLASSES.map(c=>({dataClass:c.id,retainDays:c.floorDays??1,decision:['member_record','case_file','document','communication'].includes(c.id)?'redact_primary_content':'retain',basis:'Synthetic retained identity and immutable record obligations',reviewAt:'2099-01-01T00:00:00.000Z'})),
  relations:catalogue.relations.map(r=>({relation:r.relation,shapeSha256:r.shapeSha256,dataClass:RETENTION_SOURCE_CLASSES[r.relation]??'governance_shared',retentionBasis:'Synthetic complete exact source classification'})),noticeIds:[],primaryTargets,
  copyTargets:[{adapter:'knowledge_base_case_search_v1',copyId:searchCopyId,systemId:'union-eyes-postgres',kind:'search',custody:'institution',dataClass:'case_file',relation:'knowledge_base',resourceId:ids.search,sourceRelation:'claims',sourceResourceId:ids.claimPublic,version:1,sourceSha256:searchHash,effect:'redact_content'}]}
 await expect(adopt(retentionObligationKey(obligationId),content)).rejects.toThrow('RETENTION_PRIMARY_CRITICAL_INDEPENDENT_APPROVAL_REQUIRED')
 const version=await adopt(retentionObligationKey(obligationId),content,['delegator','primary-reviewer'])
 const originalDocumentAnchor=(await f.db.query<{anchor:string}>('SELECT greatest(deleted_at,updated_at,uploaded_at)::text AS anchor FROM documents WHERE id=$1',[ids.document])).rows[0].anchor
 await expect(tenant(f.member,tx=>tx.query('SELECT public.ue_retention_primary_dispose($1,$2,$3,$4,$5,$6)',[f.org,version.versionId,version.contentSha256,randomUUID(),'organization_members',ids.member]))).rejects.toThrow('CURRENT_CRITICAL_AUTHORITY_REQUIRED')
 await expect(tenant('ops-admin',tx=>tx.query('SELECT public.ue_retention_primary_dispose($1,$2,$3,$4,$5,$6)',[f.org,version.versionId,version.contentSha256,randomUUID(),'organization_members',ids.member]))).rejects.toThrow('MANDATORY_CANONICAL_AUDIT_REQUIRED')
 expect((await f.db.query('SELECT name FROM organization_members WHERE id=$1',[ids.member])).rows[0]).toEqual({name:'Synthetic former personal name'})
 await f.db.query("UPDATE user_management.organization_users SET is_active=false WHERE organization_id=$1 AND user_id='primary-reviewer'",[f.org])
 try{await expect(tenant('ops-admin',tx=>executeRetentionObligation(asRlsTx(tx),actor,obligationId,{operationId:randomUUID(),relationOffset:0}))).rejects.toThrow('CURRENT_CRITICAL_QUORUM_REQUIRED')}
 finally{await f.db.query("UPDATE user_management.organization_users SET is_active=true WHERE organization_id=$1 AND user_id='primary-reviewer'",[f.org])}
 await tenant('ops-admin',tx=>tx.query("UPDATE organization_members SET phone='changed-after-adoption' WHERE id=$1",[ids.member]))
 try{await expect(tenant('ops-admin',tx=>executeRetentionObligation(asRlsTx(tx),actor,obligationId,{operationId:randomUUID(),relationOffset:0}))).rejects.toThrow('PRIMARY_RETENTION_SOURCE_CHANGED')}
 finally{await tenant('ops-admin',tx=>tx.query("UPDATE organization_members SET phone='secret-phone' WHERE id=$1",[ids.member]))}
 await expect(tenant('ops-admin',tx=>tx.query("UPDATE messages SET content='arbitrary overwrite' WHERE id=$1",[ids.message]))).rejects.toThrow('permission denied')
 await expect(tenant('ops-admin',tx=>tx.query("UPDATE documents SET content_text='arbitrary overwrite' WHERE id=$1",[ids.protectedDocument]))).rejects.toThrow('MEMBER_SUBMISSION_ORIGINAL_RETAINED')
 const operationId=randomUUID(),result=await tenant('ops-admin',tx=>executeRetentionObligation(asRlsTx(tx),actor,obligationId,{operationId,relationOffset:0}))
 expect(result.primaryEffects).toHaveLength(10)
 for(const resource of [ids.member,ids.claim,ids.grievance,ids.document,ids.message,ids.search])expect(result.primaryEffects).toContainEqual(expect.objectContaining({resource_id:resource,outcome:'redacted'}))
 for(const [resource,outcome]of [[ids.activeMember,'active'],[ids.young,'not_due'],[ids.protectedDocument,'retained_protected'],[ids.heldMessage,'held']])expect(result.primaryEffects).toContainEqual(expect.objectContaining({resource_id:resource,outcome}))
 expect(JSON.stringify(result.primaryEffects)).not.toContain('secret-')
 expect((await f.db.query('SELECT name,user_id FROM organization_members WHERE id=$1',[ids.member])).rows[0]).toMatchObject({name:PRIMARY_REDACTION_MARKER,user_id:'business-only:'+ids.member})
 expect((await f.db.query('SELECT claim_id,member_id,description,claim_amount::text,metadata FROM claims WHERE id=$1',[ids.claim])).rows[0]).toEqual({claim_id:ids.claimPublic,member_id:'retained-subject-identity',description:PRIMARY_REDACTION_MARKER,claim_amount:'1200',metadata:{retained:'proof-and-provenance'}})
 expect((await f.db.query('SELECT content_text FROM documents WHERE id=$1',[ids.protectedDocument])).rows[0]).toEqual({content_text:'secret-extracted-text'})
 const anchor=(await tenant('ops-admin',tx=>tx.query<{anchor:string}>('SELECT public.ue_retention_primary_document_anchor($1,$2,$3,$4)::text AS anchor',[f.org,version.versionId,version.contentSha256,ids.document]))).rows[0].anchor
 expect(new Date(anchor).toISOString()).toBe(new Date(originalDocumentAnchor).toISOString())
 await tenant('ops-admin',async tx=>{await tx.exec('SAVEPOINT changed_document_anchor');await tx.query('UPDATE documents SET deleted_at=clock_timestamp() WHERE id=$1',[ids.document]);expect((await tx.query('SELECT public.ue_retention_primary_document_anchor($1,$2,$3,$4) AS anchor',[f.org,version.versionId,version.contentSha256,ids.document])).rows).toEqual([{anchor:null}]);await tx.exec('ROLLBACK TO SAVEPOINT changed_document_anchor')})
 expect((await f.db.query('SELECT content FROM messages WHERE id=$1',[ids.heldMessage])).rows[0]).toEqual({content:'secret-message'})
 expect((await f.db.query('SELECT subject FROM message_threads WHERE id=$1',[ids.thread])).rows[0]).toEqual({subject:'Immutable retained subject'})
 expect((await f.db.query('SELECT source_id,source_type,version,is_active,content FROM knowledge_base WHERE id=$1',[ids.search])).rows[0]).toEqual({source_id:ids.claimPublic,source_type:'case',version:1,is_active:false,content:'[retention:search-copy-redacted:v1]'})
 expect((await f.db.query('SELECT count(*)::int n FROM message_thread_lifecycle WHERE thread_id=$1',[ids.thread])).rows[0]).toEqual({n:2})
 await expect(f.db.query('DELETE FROM message_thread_lifecycle WHERE thread_id=$1',[ids.thread])).rejects.toThrow('append-only')
 await expect(tenant('ops-admin',tx=>tx.query("UPDATE organization_members SET name='rehydrate content' WHERE id=$1",[ids.member]))).rejects.toThrow('GOVERNED_CONTENT_REQUIRED')
 const replay=await tenant('ops-admin',tx=>executeRetentionObligation(asRlsTx(tx),actor,obligationId,{operationId,relationOffset:0}));expect(replay.replayed).toBe(true)
 expect((await f.db.query('SELECT count(*)::int n FROM ue_retention_primary_dispositions WHERE operation_id=$1',[operationId])).rows[0]).toEqual({n:10})
 expect((await tenant(f.member,tx=>tx.query('SELECT id FROM ue_retention_primary_dispositions WHERE operation_id=$1',[operationId]))).rows).toEqual([])
 await expect(tenant('ops-admin',tx=>tx.query('DELETE FROM ue_retention_primary_dispositions WHERE operation_id=$1',[operationId]))).rejects.toThrow('permission denied')
 await tenant('delegator',tx=>tx.query("UPDATE ue_legal_holds SET released_by='delegator',released_at=clock_timestamp(),release_reason='Synthetic independently released hold' WHERE id=$1",[hold.id]))
})

it('runs immutable new-upload custody and committed exact-version provider disposition through the same current critical2 kernel and audit source',async()=>{
 const {runDocumentProviderCopyJourney}=await import('../__tests__/document-copy-journey')
 await runDocumentProviderCopyJourney(f,tenant)
})

it('reconciles exact completed primary disposition through the closed exit fragment and refuses pending, stale, foreign and newly held sources',async()=>{
 const actor={organizationId:f.org,userId:'ops-admin'},deps={memberships:membershipSourceViaDefiner},programme=randomUUID(),document=randomUUID()
 // Actual A kernel, source receipt, full-row replay and holds. Only the B
 // classification-current port is controlled here; B's real prebound authority
 // and termination remain covered by the separate institutional journey.
 await f.db.exec(compileExitPortabilityPrivacySql())
 await f.db.exec(`CREATE TABLE ue_tenant_exit_closure_capabilities(id uuid DEFAULT gen_random_uuid(),organization_id uuid,programme_id uuid,operation_id uuid,actor_user_id text,nonce_sha256 text,mint_xid text,expires_at timestamptz,closure_version_id uuid,closure_sha256 text,outcome jsonb,consumed_at timestamptz);
 CREATE TABLE ue_tenant_exit_source_freezes(organization_id uuid PRIMARY KEY,programme_id uuid,created_at timestamptz DEFAULT clock_timestamp(),relations text[] DEFAULT ARRAY['documents']::text[]);
 ALTER TABLE ue_tenant_exit_source_freezes OWNER TO ue_v2_owner;ALTER TABLE ue_tenant_exit_source_freezes ENABLE ROW LEVEL SECURITY;ALTER TABLE ue_tenant_exit_source_freezes FORCE ROW LEVEL SECURITY;
 GRANT USAGE ON SCHEMA public,user_management TO nzila_auth_exit_closure_executor;GRANT SELECT ON ue_tenant_exit_source_freezes TO nzila_auth_exit_closure_executor;
 CREATE POLICY fixture_exit_disposition_freeze ON ue_tenant_exit_source_freezes TO nzila_auth_exit_closure_executor USING(organization_id::text=current_setting('ue.exit_closure_org',true));
 CREATE FUNCTION public.ue_exit_classification_current(row_org uuid,classification uuid,excluded_actor text) RETURNS boolean LANGUAGE sql AS $$SELECT true$$;
 GRANT EXECUTE ON FUNCTION public.ue_exit_classification_current(uuid,uuid,text) TO nzila_auth_exit_closure_executor;
 GRANT EXECUTE ON FUNCTION public.ue_case_domain_row_current(xid) TO nzila_auth_exit_closure_executor;
 CREATE FUNCTION public.fixture_exit_disposition_reader(row_org uuid,programme uuid,obligation jsonb) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $fixture$
 DECLARE plan record;receipt jsonb;${EXIT_DISPOSITION_DECLARE_SQL} BEGIN
 PERFORM set_config('ue.exit_closure_org',row_org::text,true);PERFORM set_config('ue.exit_closure_programme',programme::text,true);
 SELECT id,content,content_sha256,approved_at,authored_by,approved_by,approval_request_id INTO plan FROM public.ue_governance_instrument_versions WHERE organization_id=row_org AND id=(obligation->>'closureVersionId')::uuid;
 ${EXIT_DISPOSITION_SETTLEMENT_SQL}
 RETURN receipt;END;$fixture$;
 ALTER FUNCTION public.fixture_exit_disposition_reader(uuid,uuid,jsonb) OWNER TO nzila_auth_exit_closure_executor;REVOKE ALL ON FUNCTION public.fixture_exit_disposition_reader(uuid,uuid,jsonb) FROM PUBLIC;GRANT EXECUTE ON FUNCTION public.fixture_exit_disposition_reader(uuid,uuid,jsonb) TO union_eyes_runtime;
 GRANT SELECT(id,organization_id,instrument_kind,instrument_key,version,content,content_sha256,approved_at,authored_by,approved_by,approval_request_id) ON public.ue_governance_instrument_versions TO nzila_auth_exit_closure_executor;
 GRANT SELECT(organization_id,approval_request_id,approver_user_id,authority_line_user_id) ON public.ue_authority_approval_decisions TO nzila_auth_exit_closure_executor;CREATE POLICY fixture_exit_disposition_votes ON public.ue_authority_approval_decisions TO nzila_auth_exit_closure_executor USING(organization_id::text=current_setting('ue.exit_closure_org',true) AND approval_request_id=ANY(coalesce(NULLIF(current_setting('ue.exit_closure_requests',true),''),'{}')::uuid[]));
 CREATE POLICY fixture_exit_disposition_plans ON public.ue_governance_instrument_versions TO nzila_auth_exit_closure_executor USING(organization_id::text=current_setting('ue.exit_closure_org',true));`)
 await f.seed(()=>f.db.query("INSERT INTO documents(id,organization_id,document_type,status,content_text,description,created_at,updated_at,uploaded_at) VALUES($1,$2,'ordinary','archived','Synthetic eligible primary text','Synthetic eligible description','2019-01-01','2019-01-01','2019-01-01')",[document,f.org]))
 const adopt=async(key:string,content:unknown,named=['delegator','primary-reviewer'])=>{
  const v=await tenant('ops-admin',tx=>appendInstrumentVersion(tx,deps,{organizationId:f.org,authorUserId:actor.userId,kind:'policy',key,content,approval:'kernel',namedApproverIds:named},entry=>appendCanonicalAuditLog(asRlsTx(tx),entry).then(()=>undefined)))
  for(const approver of named)await tenant(approver,tx=>recordApprovalDecision(tx,deps,{organizationId:f.org,approvalRequestId:v.approvalRequestId!,approverUserId:approver,decision:'approved'}))
  await tenant('ops-admin',tx=>approveInstrumentVersion(tx,deps,{organizationId:f.org,actorUserId:actor.userId,kind:'policy',key,versionId:v.versionId,approval:'kernel'},entry=>appendCanonicalAuditLog(asRlsTx(tx),entry).then(()=>undefined)))
  return v
 }
 const inventory=(await tenant('ops-admin',tx=>readInstrumentHistory(tx,{organizationId:f.org,kind:'policy',key:INFORMATION_INVENTORY_KEY}))).current!
 const policy=await adopt('retention',{schema:'ue.retention.v1',basis:'Synthetic current exact closure disposition retention policy',classes:Object.fromEntries(DATA_CLASSES.map(c=>[c.id,{retainDays:c.floorDays??1}]))},['delegator'])
 const catalogue=await readInstitutionCatalogue(f.db),now=Date.now()
 const classification=await adopt('exit-portability.'+programme,{schema:'ue.exit-institution-classification.v1',state:'active',organizationId:f.org,programmeId:programme,capturePrincipalId:actor.userId,purpose:'institutional_successor',recipientId:'synthetic-recipient',destinationId:'synthetic-destination',transferOperationId:randomUUID(),recipientEncryption:{algorithm:'RSA-OAEP-256',sha256:'a'.repeat(64)},informationInventory:{versionId:inventory.id,contentSha256:inventory.contentSha256},catalogueSha256:catalogue.catalogueSha256,validFrom:now-1000,expiresAt:now+3600000,documents:[],relations:catalogue.relations.map(r=>({relation:r.relation,shapeSha256:r.shapeSha256,dataClass:RETENTION_SOURCE_CLASSES[r.relation]??'governance_shared',disposition:'retained',authorityReference:'Synthetic independent exact institution retention classification',organizationColumn:null,keyColumn:null,columns:r.columns.map(c=>({column:c.name,handling:'withhold'}))})),sourceInstrument:'Synthetic exact classification; controlled classification-current port, not native institution authority'})
 const sourceSha=(await f.db.query<{sha:string}>("SELECT encode(sha256(convert_to(to_jsonb(d)::text,'UTF8')),'hex') sha FROM documents d WHERE id=$1",[document])).rows[0].sha
 const id=randomUUID(),plan={schema:'ue.retention-obligation.v1',state:'active',organizationId:f.org,obligationId:id,retentionPolicy:{versionId:policy.versionId,contentSha256:policy.contentSha256},informationInventory:{versionId:inventory.id,contentSha256:inventory.contentSha256},catalogueSha256:catalogue.catalogueSha256,exitScope:{programmeId:programme,classificationVersionId:classification.versionId,classificationSha256:classification.contentSha256},purpose:'Synthetic exact primary disposition settlement without estate erasure',validFrom:new Date(now-1000).toISOString(),expiresAt:new Date(now+3600000).toISOString(),classes:DATA_CLASSES.map(c=>({dataClass:c.id,retainDays:c.floorDays??1,decision:c.id==='document'?'redact_primary_content':'retain',basis:'Synthetic independently reviewed retained source obligations',reviewAt:new Date(now+3600000).toISOString()})),relations:catalogue.relations.map(r=>({relation:r.relation,shapeSha256:r.shapeSha256,dataClass:RETENTION_SOURCE_CLASSES[r.relation]??'governance_shared',retentionBasis:'Synthetic complete exact physical source classification'})),noticeIds:[],primaryTargets:[{relation:'documents',resourceId:document,sourceSha256:sourceSha,effect:'redact_content'}],copyTargets:[]}
 const version=await adopt(retentionObligationKey(id),plan),operation=randomUUID()
 const input={recordId:id,authority:{versionId:version.versionId,contentSha256:version.contentSha256}}
 const read=(value:unknown=input,org=f.org)=>tenant('ops-admin',tx=>tx.query<{receipt:Record<string,unknown>}>('SELECT public.fixture_exit_disposition_reader($1,$2,$3::jsonb) receipt',[org,programme,JSON.stringify(value)]))
 await expect(read()).rejects.toThrow('COMMITTED_PRIMARY_DISPOSITION_REQUIRED')
 await tenant('ops-admin',tx=>executeRetentionObligation(asRlsTx(tx),actor,id,{operationId:operation,relationOffset:0}))
 await f.db.query('INSERT INTO ue_tenant_exit_source_freezes(organization_id,programme_id) VALUES($1,$2)',[f.org,programme])
 const receipt=(await read()).rows[0].receipt
 expect(receipt).toMatchObject({exactTargetsReconciled:true,automatedProviderAbsenceVerified:false,disposalPerformedDuringClosure:false,wholePopulationVerified:false,effects:[expect.objectContaining({resourceId:document,outcome:'redacted'})]})
 expect((await read()).rows[0].receipt).toEqual(receipt)
 expect((await f.db.query('SELECT count(*)::int n FROM ue_retention_primary_dispositions WHERE operation_id=$1',[operation])).rows).toEqual([{n:1}])
 await expect(read({...input,authority:{...input.authority,contentSha256:'f'.repeat(64)}})).rejects.toThrow('CURRENT_DISPOSITION_AUTHORITY_REQUIRED')
 await expect(read(input,randomUUID())).rejects.toThrow('CURRENT_DISPOSITION_AUTHORITY_REQUIRED')
 await tenant('ops-admin',async tx=>{
  await tx.exec('SAVEPOINT stale_exit_disposition');await tx.query('UPDATE documents SET deleted_at=clock_timestamp() WHERE id=$1',[document])
  await expect(tx.query('SELECT public.fixture_exit_disposition_reader($1,$2,$3::jsonb)',[f.org,programme,JSON.stringify(input)])).rejects.toThrow('PRIMARY_RETENTION_RECEIPT_CONFLICT')
  await tx.exec('ROLLBACK TO SAVEPOINT stale_exit_disposition')
 })
 const hold=(await tenant('ops-admin',tx=>tx.query<{id:string}>("INSERT INTO ue_legal_holds(organization_id,data_classes,resource_ids,reason,legal_authority,placed_by) VALUES($1,ARRAY['document'],ARRAY[$2::uuid],'Synthetic newly applicable preservation','Synthetic independent preservation authority','ops-admin') RETURNING id",[f.org,document]))).rows[0]
 try{await expect(read()).rejects.toThrow('DISPOSITION_HELD_OR_SOURCE_CHANGED')}finally{await tenant('delegator',tx=>tx.query("UPDATE ue_legal_holds SET released_by='delegator',released_at=clock_timestamp(),release_reason='Synthetic independent release after source refusal proof' WHERE id=$1",[hold.id]))}
 expect((await read()).rows[0].receipt).toEqual(receipt)
 // Real B invocation/residual functions over a controlled capability-mint
 // fixture, joined to the real A receipt above. Full B mint/transfer/counts
 // authority is separately exercised by institution-journey, not this fixture.
 const closure=await adopt('exit-closure-plan.'+programme,{schema:'ue.exit-closure-plan.v1',state:'active',organizationId:f.org,programmeId:programme,initiatedBy:actor.userId,exportManifestSha256:'a'.repeat(64),informationInventory:{versionId:inventory.id,contentSha256:inventory.contentSha256},transfer:{operationId:randomUUID(),enrollmentVersionId:randomUUID(),recipientId:'synthetic-recipient',destinationId:'synthetic-destination',objectSetSha256:'b'.repeat(64)},effectiveAt:now-1000,expiresAt:now+3600000,organizationOnly:true,globalAccountTermination:false,retainedRecordsDeletionAuthorized:false,accessSurfaces:EXIT_ACCESS_SURFACES.map(surface=>({surface,organizationId:f.org,handling:'terminate',residualObligationId:null,sourceInstrument:'Synthetic organization-only closed source-reader fixture'})),residualObligations:[{obligationId:randomUUID(),kind:'disposition',recordId:id,authority:input.authority,responsiblePrincipalId:'ops-admin',handling:'settle_before_termination',reviewAt:now+3600000}],sourceInstrument:'Synthetic independently adopted source settlement; controlled B mint fixture, not served acceptance'})
 const extract=(source:string,name:string)=>{const start=source.indexOf('CREATE FUNCTION public.'+name+'('),end=source.indexOf('ALTER FUNCTION public.'+name+'(',start);if(start<0||end<start)throw Error('Actual B source function missing');return source.slice(start,end)}
 await f.db.exec(`
 ALTER TABLE ue_tenant_exit_closure_capabilities OWNER TO ue_v2_owner;ALTER TABLE ue_tenant_exit_closure_capabilities ENABLE ROW LEVEL SECURITY;ALTER TABLE ue_tenant_exit_closure_capabilities FORCE ROW LEVEL SECURITY;
 GRANT SELECT,UPDATE ON ue_tenant_exit_closure_capabilities TO nzila_auth_exit_closure_executor;CREATE POLICY fixture_exact_capability ON ue_tenant_exit_closure_capabilities TO nzila_auth_exit_closure_executor USING(organization_id::text=current_setting('app.current_org_id',true));
 GRANT SELECT(id,organization_id,released_at,data_classes,resource_ids) ON ue_legal_holds TO nzila_auth_exit_closure_executor;CREATE POLICY fixture_cached_hold_scope ON ue_legal_holds TO nzila_auth_exit_closure_executor USING(organization_id::text=current_setting('ue.exit_closure_org',true));
 ${extract(compileExitClosureExecutionSql(),'ue_exit_closure_invocation_valid')}
 ALTER FUNCTION public.ue_exit_closure_invocation_valid(uuid,uuid,uuid,uuid,boolean) OWNER TO nzila_auth_exit_closure_executor;REVOKE ALL ON FUNCTION public.ue_exit_closure_invocation_valid(uuid,uuid,uuid,uuid,boolean) FROM PUBLIC;
 ${extract(compileExitClosureFinalizationSql(),'ue_exit_residual_settlements')}
 ALTER FUNCTION public.ue_exit_residual_settlements(uuid,uuid,uuid,uuid) OWNER TO nzila_auth_exit_closure_executor;REVOKE ALL ON FUNCTION public.ue_exit_residual_settlements(uuid,uuid,uuid,uuid) FROM PUBLIC;GRANT EXECUTE ON FUNCTION public.ue_exit_residual_settlements(uuid,uuid,uuid,uuid) TO union_eyes_runtime;`)
 const cachedOperation=randomUUID(),nonce=randomUUID()
 await tenant('ops-admin',async tx=>{
  // Test-only owner mint; production runtime has no capability writer.
  await tx.exec('SET LOCAL ROLE ue_v2_owner')
  await tx.query("INSERT INTO ue_tenant_exit_closure_capabilities(organization_id,programme_id,operation_id,actor_user_id,nonce_sha256,mint_xid,expires_at,closure_version_id,closure_sha256) VALUES($1,$2,$3,'ops-admin',encode(sha256(convert_to($4::text,'UTF8')),'hex'),pg_current_xact_id()::text,clock_timestamp()+interval '5 minutes',$5,$6)",[f.org,programme,cachedOperation,nonce,closure.versionId,closure.contentSha256])
  await tx.exec('SET LOCAL ROLE union_eyes_runtime')
  const reread=()=>tx.query<{receipts:unknown[]}>('SELECT public.ue_exit_residual_settlements($1,$2,$3,$4) receipts',[f.org,programme,cachedOperation,nonce])
  const first=(await reread()).rows[0].receipts
  expect(first).toEqual([expect.objectContaining({kind:'disposition',sourceVerified:true,receipt})])
  await tx.exec('SAVEPOINT forged_cache')
  await expect(tx.query("UPDATE ue_tenant_exit_closure_capabilities SET outcome='{}'")).rejects.toThrow('permission denied')
  await tx.exec('ROLLBACK TO SAVEPOINT forged_cache')
  await tx.exec('SAVEPOINT same_transaction_hold')
  await tx.query("INSERT INTO ue_legal_holds(organization_id,data_classes,resource_ids,reason,legal_authority,placed_by) VALUES($1,ARRAY['document'],ARRAY[$2::uuid],'Synthetic hold after source cache','Synthetic preservation authority','ops-admin')",[f.org,document])
  await expect(reread()).rejects.toThrow('DISPOSITION_HELD_OR_SOURCE_CHANGED')
  await tx.exec('ROLLBACK TO SAVEPOINT same_transaction_hold')
  await tx.exec('SET LOCAL ROLE ue_v2_owner')
  await tx.query("UPDATE ue_tenant_exit_closure_capabilities SET consumed_at=clock_timestamp(),outcome=outcome||jsonb_build_object('allAccessEnded',true) WHERE operation_id=$1",[cachedOperation])
  await tx.exec('RESET ROLE')
  await tx.query("UPDATE user_management.organization_users SET is_active=false WHERE organization_id=$1 AND user_id='ops-admin'",[f.org])
  await tx.exec('SET LOCAL ROLE union_eyes_runtime')
  expect((await reread()).rows[0].receipts).toEqual(first)
  await tx.exec('RESET ROLE');await tx.query("UPDATE user_management.organization_users SET is_active=true WHERE organization_id=$1 AND user_id='ops-admin'",[f.org]);await tx.exec('SET LOCAL ROLE union_eyes_runtime')
 })
 await expect(tenant('ops-admin',tx=>tx.query('SELECT public.ue_exit_residual_settlements($1,$2,$3,$4)',[f.org,programme,cachedOperation,nonce]))).rejects.toThrow('PREBOUND_INVOCATION_REQUIRED')
 // Documentary provider claims use real C custody/source material and real
 // independent policy adoption. These synthetic declarations are NOT genuine
 // provider evidence, and the receipt must explicitly preserve that boundary.
 const bound=(await f.db.query<{document_id:string;version_id:string;custody_id:string;intake_id:string;source_sha:string;custody_sha:string;receipt:Record<string,unknown>}>(`SELECT b.document_id,b.version_id,b.custody_id,b.intake_id,encode(sha256(convert_to(to_jsonb(v)::text,'UTF8')),'hex') source_sha,encode(sha256(convert_to(to_jsonb(c)::text,'UTF8')),'hex') custody_sha,c.receipt FROM ue_document_copy_bindings b JOIN document_versions v ON v.id=b.version_id JOIN ue_document_copy_custody c ON c.id=b.custody_id WHERE b.organization_id=$1 LIMIT 1`,[f.org])).rows[0]
 const providerCopy=(inventory.content as {classes:{dataClass:string;copies:{copyId:string;systemId:string}[]}[]}).classes.find(c=>c.dataClass==='document')!.copies.find(c=>c.systemId==='union-eyes-document-blob')!
 // Historical age geometry for this owned disposable source only.
 await f.seed(()=>f.db.query("UPDATE documents SET updated_at='2019-01-01',uploaded_at='2019-01-01',deleted_at=NULL WHERE id=$1",[bound.document_id]))
 const providerObligation=randomUUID(),providerTarget={adapter:'azure_document_version_v1',copyId:providerCopy.copyId,systemId:providerCopy.systemId,kind:'provider',custody:'institution',dataClass:'document',relation:'document_versions',resourceId:bound.version_id,documentId:bound.document_id,custodyReceiptId:bound.custody_id,sourceSha256:bound.source_sha,custodySha256:bound.custody_sha,anchorBasis:'current_document_retention',effect:'delete_owned_version'}
 const providerVersion=await adopt(retentionObligationKey(providerObligation),{...plan,obligationId:providerObligation,primaryTargets:[],copyTargets:[providerTarget],classes:plan.classes.map(c=>({...c,decision:c.dataClass==='document'?'dispose_owned_copies':c.decision}))})
 const closeBase=(await tenant('ops-admin',tx=>readInstrumentHistory(tx,{organizationId:f.org,kind:'policy',key:'exit-closure-plan.'+programme}))).current!.content as Record<string,unknown>
 const providerResidual={obligationId:randomUUID(),kind:'disposition',recordId:providerObligation,authority:{versionId:providerVersion.versionId,contentSha256:providerVersion.contentSha256},responsiblePrincipalId:'ops-admin',handling:'settle_before_termination',reviewAt:now+3600000}
 const readProvider=(closureVersionId:string)=>read({...providerResidual,closureVersionId})
 const without=await adopt('exit-closure-plan.'+programme,{...closeBase,residualObligations:[providerResidual],providerDispositionAttestations:[]})
 await tenant('ops-admin',tx=>appendCanonicalAuditLog(asRlsTx(tx),{organizationId:f.org,userId:actor.userId,action:'retention.copy.completed',resourceType:'ue_governance_instrument_versions',resourceId:providerVersion.versionId,details:{operationId:randomUUID(),resourceId:bound.version_id,copyId:providerCopy.copyId,outcome:'absence_verified',providerVerification:'absence_verified',fixture:'Forged audit metadata must not confer provider truth'}}))
 await expect(readProvider(without.versionId)).rejects.toThrow('INDEPENDENT_EXTERNAL_DISPOSITION_ATTESTATION_REQUIRED')
 const attestedAt=new Date().toISOString(),evidenceSha='d'.repeat(64)
 const external={retentionObligationId:providerObligation,retentionPlanVersionId:providerVersion.versionId,retentionPlanSha256:providerVersion.contentSha256,copyId:providerCopy.copyId,resourceId:bound.version_id,documentId:bound.document_id,custodyReceiptId:bound.custody_id,sourceSha256:bound.source_sha,custodySha256:bound.custody_sha,providerReceipt:bound.receipt,outcome:'exact_version_absent',attestorPrincipalId:'synthetic-external-witness',attestorAuthorityReference:'Synthetic external authority declaration; no genuine external attestation',evidence:{kind:'external_immutable_document',reference:'synthetic:external-documentary-receipt',versionId:'synthetic.receipt.v1',contentSha256:evidenceSha},providerEvidenceReference:'synthetic:external-provider-receipt',providerEvidenceSha256:evidenceSha,priorOperationId:randomUUID(),observedAt:attestedAt,expiresAt:new Date(now+1800000).toISOString(),verification:'external_attestation_for_independent_review'}
 const declare=async(attestation:unknown)=>adopt('exit-closure-plan.'+programme,{...closeBase,residualObligations:[providerResidual],providerDispositionAttestations:[attestation]})
 const declared=await declare(external),documentary=(await readProvider(declared.versionId)).rows[0].receipt
 expect(documentary).toMatchObject({automatedProviderAbsenceVerified:false,disposalPerformedDuringClosure:false,effects:[expect.objectContaining({outcome:'externally_attested_version_absent',verification:'independently_adopted_external_attestation',automatedProviderAbsenceVerified:false,externalEvidenceIndependentlyFetched:false})]})
 for(const changed of [{...external,providerReceipt:{...bound.receipt,versionId:'wrong.exact.version'}},{...external,attestorPrincipalId:actor.userId},{...external,attestorPrincipalId:'primary-reviewer'}]){
  const invalid=await declare(changed);await expect(readProvider(invalid.versionId)).rejects.toThrow('INDEPENDENT_EXTERNAL_DISPOSITION_ATTESTATION_REQUIRED')
 }
 const valid=await declare(external)
 const held=(await tenant('ops-admin',tx=>tx.query<{id:string}>("INSERT INTO ue_legal_holds(organization_id,data_classes,resource_ids,reason,legal_authority,placed_by) VALUES($1,ARRAY['document'],ARRAY[$2::uuid],'Synthetic held provider copy','Synthetic preservation authority','ops-admin') RETURNING id",[f.org,bound.document_id]))).rows[0]
 try{await expect(readProvider(valid.versionId)).rejects.toThrow('DISPOSITION_HELD_OR_SOURCE_CHANGED')}finally{await tenant('delegator',tx=>tx.query("UPDATE ue_legal_holds SET released_by='delegator',released_at=clock_timestamp(),release_reason='Synthetic independent release after provider claim refusal' WHERE id=$1",[held.id]))}
 expect((await readProvider(valid.versionId)).rows[0].receipt).toMatchObject({automatedProviderAbsenceVerified:false})
 const expires=Date.now()+5000,short=await declare({...external,expiresAt:new Date(expires).toISOString()}),providerCachedOperation=randomUUID(),providerNonce=randomUUID()
 await tenant('ops-admin',async tx=>{
  await tx.exec('SET LOCAL ROLE ue_v2_owner')
  await tx.query("INSERT INTO ue_tenant_exit_closure_capabilities(organization_id,programme_id,operation_id,actor_user_id,nonce_sha256,mint_xid,expires_at,closure_version_id,closure_sha256) VALUES($1,$2,$3,'ops-admin',encode(sha256(convert_to($4::text,'UTF8')),'hex'),pg_current_xact_id()::text,clock_timestamp()+interval '5 minutes',$5,$6)",[f.org,programme,providerCachedOperation,providerNonce,short.versionId,short.contentSha256])
  await tx.exec('SET LOCAL ROLE union_eyes_runtime')
  const reread=()=>tx.query<{receipts:unknown[]}>('SELECT public.ue_exit_residual_settlements($1,$2,$3,$4) receipts',[f.org,programme,providerCachedOperation,providerNonce])
  const first=(await reread()).rows[0].receipts
  expect(first).toEqual([expect.objectContaining({kind:'disposition',receipt:expect.objectContaining({automatedProviderAbsenceVerified:false})})])
  await tx.exec('SAVEPOINT cached_intake_hold')
  await tx.query("INSERT INTO ue_legal_holds(organization_id,data_classes,resource_ids,reason,legal_authority,placed_by) VALUES($1,ARRAY['document'],ARRAY[$2::uuid],'Synthetic hold on exact intake alias after cache','Synthetic preservation authority','ops-admin')",[f.org,bound.intake_id])
  await expect(reread()).rejects.toThrow('DISPOSITION_HELD_OR_SOURCE_CHANGED');await tx.exec('ROLLBACK TO SAVEPOINT cached_intake_hold')
  await tx.exec('SET LOCAL ROLE ue_v2_owner');await tx.query('UPDATE ue_tenant_exit_closure_capabilities SET consumed_at=clock_timestamp() WHERE operation_id=$1',[providerCachedOperation])
  await tx.exec('RESET ROLE');await tx.query("UPDATE user_management.organization_users SET is_active=false WHERE organization_id=$1 AND user_id='ops-admin'",[f.org]);await tx.exec('SET LOCAL ROLE union_eyes_runtime')
  expect((await reread()).rows[0].receipts).toEqual(first)
  while(Date.now()<=expires+25)await new Promise(resolve=>setTimeout(resolve,50))
  await tx.exec('SAVEPOINT expired_external_attestation');await expect(reread()).rejects.toThrow('ATTESTATION_EXPIRED');await tx.exec('ROLLBACK TO SAVEPOINT expired_external_attestation')
  await tx.exec('RESET ROLE');await tx.query("UPDATE user_management.organization_users SET is_active=true WHERE organization_id=$1 AND user_id='ops-admin'",[f.org]);await tx.exec('SET LOCAL ROLE union_eyes_runtime')
 })


},60000)
