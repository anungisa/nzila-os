/** Controlled source fixture for the actual reader SQL, not native/canonical installation proof. */
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { compileCaseDecisionJsonSql } from './case-decision-json-source'
import { compileDecisionProofRecoveryAuthoritySql, PROOF_RECOVERY_AUTHORITY_CATALOG_QUERY, PROOF_RECOVERY_READER_COLUMNS,
  decisionProofRecoveryAuthorityViolations } from './decision-proof-recovery-authority'

let db: PGlite
const org='10000000-0000-4000-8000-000000000001', decision='10000000-0000-4000-8000-000000000002', claim='10000000-0000-4000-8000-000000000003'
const mandate='10000000-0000-4000-8000-000000000004', recovery='10000000-0000-4000-8000-000000000005', policy='10000000-0000-4000-8000-000000000006'
const policyApproval='10000000-0000-4000-8000-000000000007', recoveryApproval='10000000-0000-4000-8000-000000000008'
const actor='synthetic-reviewer', reviewers=['synthetic-executive-a','synthetic-executive-b']
const textFields=new Set(['actor_id','principal_user_id','accepted_by','granted_by','authored_by','approved_by','proposed_by','subject_author_id','approver_user_id','authority_line_user_id','lifted_by'])
const integerFields=new Set(['base_generation','generation','attempt_budget','required_approvals','version'])
const columnType=(name:string)=>textFields.has(name)?'text':name==='scope'||name==='content'?'jsonb':name==='powers'||name==='named_approver_ids'?'text[]':integerFields.has(name)?'integer':name.endsWith('_at')?'timestamptz':name==='requires_acceptance'?'boolean':name==='id'||name.endsWith('_id')?'uuid':'text'
const run=async<T>(role:'union_eyes_runtime'|'union_eyes_system',user:string,work:(tx:import('@electric-sql/pglite').Transaction)=>Promise<T>)=>db.transaction(async tx=>{
  await tx.exec(`SET LOCAL ROLE ${role}`)
  await tx.query(`SELECT set_config('app.current_user_id',$1,true),set_config('app.current_org_id',$2,true),
    set_config('test.verified_actor',$1,true),set_config('test.verified_org',$2,true),set_config('ue.proof_recovery_request','prior-scope',true)`,[user,org])
  return work(tx)
})
const live=(tx:import('@electric-sql/pglite').Transaction)=>tx.query<{allowed:boolean}>('SELECT public.ue_decision_proof_recovery_live($1) AS allowed',[recovery])
beforeEach(async()=>{
  db=new PGlite()
  await db.exec(`CREATE ROLE ue_v2_owner NOLOGIN; CREATE ROLE union_eyes_runtime NOLOGIN; CREATE ROLE union_eyes_system NOLOGIN;
    CREATE ROLE nzila_auth_org_authority_reader NOLOGIN NOINHERIT; CREATE SCHEMA user_management;
    GRANT USAGE ON SCHEMA public,user_management TO union_eyes_runtime,union_eyes_system,nzila_auth_org_authority_reader;
    CREATE TABLE user_management.users(user_id text,is_active boolean,lifecycle_state text);
    CREATE TABLE user_management.organization_users(user_id text,organization_id uuid,role text,is_active boolean);
    ALTER TABLE user_management.users ENABLE ROW LEVEL SECURITY; ALTER TABLE user_management.users FORCE ROW LEVEL SECURITY;
    ALTER TABLE user_management.organization_users ENABLE ROW LEVEL SECURITY; ALTER TABLE user_management.organization_users FORCE ROW LEVEL SECURITY;
    GRANT SELECT(user_id,is_active,lifecycle_state) ON user_management.users TO nzila_auth_org_authority_reader;
    GRANT SELECT(user_id,organization_id,role,is_active) ON user_management.organization_users TO nzila_auth_org_authority_reader;
    CREATE POLICY self_reader ON user_management.users FOR SELECT TO nzila_auth_org_authority_reader USING(user_id=current_setting('app.current_user_id',true));
    CREATE POLICY self_reader ON user_management.organization_users FOR SELECT TO nzila_auth_org_authority_reader
      USING(user_id=current_setting('app.current_user_id',true) AND organization_id::text=current_setting('app.current_org_id',true));
    CREATE FUNCTION user_management.auth_business_org_authorized(row_org uuid,capacities text[]) RETURNS boolean LANGUAGE SQL AS $$
      SELECT row_org::text=current_setting('test.verified_org',true) AND current_setting('app.current_user_id',true)=current_setting('test.verified_actor',true) $$;`)
  for(const [table,columns]of Object.entries(PROOF_RECOVERY_READER_COLUMNS)) await db.exec(`CREATE TABLE public.${table}(${columns.map(c=>`${c} ${columnType(c)}`).join(',')});
    ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY; ALTER TABLE public.${table} FORCE ROW LEVEL SECURITY;`)
  await db.exec('GRANT CREATE ON SCHEMA public TO ue_v2_owner')
  await db.exec(compileCaseDecisionJsonSql())
  await db.exec(compileDecisionProofRecoveryAuthoritySql())
  for(const user of [actor,...reviewers]) {
    await db.query("INSERT INTO user_management.users VALUES($1,true,'active')",[user])
    await db.query('INSERT INTO user_management.organization_users VALUES($1,$2,$3,true)',[user,org,user===actor?'member':'president'])
  }
  await db.query(`INSERT INTO ue_authority_mandates(id,organization_id,principal_user_id,kind,powers,scope,source_instrument,granted_by,status,effective_at,expires_at,requires_acceptance)
    VALUES($1,$2,$3,'governance_review',ARRAY['recover_proof'],$4,'Synthetic adopted recovery policy','independent-issuer','active',now()-interval '1 day',now()+interval '1 day',true)`,[mandate,org,actor,JSON.stringify({resourceIds:[decision]})])
  await db.query("INSERT INTO ue_authority_acceptances VALUES($1,'mandate',$2,$3,now()-interval '1 hour')",[org,mandate,actor])
})
afterEach(async()=>{await db?.close()})

