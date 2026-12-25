/** Real source-installed publication boundary with22 deterministic branch sources and canonical kernel votes. */
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { freshDb, kit } from '../__tests__/authority-kernel-testkit'
import { U, seedMembership } from '../__tests__/authority-kernel-harness'
import { installPrivateGovernanceFixture } from '../__tests__/private-governance-testkit'
import { compileAdoptedCriticalInstrumentSql } from './adopted-critical-instrument-authority'
import { appendInstrumentVersion, approveInstrumentVersion } from '../../lib/authority/store/governance-instruments'
import { recordApprovalDecision } from '../../lib/authority/store/mutations'
import { asRlsTx } from '../../lib/authority/store/audit'
import { appendCanonicalAuditLog } from '../../lib/audit/canonical-audit-chain'
import type { SqlExecutor } from '../../lib/authority/store/executor'
import { buildSyntheticDataset, NATIONAL_PROFILE } from '../../scripts/provisioning/synthetic-dataset'
import { BRANCH_REPORTING_POLICY_KEY, type BranchReportingPolicy } from '../../lib/governance/branch-reporting-contract'
import { publishBranchReport, readNationalBranchReport } from '../../lib/governance/branch-reporting'
import { BRANCH_REPORTING_CATALOG_QUERY, branchReportingAuthorityViolations, compileBranchReportingAuthoritySql, compileBranchReportingGuardSql, compileBranchReportingStorageSql } from './branch-reporting-authority'
vi.mock('@/lib/auth/canonical-bootstrap',()=>({currentStateContextEnabled:()=>true}))
const dataset=buildSyntheticDataset('governed-national-publication-source-v1',NATIONAL_PROFILE)
const tenant=dataset.tenants[0],branches=tenant.organizations.filter(o=>o.role==='branch').map(o=>o.id).sort(),national=tenant.governingOrganizationId
const actor=(organizationId:string,userId=U.vp)=>({organizationId,userId})
const audit=(exec:SqlExecutor)=>(entry:Parameters<typeof appendCanonicalAuditLog>[1])=>appendCanonicalAuditLog(asRlsTx(exec),entry).then(()=>undefined)
let db:PGlite,k:ReturnType<typeof kit>
const policies=new Map<string,BranchReportingPolicy>()
async function policy(branch:string,over:Partial<BranchReportingPolicy>={}){
 const start=new Date(),end=new Date(Date.UTC(start.getUTCFullYear(),start.getUTCMonth()+1,1))
 const content:BranchReportingPolicy={schema:'ue.branch-reporting-policy.v1',organizationId:branch,publisherUserId:U.vp,recipientNationalOrganizationId:national,recipientUserId:U.member,purpose:'national_governance_oversight',metricSet:'primary_intake_phase_counts_v1',cohortOrganizationIds:branches,publicationMonth:start.toISOString().slice(0,7),state:'active',notBefore:new Date(start.getTime()-1000).toISOString(),expiresAt:end.toISOString(),...over}
 const version=await k.as(U.vp,branch)(exec=>appendInstrumentVersion(exec,k.deps,{organizationId:branch,authorUserId:U.vp,kind:'policy',key:BRANCH_REPORTING_POLICY_KEY,content,approval:'kernel',namedApproverIds:[U.president,U.treasurer]},audit(exec)))
 await k.as(U.president,branch)(exec=>recordApprovalDecision(exec,k.deps,{organizationId:branch,approvalRequestId:version.approvalRequestId!,approverUserId:U.president,decision:'approved'}))
 if(!policies.size)await expect(k.as(U.president,branch)(exec=>approveInstrumentVersion(exec,k.deps,{organizationId:branch,actorUserId:U.president,kind:'policy',key:BRANCH_REPORTING_POLICY_KEY,versionId:version.versionId,approval:'kernel'},audit(exec)))).rejects.toThrow()
 await k.as(U.treasurer,branch)(exec=>recordApprovalDecision(exec,k.deps,{organizationId:branch,approvalRequestId:version.approvalRequestId!,approverUserId:U.treasurer,decision:'approved'}))
 await k.as(U.president,branch)(exec=>approveInstrumentVersion(exec,k.deps,{organizationId:branch,actorUserId:U.president,kind:'policy',key:BRANCH_REPORTING_POLICY_KEY,versionId:version.versionId,approval:'kernel'},audit(exec)))
 policies.set(branch,content);return version
}
const read=(user=U.member,org=national,cohort=branches)=>k.as(user,org)(exec=>readNationalBranchReport(exec,actor(org,user),{branchOrganizationIds:cohort},audit(exec)))
beforeAll(async()=>{
 db=await freshDb({canonicalAudit:true});k=kit(db)
 await k.asAdmin(async()=>{
  await db.exec('CREATE TABLE public.organizations(id uuid PRIMARY KEY)')
  for(const id of [...branches,national]){
   await db.query('INSERT INTO public.organizations VALUES($1)',[id])
   for(const [user,role] of [[U.vp,'vice_president'],[U.president,'president'],[U.treasurer,'treasurer'],[U.member,'member']])await seedMembership(db,user,id,role)
  }
  await db.exec(readFileSync(new URL('../migrations-platform/0093_governance_instrument_versions.sql',import.meta.url),'utf8'))
  await db.exec("SELECT ue_create_direct_org_rls_policy('ue_governance_instrument_versions');GRANT SELECT,INSERT,UPDATE ON ue_governance_instrument_versions TO union_eyes_runtime;ALTER TABLE claims OWNER TO ue_v2_owner;ALTER TABLE claims FORCE ROW LEVEL SECURITY")
  await installPrivateGovernanceFixture(db)
  await db.exec(compileAdoptedCriticalInstrumentSql())
  await db.exec(compileBranchReportingStorageSql()+compileBranchReportingAuthoritySql()+compileBranchReportingGuardSql())
  // Reuse actual national provisioning dataset ids, branch distribution and states; translate its formal seed labels explicitly to primary-intake states for this fixed metric fixture.
  const rows=tenant.cases.filter(c=>branches.includes(c.organizationId)).map(c=>({id:c.id,org:c.organizationId,status:c.status==='settled'?'resolved':'submitted'}))
  await db.query("INSERT INTO public.claims(claim_id,organization_id,status) SELECT (v->>'id')::uuid,(v->>'org')::uuid,v->>'status' FROM jsonb_array_elements($1::jsonb) v",[JSON.stringify(rows)])
 })
 for(const branch of branches)await policy(branch)
},120_000)
afterAll(async()=>db?.close())
it('pins exact closed helper source/ACL and refuses function metadata drift',async()=>{
 const inspect=async()=>branchReportingAuthorityViolations((await db.query<Record<string,unknown>>(BRANCH_REPORTING_CATALOG_QUERY)).rows)
 expect(await inspect()).toEqual([])
 await k.asAdmin(async()=>{await db.exec('ALTER FUNCTION public.ue_publish_branch_report(uuid) COST 1');expect(await inspect()).not.toEqual([]);await db.exec('ALTER FUNCTION public.ue_publish_branch_report(uuid) COST 100');await db.exec('GRANT SELECT ON ue_branch_reporting_snapshots TO union_eyes_runtime');expect(await inspect()).not.toEqual([]);await db.exec('REVOKE SELECT ON ue_branch_reporting_snapshots FROM union_eyes_runtime');expect(await inspect()).toEqual([])})
})
it('requires actual publisher and source-approved exact policy, suppresses unsafe cells, and rolls back missing/failed publication audit',async()=>{
 const branch=branches[0]
 await expect(k.as(U.member,branch)(exec=>publishBranchReport(exec,actor(branch,U.member),audit(exec)))).rejects.toThrow(/POLICY_REQUIRED/)
 await expect(read()).rejects.toThrow(/UNAVAILABLE/)
 // Owned-fixture corruption checks SQL three-valued logic: a missing purpose must refuse before any source release.
 const malformed={...policies.get(branch)} as Record<string,unknown>;delete malformed.purpose
 const replaceContent=async(content:unknown)=>k.asAdmin(async()=>{await db.exec('ALTER TABLE ue_governance_instrument_versions DISABLE TRIGGER USER');try{await db.query("UPDATE ue_governance_instrument_versions SET content=$2::jsonb WHERE organization_id=$1 AND instrument_key='branch-reporting-policy' AND version=1",[branch,JSON.stringify(content)])}finally{await db.exec('ALTER TABLE ue_governance_instrument_versions ENABLE TRIGGER USER')}})
 await replaceContent(malformed)
 try{await expect(k.as(U.vp,branch)(exec=>publishBranchReport(exec,actor(branch),audit(exec)))).rejects.toThrow(/POLICY_REQUIRED/)}finally{await replaceContent(policies.get(branch))}
 await expect(k.as(U.vp,branch)(exec=>exec.query('SELECT public.ue_publish_branch_report($1)',[branch]))).rejects.toThrow(/ATOMIC_AUDIT_REQUIRED/)
 await expect(k.as(U.vp,branch)(exec=>publishBranchReport(exec,actor(branch),async()=>{throw Error('SYNTHETIC_AUDIT_FAILURE')}))).rejects.toThrow('SYNTHETIC_AUDIT_FAILURE')
 await k.asAdmin(()=>db.query("UPDATE claims SET status='submitted' WHERE organization_id=$1",[branch]))
 await k.asAdmin(()=>db.query("UPDATE claims SET status='resolved' WHERE claim_id=(SELECT min(claim_id::text)::uuid FROM claims WHERE organization_id=$1)",[branch]))
 await expect(k.as(U.vp,branch)(exec=>publishBranchReport(exec,actor(branch),audit(exec)))).rejects.toThrow(/UNSAFE_CELLS/)
 await k.asAdmin(async()=>{for(const c of tenant.cases.filter(c=>c.organizationId===branch))await db.query('UPDATE claims SET status=$2 WHERE claim_id=$1',[c.id,c.status==='settled'?'resolved':'submitted'])})
})
it('publishes all22 genuine source-computed snapshots and exposes only complete national count bands with actual contributor proof',async()=>{
 for(const branch of branches){const pub=await k.as(U.vp,branch)(exec=>publishBranchReport(exec,actor(branch),audit(exec)));expect(pub.immutable).toBe(true);expect(Object.keys(pub)).not.toContain('activeCount')}
 const result=await read(),rows=tenant.cases.filter(c=>branches.includes(c.organizationId)),resolved=rows.filter(c=>c.status==='settled').length,active=rows.length-resolved
 expect(result.active).toEqual({lower:Math.floor(active/20)*20,upper:Math.floor(active/20)*20+19})
 expect(result.resolved).toEqual({lower:Math.floor(resolved/20)*20,upper:Math.floor(resolved/20)*20+19})
 expect(result.branchCount).toBe(22);expect(result.contributorFloor).toBe(5);expect(result.publicationGuard.decision).toBe('publish')
 const text=JSON.stringify(result);for(const branch of branches)expect(text).not.toContain(branch)
 expect(text).not.toContain(rows[0].id);expect(text).not.toContain('sourceSha256');expect(text).not.toContain('publisherUserId')
})
it('refuses wrong recipient/org, alternate cohort/subsets, direct storage access, raw forged counts and second releases',async()=>{
 await expect(read(U.president)).rejects.toThrow(/UNAVAILABLE/)
 await expect(read(U.member,branches[0])).rejects.toThrow(/UNAVAILABLE/)
 await expect(read(U.member,national,branches.slice(1))).rejects.toThrow()
 const alternative=[...branches.slice(1),'11111111-1111-4111-8111-111111111111'].sort()
 await expect(read(U.member,national,alternative)).rejects.toThrow(/UNAVAILABLE/)
 await expect(k.as(U.member,national)(exec=>exec.query('SELECT * FROM ue_branch_reporting_snapshots'))).rejects.toThrow(/permission denied/)
 await expect(k.as(U.vp,branches[0])(exec=>exec.query('INSERT INTO ue_branch_reporting_snapshots(organization_id) VALUES($1)',[branches[0]]))).rejects.toThrow(/permission denied/)
 await expect(k.as(U.vp,branches[0])(exec=>publishBranchReport(exec,actor(branches[0]),audit(exec)))).rejects.toThrow(/BUDGET_EXHAUSTED/)
 const raw=await k.as(U.member,national)(exec=>exec.query('SELECT count(*)::int n FROM claims WHERE organization_id=ANY($1::uuid[])',[branches]));expect(raw.rows[0].n).toBe(0)
})
it('retains source-bound snapshots after underlying state changes; does not offer live or difference queries',async()=>{
 const before=await read()
 await k.asAdmin(()=>db.query("UPDATE claims SET status='closed' WHERE organization_id=$1",[branches[1]]))
 expect((await read()).active).toEqual(before.active)
 await expect(k.as(U.member,national)(exec=>readNationalBranchReport(exec,actor(national,U.member),{branchOrganizationIds:branches,fields:['claim_id']},audit(exec)))).rejects.toThrow()
})
it('refuses sparse institutional contribution even with individually safe branch cells',async()=>{
 // Owned-fixture corruption proves the reader independently enforces contributing-institution K; it is not an adoption bypass or production writer.
 await k.asAdmin(async()=>{await db.exec('ALTER TABLE ue_branch_reporting_snapshots DISABLE TRIGGER ue_branch_publication_immutable');await db.query('UPDATE ue_branch_reporting_snapshots SET active_count=0 WHERE organization_id=ANY($1::uuid[])',[branches.slice(4)]);await db.exec('ALTER TABLE ue_branch_reporting_snapshots ENABLE TRIGGER ue_branch_publication_immutable')})
 await expect(read()).rejects.toThrow(/UNAVAILABLE/)
 await k.asAdmin(async()=>{await db.exec('ALTER TABLE ue_branch_reporting_snapshots DISABLE TRIGGER ue_branch_publication_immutable');for(const branch of branches){const count=tenant.cases.filter(c=>c.organizationId===branch&&c.status!=='settled').length;await db.query('UPDATE ue_branch_reporting_snapshots SET active_count=$2 WHERE organization_id=$1',[branch,count])}await db.exec('ALTER TABLE ue_branch_reporting_snapshots ENABLE TRIGGER ue_branch_publication_immutable')})
 expect((await read()).publicationGuard.decision).toBe('publish')
})
it('live adopted revocation, expiry or any new policy head invalidates the old exact snapshot and cannot reset the lifetime budget',async()=>{
 await policy(branches[0],{state:'revoked'})
 await expect(read()).rejects.toThrow(/UNAVAILABLE/)
 await expect(k.as(U.vp,branches[0])(exec=>publishBranchReport(exec,actor(branches[0]),audit(exec)))).rejects.toThrow(/POLICY_REQUIRED/)
 await policy(branches[0])
 await expect(read()).rejects.toThrow(/UNAVAILABLE/)
 await expect(k.as(U.vp,branches[0])(exec=>publishBranchReport(exec,actor(branches[0]),audit(exec)))).rejects.toThrow(/BUDGET_EXHAUSTED/)
 const expiredAt=Date.now()-1
 await policy(branches[2],{notBefore:new Date(expiredAt-1000).toISOString(),expiresAt:new Date(expiredAt).toISOString()})
 await expect(k.as(U.vp,branches[2])(exec=>publishBranchReport(exec,actor(branches[2]),audit(exec)))).rejects.toThrow(/POLICY_REQUIRED/)
})
