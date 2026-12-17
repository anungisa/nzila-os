import { compileInstrumentApprovalInstallationSql } from './instrument-approval-authority'
import { compilePrivacyAssessmentCurrentSql, PRIVACY_ASSESSMENT_CURRENT_CATALOG_QUERY, privacyAssessmentCurrentViolations, PRIVACY_ASSESSMENT_CURRENT_POLICY } from './privacy-assessment-current-authority'
/** Owned synthetic canonical-session/kernel component. Native connections/contention/provider/browser remain separate. */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll,beforeAll,expect,it,vi } from 'vitest'
import { freshDb,kit,canonicalAuditFixtureSession } from '../__tests__/authority-kernel-testkit'
import { ORG,ORG_B,U } from '../__tests__/authority-kernel-harness'
import { appendInstrumentVersion,approveInstrumentVersion,instrumentContentHash,readInstrumentHistory } from '../../lib/authority/store/governance-instruments'
import { issueDelegation,acceptInstrument,revokeDelegationGoverned } from '../../lib/authority/store/lifecycle'
import { recordApprovalDecision } from '../../lib/authority/store/mutations'
import { asRlsTx } from '../../lib/authority/store/audit'
import type { SqlExecutor } from '../../lib/authority/store/executor'
import { appendCanonicalAuditLog } from '../../lib/audit/canonical-audit-chain'
import { compilePrivateGovernanceAuthoritySql,PRIVATE_GOVERNANCE_CATALOG_QUERY,PRIVATE_GOVERNANCE_SCOPE,
  PRIVATE_GOVERNANCE_PREFIXES,PRIVATE_GOVERNANCE_KEYS,PRIVATE_GOVERNANCE_RUNTIME_POLICIES,privateGovernanceAuthorityViolations,privateGovernanceCurrentIn } from './private-governance-authority'