it('has exact closed owner/function attributes/ACLs and refuses broad PUBLIC execution drift',async()=>{
  expect(decisionProofRecoveryAuthorityViolations((await db.query(PROOF_RECOVERY_AUTHORITY_CATALOG_QUERY)).rows)).toEqual([])
  await db.exec('GRANT EXECUTE ON FUNCTION public.ue_decision_proof_recovery_live(uuid) TO PUBLIC')
  expect(decisionProofRecoveryAuthorityViolations((await db.query(PROOF_RECOVERY_AUTHORITY_CATALOG_QUERY)).rows).length).toBeGreaterThan(0)
})
it('refuses a role membership that would let an ordinary caller assume the reader identity',async()=>{
  await db.exec('GRANT nzila_auth_org_authority_reader TO union_eyes_runtime')
  expect(decisionProofRecoveryAuthorityViolations((await db.query(PROOF_RECOVERY_AUTHORITY_CATALOG_QUERY)).rows).length).toBeGreaterThan(0)
})
it('admits a verified actor with actual accepted scoped mandate and denies a forged actor/session',async()=>{
  const call=(tx:import('@electric-sql/pglite').Transaction,user=actor)=>tx.query<{allowed:boolean}>('SELECT public.ue_decision_proof_recovery_actor($1,$2,$3,$4) AS allowed',[org,decision,claim,user])
  expect((await run('union_eyes_runtime',actor,tx=>call(tx))).rows[0].allowed).toBe(true)
  expect((await run('union_eyes_runtime','outsider',tx=>call(tx))).rows[0].allowed).toBe(false)
  expect((await run('union_eyes_runtime',actor,async tx=>{await tx.query("SELECT set_config('test.verified_org','foreign',true)");return call(tx)})).rows[0].allowed).toBe(false)
  await db.exec("UPDATE ue_authority_mandates SET status='revoked',revoked_at=now()")
  expect((await run('union_eyes_runtime',actor,tx=>call(tx))).rows[0].allowed).toBe(false)
})
async function seedRecovery(){
  const content={schema:'ue.proof-recovery-policy.v1',organizationId:org,allowedFailureClasses:['transient_provider'],maxRecoveryGenerations:2,maxAttemptsPerRecovery:3,authorizationMinutes:60,approverIds:reviewers}
  const digest=(await db.query<{hash:string}>("SELECT encode(sha256(convert_to(public.ue_case_decision_compact_json_v1($1::jsonb),'UTF8')),'hex') AS hash",[JSON.stringify(content)])).rows[0].hash
  await db.query(`INSERT INTO ue_governance_instrument_versions VALUES($1,$2,'policy','proof-recovery',1,$3,$4,'policy-author',$5,now()-interval '1 hour',$6)`,[policy,org,JSON.stringify(content),digest,reviewers[0],policyApproval])
  await db.query(`INSERT INTO ue_authority_approval_requests(id,organization_id,subject_type,subject_id,status,risk_class,required_approvals,named_approver_ids,proposed_by,subject_author_id)
    VALUES($1,$2,'instrument_version',$3,'satisfied','medium',1,$4,'policy-author','policy-author'),
    ($5,$2,'decision_proof_recovery',$6,'satisfied','critical',2,$4,$7,$7)`,[policyApproval,org,policy,reviewers,recoveryApproval,recovery,actor])
  await db.query(`INSERT INTO ue_authority_approval_decisions(organization_id,approval_request_id,decision,approver_user_id,authority_line_user_id)
    VALUES($1,$2,'approved',$3,$3),($1,$4,'approved',$3,$3),($1,$4,'approved',$5,$5)`,[org,policyApproval,reviewers[0],recoveryApproval,reviewers[1]])
  await db.query("INSERT INTO ue_decision_proof_obligations VALUES($1,$2,$3,$4,'quarantined')",[decision,org,claim,'a'.repeat(64)])
  await db.query(`INSERT INTO ue_decision_proof_recovery_requests VALUES($1,$2,$3,$4,$5,0,NULL,'PROVIDER_OBJECT_UNAVAILABLE_RETRY_EXHAUSTED',
    'transient_provider','provider_restored',$6,$7,$8,$9,$10,now()-interval '1 minute',now()+interval '30 minutes','resettle','opaque-evidence-reference')`,
  [recovery,org,decision,claim,'a'.repeat(64),actor,mandate,policy,digest,recoveryApproval])
  await db.query("INSERT INTO ue_decision_proof_recovery_attempts VALUES($1,$2,$3,$4,$5,1,3,'pending','resettle')",[recovery,org,decision,claim,'a'.repeat(64)])
}
it('revalidates actual retained policy/approvals/actor for worker execution and restores outer identity',async()=>{
  await seedRecovery()
  expect((await run('union_eyes_system','worker-context',live)).rows[0].allowed).toBe(true)
  await db.exec("UPDATE ue_decision_proof_recovery_attempts SET status='processing'")
  expect((await run('union_eyes_system','worker-context',live)).rows[0].allowed).toBe(true)
  const settings=await run('union_eyes_system','worker-context',async tx=>{await live(tx);return tx.query<{actor:string;scope:string}>("SELECT current_setting('app.current_user_id',true) AS actor,current_setting('ue.proof_recovery_request',true) AS scope")})
  expect(settings.rows[0]).toEqual({actor:'worker-context',scope:'prior-scope'})
  await db.query('UPDATE user_management.organization_users SET is_active=false WHERE user_id=$1',[reviewers[1]])
  expect((await run('union_eyes_system','worker-context',live)).rows[0].allowed).toBe(false)
})
it.each([
  "UPDATE ue_decision_proof_recovery_requests SET expires_at=now()-interval '1 second'",
  "UPDATE ue_authority_approval_decisions SET delegation_id='10000000-0000-4000-8000-000000000099' WHERE approval_request_id='"+recoveryApproval+"' AND approver_user_id='"+reviewers[1]+"'",
  "UPDATE ue_authority_approval_decisions SET authority_line_user_id='"+reviewers[0]+"' WHERE approver_user_id='"+reviewers[1]+"'",
  "UPDATE ue_authority_approval_requests SET status='open' WHERE id='"+recoveryApproval+"'",
  "UPDATE ue_governance_instrument_versions SET content_sha256=repeat('b',64)",
])('refuses expired, delegated, duplicated-line, stale or changed recovery evidence: %s',async mutation=>{
  await seedRecovery(); await db.exec(mutation)
  expect((await run('union_eyes_system','worker-context',live)).rows[0].allowed).toBe(false)
})
it('does not authorize an earlier generation after a successor exists',async()=>{
  await seedRecovery()
  await db.query("INSERT INTO ue_decision_proof_recovery_attempts VALUES($1,$2,$3,$4,$5,2,3,'pending','resettle')",
    ['10000000-0000-4000-8000-000000000099',org,decision,claim,'a'.repeat(64)])
  expect((await run('union_eyes_system','worker-context',live)).rows[0].allowed).toBe(false)
})
it('refuses an unknown exhausted failure in resettle mode even if its current policy names that class',async()=>{
  await seedRecovery()
  await db.exec(`UPDATE ue_governance_instrument_versions SET content=jsonb_set(content,'{allowedFailureClasses}','["unknown_exhausted"]');
    UPDATE ue_governance_instrument_versions SET content_sha256=encode(sha256(convert_to(public.ue_case_decision_compact_json_v1(content),'UTF8')),'hex');
    UPDATE ue_decision_proof_recovery_requests SET failure_class='unknown_exhausted',policy_sha256=(SELECT content_sha256 FROM ue_governance_instrument_versions);`)
  expect((await run('union_eyes_system','worker-context',live)).rows[0].allowed).toBe(false)
})
it('refuses runtime impersonation, revoked actor authority and changed immutable source after admission',async()=>{
  await seedRecovery()
  expect((await run('union_eyes_runtime',actor,live)).rows[0].allowed).toBe(true)
  expect((await run('union_eyes_runtime','outsider',live)).rows[0].allowed).toBe(false)
  await db.exec("UPDATE ue_decision_proof_obligations SET envelope_sha256=repeat('b',64)")
  expect((await run('union_eyes_system','worker-context',live)).rows[0].allowed).toBe(false)
  await db.exec("UPDATE ue_decision_proof_obligations SET envelope_sha256=repeat('a',64); UPDATE ue_authority_mandates SET status='revoked',revoked_at=now()")
  expect((await run('union_eyes_system','worker-context',live)).rows[0].allowed).toBe(false)
})
