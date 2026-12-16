import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { caseDomainFixture } from '../__tests__/case-primary-domain-testkit'
import { currentCanonicalAlertTableSql } from '../__tests__/operational-source-policy-testkit'
import { compileExternalReadRolePreparationSql, compileExternalReadRoleFinalizationSql } from '@/lib/external-resource-read/source'
import { OPERATIONAL_PREAUTH_SQL, compileOperationalDiagnosticsSql } from './operational-controls-authority'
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
  f = await caseDomainFixture(false)
  // Focused canonical fixture: actual auth/case and0109/0080 operational SQL. Alert DDL is prerequisite geometry only;
  // this suite makes no whole-plan, alert-programme, native or provider admission claim.
  await f.db.exec('CREATE TABLE organizations(id uuid PRIMARY KEY);ALTER TABLE organizations OWNER TO ue_v2_owner')
  await f.db.query('INSERT INTO organizations VALUES($1)', [f.org])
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
  await f.db.exec(`ALTER TABLE ue_privacy_incident_notices ENABLE ROW LEVEL SECURITY;ALTER TABLE ue_privacy_incident_notices FORCE ROW LEVEL SECURITY;
    GRANT SELECT,INSERT,UPDATE ON ue_privacy_incident_notices TO union_eyes_runtime;
    CREATE POLICY synthetic_notice_org ON ue_privacy_incident_notices TO union_eyes_runtime
      USING(organization_id::text=current_setting('app.current_org_id',true)) WITH CHECK(organization_id::text=current_setting('app.current_org_id',true));`)
  await f.db.query('INSERT INTO organizations VALUES($1)', [foreign])
  // Synthetic already-reviewed parent records; actual auth SQL, parent authority, and notice guards remain installed.
  await f.seed(async () => {
    for (const [id, org, kind] of [[incident, f.org, 'privacy'], [foreignIncident, foreign, 'privacy'], [operationalIncident, f.org, 'operational']])
      await f.db.query(`INSERT INTO ue_operational_incidents(id,organization_id,kind,summary,severity,owner_user_id,created_by,client_request_id,request_hash,privacy_review)
        VALUES($1,$2,$3,'Synthetic controlled incident','medium','ops-admin','ops-admin',$4,repeat('a',64),$5::jsonb)`,
      [id, org, kind, randomUUID(), kind === 'privacy' ? JSON.stringify({ reviewerUserId: 'ops-admin', decision: 'notification_required', applicableLaw: 'Synthetic assessment', evidence: 'Synthetic retained review evidence' }) : null])
  })
  const acl = async () => (await f.db.query(`SELECT c.relname,c.relacl::text FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname IN('ue_privacy_incident_notices','ue_operational_incidents','ue_authority_approval_requests') ORDER BY c.relname`)).rows
  const before = await acl()
  await f.db.exec(compilePrivacyNoticeParentAuthoritySql())
  expect(await acl()).toEqual(before)
}, 60_000)
afterAll(async () => f?.db.close())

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