vi.mock('@/lib/auth/canonical-bootstrap',()=>({currentStateContextEnabled:()=>true}))
let db:PGlite,k:ReturnType<typeof kit>,first:Awaited<ReturnType<typeof appendInstrumentVersion>>
const incident=randomUUID(),key='privacy-notification.'+incident
const review={reviewerUserId:U.officer,applicableLaw:'Synthetic review declaration',decision:'notification_required',evidence:'Synthetic restricted incident and recipient evidence'}
const content={schema:'ue.privacy-notification.v1',incidentId:incident,review,requiredRecipients:[{recipientKind:'affected_individuals',recipientScope:'Synthetic restricted recipient group'}]}
const audit=(exec:SqlExecutor)=>(entry:Parameters<typeof appendCanonicalAuditLog>[1])=>appendCanonicalAuditLog(asRlsTx(exec),entry).then(()=>undefined)
const append=(author:string=U.vp,named:string=U.treasurer)=>k.as(author)(exec=>appendInstrumentVersion(exec,k.deps,{organizationId:ORG,authorUserId:author,kind:'policy',key,content,approval:'kernel',namedApproverIds:[named]},audit(exec)))
const approve=async(version:typeof first,author:string=U.vp,named:string=U.treasurer)=>{
 await k.as(named)(exec=>recordApprovalDecision(exec,k.deps,{organizationId:ORG,approvalRequestId:version.approvalRequestId!,approverUserId:named,decision:'approved'}))
 await k.as(author)(exec=>approveInstrumentVersion(exec,k.deps,{organizationId:ORG,actorUserId:author,kind:'policy',key,versionId:version.versionId,approval:'kernel'},audit(exec)))
}
const catalog=()=>db.query<Record<string,unknown>>(PRIVATE_GOVERNANCE_CATALOG_QUERY).then(r=>r.rows)
const inspect=async()=>privateGovernanceAuthorityViolations(await catalog())
async function sourceCreatedPolicyDeparses(){
 const rows=await catalog();const collect=(data:typeof rows)=>Object.fromEntries(data.filter(r=>r.facet==='policy').map(r=>{const p=r.value as Record<string,unknown>;return [String(p.name),p.using]}))
 const normal=collect(rows),qualified=await k.asAdmin(async()=>{await db.exec('BEGIN;SET LOCAL search_path=pg_catalog');try{return collect(await catalog())}finally{await db.exec('ROLLBACK')}})
 const sourcePolicies=Object.fromEntries(Object.keys(normal).map(name=>[name,[...new Set([normal[name],qualified[name]])]]))
 return sourcePolicies
}
beforeAll(async()=>{
 db=await freshDb({canonicalAudit:true});k=kit(db)
 await k.asAdmin(async()=>{
  await db.exec(`CREATE TABLE organizations(id uuid PRIMARY KEY);INSERT INTO organizations VALUES('${ORG}'),('${ORG_B}')`)
  await db.exec(readFileSync(new URL('../migrations-platform/0093_governance_instrument_versions.sql',import.meta.url),'utf8'))
  await db.exec(`SELECT ue_create_direct_org_rls_policy('ue_governance_instrument_versions');GRANT SELECT,INSERT,UPDATE ON ue_governance_instrument_versions TO union_eyes_runtime`)
  for(const relation of PRIVATE_GOVERNANCE_SCOPE)await db.exec(`ALTER TABLE ${relation} OWNER TO ue_v2_owner;ALTER TABLE ${relation} ENABLE ROW LEVEL SECURITY;ALTER TABLE ${relation} FORCE ROW LEVEL SECURITY`)
 })
 await k.asAdmin(async()=>{await db.exec(compilePrivateGovernanceAuthoritySql());await db.exec(compileInstrumentApprovalInstallationSql())})
 expect(await inspect(),'PRIVATE_SOURCE_POLICY_DEPARSE='+JSON.stringify(await sourceCreatedPolicyDeparses())).toEqual([])
 first=await append();await approve(first)
 // Reproduce the old bare-table visibility with the owned new SELECT boundaries removed in a rolled-back operator transaction.
 // A real hashed canonical fixture session is preserved; no application source guard is bypassed.
 const session=await canonicalAuditFixtureSession(db,U.member,ORG)
 await k.asAdmin(async()=>{
  await db.exec('BEGIN')
  try{
   for(const policy of PRIVATE_GOVERNANCE_RUNTIME_POLICIES)await db.exec(`DROP POLICY ${policy.name} ON public.${policy.table}`)
   await db.exec('SET LOCAL ROLE union_eyes_runtime')
   await db.query("SELECT set_config('app.current_user_id',$1,true),set_config('app.current_org_id',$2,true),set_config('app.current_session_token',$3,true)",[U.member,ORG,session])
   expect((await db.query('SELECT content FROM ue_governance_instrument_versions WHERE id=$1',[first.versionId])).rows).toHaveLength(1)
   expect((await db.query('SELECT id FROM ue_authority_approval_requests WHERE id=$1',[first.approvalRequestId])).rows).toHaveLength(1)
   expect((await db.query('SELECT details FROM audit_logs WHERE resource_type=$1 AND resource_id=$2',['ue_governance_instrument_versions',first.versionId])).rows).toHaveLength(2)
  }finally{await db.exec('ROLLBACK')}
 })
},60_000)
afterAll(async()=>db?.close())

it('matches source-owned policy/function metadata and refuses real catalog drift without granting a runtime role edge',async()=>{
 expect(await inspect()).toEqual([])
 await k.asAdmin(async()=>{await db.exec('BEGIN;SET LOCAL search_path=pg_catalog');try{expect(await inspect()).toEqual([])}finally{await db.exec('ROLLBACK')}})

 for(const statement of ["ALTER POLICY ue_private_governance_versions ON ue_governance_instrument_versions USING(true)",
  'ALTER FUNCTION public.ue_private_governance_visible(uuid,text,text) SECURITY INVOKER',
  'ALTER FUNCTION public.ue_private_governance_current(uuid,text,uuid,text,text) COST 1',
  'GRANT EXECUTE ON FUNCTION public.ue_private_governance_visible(uuid,text,text) TO PUBLIC',
  'GRANT nzila_auth_org_authority_reader TO union_eyes_runtime']){
  await k.asAdmin(async()=>{await db.exec('BEGIN');try{await db.exec(statement);expect(await inspect()).not.toEqual([])}finally{await db.exec('ROLLBACK')}})
 }
})

it('hides private versions, approvals, decisions, event snapshots and linked canonical audits from an unrelated real member',async()=>{
 await k.as(U.member)(async exec=>{
  expect((await exec.query('SELECT content FROM ue_governance_instrument_versions WHERE id=$1',[first.versionId])).rows).toEqual([])
  expect((await exec.query('SELECT * FROM ue_authority_approval_requests WHERE id=$1',[first.approvalRequestId])).rows).toEqual([])
  expect((await exec.query('SELECT * FROM ue_authority_approval_decisions WHERE approval_request_id=$1',[first.approvalRequestId])).rows).toEqual([])
  expect((await exec.query('SELECT row_after FROM ue_authority_events WHERE source_table=$1 AND source_id=$2',['ue_authority_approval_requests',first.approvalRequestId])).rows).toEqual([])
  expect((await exec.query("SELECT details FROM audit_logs WHERE resource_type='ue_governance_instrument_versions' AND resource_id=$1",[first.versionId])).rows).toEqual([])
  expect((await exec.query("SELECT details FROM audit_logs WHERE resource_type='ue_authority_approval_requests' AND resource_id=$1",[first.approvalRequestId])).rows).toEqual([])
 })
})

it('preserves real named-reviewer adoption and original author/admin reads without treating the invitation as a vote',async()=>{
 const next=await append()
 await k.as(U.treasurer)(async exec=>{
  expect((await exec.query('SELECT content FROM ue_governance_instrument_versions WHERE id=$1',[next.versionId])).rows).toHaveLength(1)
  expect((await exec.query<{status:string}>('SELECT status FROM ue_authority_approval_requests WHERE id=$1',[next.approvalRequestId])).rows[0].status).toBe('open')
 })
 await approve(next)
 for(const actor of [U.vp,U.treasurer,U.president])await k.as(actor)(async exec=>{
  expect((await exec.query('SELECT content FROM ue_governance_instrument_versions WHERE id=$1',[next.versionId])).rows).toHaveLength(1)
  expect((await exec.query('SELECT id FROM ue_authority_approval_requests WHERE id=$1',[next.approvalRequestId])).rows).toHaveLength(1)
 })
})

it('refuses forged session/organization/scope settings and exposes no raw closed-reader capability',async()=>{
 await k.as(U.member)(async exec=>{
  await exec.query("SELECT set_config('ue.private_governance_org',$1,true),set_config('ue.private_governance_version',$2,true),set_config('ue.private_governance_request',$3,true)",[ORG,first.versionId,first.approvalRequestId])
  expect((await exec.query('SELECT content FROM ue_governance_instrument_versions WHERE id=$1',[first.versionId])).rows).toEqual([])
  expect(await privateGovernanceCurrentIn(exec,ORG,key,null,'current')).toBe(false)
  expect(await privateGovernanceCurrentIn(exec,ORG,'privacy-notification.'+randomUUID(),null,'current')).toBe(false)
  expect((await exec.query<{allowed:boolean}>("SELECT ue_private_governance_visible($1,'ue_governance_instrument_versions',$2) AS allowed",[ORG_B,first.versionId])).rows[0].allowed).toBe(false)
  await exec.query("SELECT set_config('app.current_session_token','forged',true)")
  expect((await exec.query('SELECT content FROM ue_governance_instrument_versions WHERE id=$1',[first.versionId])).rows).toEqual([])
 })
 expect((await k.as(U.member)(exec=>exec.query<{member:boolean}>("SELECT pg_has_role(current_user,'nzila_auth_org_authority_reader','MEMBER') AS member"))).rows[0].member).toBe(false)
})

it('does not accept an older visible version after a hidden adopted successor and restores all nested reader scope',async()=>{
 const old=(await k.as(U.treasurer)(exec=>readInstrumentHistory(exec,{organizationId:ORG,kind:'policy',key}))).current!
 const next=await append(U.vp,U.officer);await approve(next,U.vp,U.officer)
 await k.as(U.treasurer)(async exec=>{
  expect((await exec.query('SELECT id FROM ue_governance_instrument_versions WHERE id=$1',[next.versionId])).rows).toEqual([])
  await exec.query("SELECT set_config('ue.private_governance_org','prior-scope',true),set_config('ue.private_governance_key','prior-key',true)")
  expect(await privateGovernanceCurrentIn(exec,ORG,key,old,'current')).toBe(false)
  expect(await privateGovernanceCurrentIn(exec,ORG,key,null,'current')).toBe(false)
  expect(await privateGovernanceCurrentIn(exec,ORG,key,null,'append_visible_history')).toBe(false)
  expect((await exec.query<{org:string;key:string}>("SELECT current_setting('ue.private_governance_org') AS org,current_setting('ue.private_governance_key') AS key")).rows).toEqual([{org:'prior-scope',key:'prior-key'}])
 })
})

it('applies every declared private family while leaving ordinary adopted policy and runtime canonical chain appends functional',async()=>{
 const keys=[...PRIVATE_GOVERNANCE_PREFIXES.map(p=>p+randomUUID()),...PRIVATE_GOVERNANCE_KEYS]
 // Clearly controlled existing rows: this is a visibility test, not adoption or institution qualification for these other families.
 await k.asAdmin(async()=>{
  for(const instrument of keys)await db.query(`INSERT INTO ue_governance_instrument_versions
   (organization_id,instrument_kind,instrument_key,version,content,content_sha256,authored_by) VALUES($1,'policy',$2,1,$3::jsonb,$4,$5)`,[ORG,instrument,JSON.stringify({synthetic:'restricted fixture metadata'}),instrumentContentHash({synthetic:'restricted fixture metadata'}),U.vp])
 })
 await k.as(U.member)(async exec=>{expect((await exec.query('SELECT instrument_key FROM ue_governance_instrument_versions WHERE instrument_key=ANY($1::text[])',[keys])).rows).toEqual([])})
 await k.as(U.president)(async exec=>{expect((await exec.query('SELECT instrument_key FROM ue_governance_instrument_versions WHERE instrument_key=ANY($1::text[])',[keys])).rows).toHaveLength(keys.length)})
 const publicVersion=await k.as(U.vp)(exec=>appendInstrumentVersion(exec,k.deps,{organizationId:ORG,authorUserId:U.vp,kind:'policy',key:'fixture.public-policy',content:{synthetic:'ordinary normative policy'},approval:'kernel',namedApproverIds:[U.treasurer]},audit(exec)))
 await k.as(U.member)(async exec=>{expect((await exec.query('SELECT content FROM ue_governance_instrument_versions WHERE id=$1',[publicVersion.versionId])).rows).toHaveLength(1)})
 const previous=(await k.asAdmin(()=>db.query<{content_hash:string}>('SELECT content_hash FROM audit_logs WHERE organization_id=$1 ORDER BY created_at DESC,id DESC LIMIT 1',[ORG]))).rows[0].content_hash
 await k.as(U.member)(exec=>appendCanonicalAuditLog(asRlsTx(exec),{organizationId:ORG,userId:U.member,action:'fixture.public',resourceType:'claims',resourceId:randomUUID(),details:{synthetic:true}}))
 const last=(await k.asAdmin(()=>db.query<{previous_hash:string}>('SELECT previous_hash FROM audit_logs WHERE organization_id=$1 ORDER BY created_at DESC,id DESC LIMIT 1',[ORG]))).rows[0]
 expect(last.previous_hash).toBe(previous)
})

it('guards closure against a hidden latest assessment even under a broad parent policy and refuses changed closure-policy metadata',async()=>{
 const hidden=await append(U.vp,U.officer);await approve(hidden,U.vp,U.officer)
 await k.asAdmin(async()=>{
  // Focused relation geometry only: this test proves the additional AND boundary, not the complete incident/notice workflow.
  await db.exec(`CREATE TABLE ue_operational_incidents(id uuid PRIMARY KEY,organization_id uuid NOT NULL,kind text NOT NULL,status text NOT NULL);
   ALTER TABLE ue_operational_incidents OWNER TO ue_v2_owner;ALTER TABLE ue_operational_incidents ENABLE ROW LEVEL SECURITY;ALTER TABLE ue_operational_incidents FORCE ROW LEVEL SECURITY;
   CREATE POLICY fixture_parent_tenant ON ue_operational_incidents TO union_eyes_runtime USING(organization_id::text=current_setting('app.current_org_id',true));
   GRANT SELECT,UPDATE ON ue_operational_incidents TO union_eyes_runtime;`)
  await db.query("INSERT INTO ue_operational_incidents VALUES($1,$2,'privacy','open')",[incident,ORG])
  await db.exec(compilePrivacyAssessmentCurrentSql())
 })
 const checkRows=(await db.query<Record<string,unknown>>(PRIVACY_ASSESSMENT_CURRENT_CATALOG_QUERY)).rows
 const normal=(checkRows.find(r=>r.facet==='incident_current_policy')!.value as Record<string,unknown>).check
 const qualified=await k.asAdmin(async()=>{await db.exec('BEGIN;SET LOCAL search_path=pg_catalog');try{return ((await db.query<Record<string,unknown>>(PRIVACY_ASSESSMENT_CURRENT_CATALOG_QUERY)).rows.find(r=>r.facet==='incident_current_policy')!.value as Record<string,unknown>).check}finally{await db.exec('ROLLBACK')}})
 expect(privacyAssessmentCurrentViolations(checkRows),'PRIVACY_CURRENT_SOURCE='+JSON.stringify([...new Set([normal,qualified])])).toEqual([])
 const close=(actor:string)=>k.as(actor)(exec=>exec.query("UPDATE ue_operational_incidents SET status='closed' WHERE id=$1 RETURNING status",[incident]))
 await expect(close(U.treasurer)).rejects.toThrow(/row-level security/)
 expect((await close(U.president)).rows).toEqual([{status:'closed'}])
 await k.asAdmin(async()=>{
  await db.query("UPDATE ue_operational_incidents SET status='open' WHERE id=$1",[incident])
  await db.exec(`BEGIN;ALTER POLICY ${PRIVACY_ASSESSMENT_CURRENT_POLICY} ON ue_operational_incidents WITH CHECK(true)`)
  try{expect(privacyAssessmentCurrentViolations((await db.query<Record<string,unknown>>(PRIVACY_ASSESSMENT_CURRENT_CATALOG_QUERY)).rows)).not.toEqual([])}finally{await db.exec('ROLLBACK')}
 })
 const newest=(await k.asAdmin(()=>db.query<{id:string}>('SELECT id::text FROM ue_governance_instrument_versions WHERE instrument_key=$1 AND approved_at IS NOT NULL ORDER BY version DESC LIMIT 1',[key]))).rows[0].id
 await k.asAdmin(()=>db.exec(`CREATE POLICY fixture_hidden_successor ON ue_governance_instrument_versions AS RESTRICTIVE FOR SELECT TO union_eyes_runtime USING(id<>'${newest}'::uuid)`))
 try{await expect(close(U.president)).rejects.toThrow(/row-level security/)}finally{await k.asAdmin(()=>db.exec('DROP POLICY fixture_hidden_successor ON ue_governance_instrument_versions'))}
 expect((await k.asAdmin(()=>db.query<{status:string}>('SELECT status FROM ue_operational_incidents WHERE id=$1',[incident]))).rows[0].status).toBe('open')
})

it('preserves current accepted unnamed office and medium delegated review paths, then removes delegated visibility on real revocation',async()=>{
 await k.adoptDefaultRules(ORG,(domain,operation)=>(domain==='executive_office'&&operation==='issue')||(domain==='delegation'&&['issue','revoke'].includes(operation)))
 await k.grantOffice(U.treasurer,U.president,U.vp)
 const pending=await k.as(U.vp)(exec=>appendInstrumentVersion(exec,k.deps,{organizationId:ORG,authorUserId:U.vp,kind:'policy',key,content,approval:'kernel'},audit(exec)))
 expect((await k.as(U.treasurer)(exec=>exec.query('SELECT id FROM ue_governance_instrument_versions WHERE id=$1',[pending.versionId]))).rows).toHaveLength(1)
 const delegation=await k.as(U.treasurer)(exec=>issueDelegation(exec,k.deps,{organizationId:ORG,delegatorUserId:U.treasurer,delegateUserId:U.officer,
  office:'Synthetic accepted independent review office',actions:['governance:approve'],resourceTypes:['approval_request'],effectiveAt:new Date(Date.now()-60000),expiresAt:new Date(Date.now()+86400000)}))
 expect((await k.as(U.officer)(exec=>exec.query('SELECT id FROM ue_governance_instrument_versions WHERE id=$1',[pending.versionId]))).rows).toEqual([])
 await k.as(U.officer)(exec=>acceptInstrument(exec,{organizationId:ORG,instrumentType:'delegation',instrumentId:delegation.delegationId,holderUserId:U.officer}))
 expect((await k.as(U.officer)(exec=>exec.query('SELECT id FROM ue_governance_instrument_versions WHERE id=$1',[pending.versionId]))).rows).toHaveLength(1)
 await k.as(U.officer)(exec=>recordApprovalDecision(exec,k.deps,{organizationId:ORG,approvalRequestId:pending.approvalRequestId!,approverUserId:U.officer,decision:'approved',delegationId:delegation.delegationId}))
 await k.as(U.treasurer)(exec=>revokeDelegationGoverned(exec,k.deps,{organizationId:ORG,issuerUserId:U.treasurer,delegationId:delegation.delegationId}))
 expect((await k.as(U.officer)(exec=>exec.query('SELECT id FROM ue_governance_instrument_versions WHERE id=$1',[pending.versionId]))).rows).toEqual([])
 expect((await k.as(U.vp)(exec=>exec.query<{status:string}>('SELECT status FROM ue_authority_approval_requests WHERE id=$1',[pending.approvalRequestId]))).rows[0].status).toBe('satisfied')
})
