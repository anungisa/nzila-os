/** Actual22-branch publication ceremony. All governance writes use real HTTP;
 * independent database observations remain READ ONLY for this entire helper. */
import {createHash,randomUUID} from 'node:crypto'
import {existsSync,readFileSync,renameSync,statSync,writeFileSync} from 'node:fs'
import path from 'node:path'
import {ownedRuntimeOperatorClient} from '../../scripts/runtime/owned-fixture-client'
import {expect,type APIRequestContext} from '@playwright/test'
import {z} from 'zod'
import {ownedRuntimeOperatorUrl,readRuntimeFixtureAuth} from '../../scripts/runtime/fixture-auth'
import {NATIONAL_REPORTING_ACTORS as A,nationalReportingPlan} from '../../tests/fixtures/national-reporting'
import {BRANCH_REPORTING_POLICY_KEY,branchReportingPolicySchema} from '../../lib/governance/branch-reporting-contract'
import {runtimeRequestInOrganization,selectRuntimeOrganization} from './runtime-organization-auth'
import {packetObject,packetPayload} from './runtime-packet-journey'
const stateSchema=z.object({schema:z.literal('ue.served-national-publication.v1'),runId:z.guid(),candidateSha:z.string().regex(/^[0-9a-f]{40}$/),databaseFingerprint:z.string(),datasetSha256:z.string(),fixtureSha256:z.string(),notBefore:z.string(),expiresAt:z.string(),publicationMonth:z.string(),complete:z.boolean(),branches:z.array(z.record(z.string(),z.unknown()))}).strict()
const sha=(bytes:string|Buffer)=>createHash('sha256').update(bytes).digest('hex')
const canonical=(value:unknown):string=>value&&typeof value==='object'&&!Array.isArray(value)?'{'+Object.entries(value).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([key,v])=>JSON.stringify(key)+':'+canonical(v)).join(',')+'}':Array.isArray(value)?'['+value.map(canonical).join(',')+']':JSON.stringify(value??null)
export async function prepareRuntimeNationalReporting(){
 expect(process.env.QA_TEST_ENV).toBe('true');expect(process.env.UE_ENVIRONMENT).toBe('local');expect(process.env.UE_CANONICAL_BOOTSTRAP_V2).toBe('1')
 const plan=nationalReportingPlan(),operator=ownedRuntimeOperatorUrl(),auth=readRuntimeFixtureAuth(operator),candidateSha=process.env.UE_RUNTIME_CANDIDATE_SHA
 if(!auth||!candidateSha||! /^[0-9a-f]{40}$/.test(candidateSha))throw Error('Exact canonical runtime identity required')
 const directory=process.env.UE_RUNTIME_STATE_DIR;if(!directory||!path.isAbsolute(directory))throw Error('Private actual runtime namespace required')
 const fixtureFile=path.join(directory,'national-reporting-fixture.json');expect(statSync(fixtureFile).mode&0o077).toBe(0)
 const fixtureBytes=readFileSync(fixtureFile),fixture=packetObject(JSON.parse(fixtureBytes.toString()))
 expect(fixture).toMatchObject({schema:plan.schema,candidateSha,datasetSha256:plan.datasetSha256,databaseFingerprint:auth.databaseFingerprint,authorityInstalled:false,branches:plan.branches,nationalOrganizationId:plan.nationalOrganizationId,caseCount:plan.cases.length})
 const db=ownedRuntimeOperatorClient();await db.connect();await db.query('BEGIN READ ONLY')
 expect((await db.query("SELECT current_setting('transaction_read_only') AS mode")).rows[0].mode).toBe('on')
 const clients:APIRequestContext[]=[],file=path.join(directory,'served-national-publication.json')
 const api=async(who:keyof typeof A,org:string)=>{const context=await runtimeRequestInOrganization(A[who].userId,org);clients.push(context);return context}
 const post=async(context:APIRequestContext,url:string,data:unknown)=>packetObject(await packetPayload(await context.post(url,{data})))
 const policyPath=`/api/governance/instruments/policy/${BRANCH_REPORTING_POLICY_KEY}/versions`
 try{
  const recipient=await api('recipient',plan.nationalOrganizationId),wrongRecipient=await api('wrongRecipient',plan.nationalOrganizationId)
  const servedBuild=packetObject(await packetPayload(await recipient.get('/api/version')));expect(servedBuild).toMatchObject({app:'union-eyes',gitSha:candidateSha})
  const memberships=(await db.query('SELECT user_id,role FROM user_management.organization_users WHERE organization_id=$1 AND is_active ORDER BY user_id',[plan.nationalOrganizationId])).rows
  expect(memberships).toEqual([A.recipient,A.wrongRecipient].map(p=>({user_id:p.userId,role:'president'})).sort((a,b)=>a.user_id.localeCompare(b.user_id)))
  let state:z.infer<typeof stateSchema>
  if(existsSync(file)){expect(statSync(file).mode&0o077).toBe(0);state=stateSchema.parse(JSON.parse(readFileSync(file,'utf8')))}
  else{
   const now=new Date((await db.query('SELECT clock_timestamp() AS at')).rows[0].at),start=new Date(Math.max(now.getTime()-1000,Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1)))
   state={schema:'ue.served-national-publication.v1',runId:randomUUID(),candidateSha,databaseFingerprint:auth.databaseFingerprint,datasetSha256:plan.datasetSha256,fixtureSha256:sha(fixtureBytes),notBefore:start.toISOString(),expiresAt:new Date(Math.min(now.getTime()+8*3600000,Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+1,1))).toISOString(),publicationMonth:now.toISOString().slice(0,7),complete:false,branches:[]}
   writeFileSync(file,JSON.stringify(state,null,2)+'\n',{mode:0o600,flag:'wx'})
  }
  expect(state).toMatchObject({candidateSha,databaseFingerprint:auth.databaseFingerprint,datasetSha256:plan.datasetSha256,fixtureSha256:sha(fixtureBytes)})
  const save=()=>{const pending=file+'.'+randomUUID();writeFileSync(pending,JSON.stringify(state,null,2)+'\n',{mode:0o600,flag:'wx'});renameSync(pending,file)}
  const publisher=await api('publisher',plan.branches[0]),first=await api('first',plan.branches[0]),second=await api('second',plan.branches[0])
  const negatives:Record<string,number>={}
  if(!state.complete){
   const existingPublications=Number((await db.query('SELECT count(*)::int AS n FROM ue_branch_reporting_snapshots WHERE organization_id=ANY($1::uuid[])',[plan.branches])).rows[0].n)
   if(existingPublications<22){const early=await recipient.post('/api/governance/branch-reporting',{data:{action:'read_national',branchOrganizationIds:plan.branches}});expect([403,409]).toContain(early.status());negatives.incompleteCohort=early.status()}
   const firstBranchAdopted=Number((await db.query('SELECT count(*)::int AS n FROM ue_governance_instrument_versions WHERE organization_id=$1 AND instrument_kind=$2 AND instrument_key=$3 AND approved_at IS NOT NULL',[plan.branches[0],'policy',BRANCH_REPORTING_POLICY_KEY])).rows[0].n)
   if(existingPublications===0&&firstBranchAdopted===0){const alone=await publisher.post('/api/governance/branch-reporting',{data:{action:'publish'}});expect([403,409]).toContain(alone.status());negatives.beforeAdoption=alone.status()}
   for(const branch of plan.branches){
    for(const context of [publisher,first,second])await selectRuntimeOrganization(context,branch)
    const content=branchReportingPolicySchema.parse({schema:'ue.branch-reporting-policy.v1',organizationId:branch,publisherUserId:A.publisher.userId,recipientNationalOrganizationId:plan.nationalOrganizationId,recipientUserId:A.recipient.userId,purpose:'national_governance_oversight',metricSet:'primary_intake_phase_counts_v1',cohortOrganizationIds:plan.branches,publicationMonth:state.publicationMonth,state:'active',notBefore:state.notBefore,expiresAt:state.expiresAt})
    const reference='SYNTHETIC owned national publication '+state.runId,expectedContentSha256=sha(canonical(content))
    let versions=(await db.query('SELECT id::text,content_sha256,source_instrument,authored_by,approval_request_id::text,approved_at FROM ue_governance_instrument_versions WHERE organization_id=$1 AND instrument_kind=$2 AND instrument_key=$3 ORDER BY version',[branch,'policy',BRANCH_REPORTING_POLICY_KEY])).rows
    if(versions.length===0){await post(publisher,policyPath,{content,sourceInstrument:reference,namedApproverIds:[A.first.userId,A.second.userId]});versions=(await db.query('SELECT id::text,content_sha256,source_instrument,authored_by,approval_request_id::text,approved_at FROM ue_governance_instrument_versions WHERE organization_id=$1 AND instrument_kind=$2 AND instrument_key=$3 ORDER BY version',[branch,'policy',BRANCH_REPORTING_POLICY_KEY])).rows}
    expect(versions,'never replace an existing institutional rule or a different fixture run').toHaveLength(1)
    const version=versions[0];expect(version).toMatchObject({content_sha256:expectedContentSha256,source_instrument:reference,authored_by:A.publisher.userId})
    const request=(await db.query('SELECT required_approvals,risk_class,named_approver_ids,proposed_by,subject_id::text,status FROM ue_authority_approval_requests WHERE organization_id=$1 AND id=$2',[branch,version.approval_request_id])).rows[0]
    expect(request).toMatchObject({required_approvals:2,risk_class:'critical',proposed_by:A.publisher.userId,subject_id:version.id});expect([...request.named_approver_ids].sort()).toEqual([A.first.userId,A.second.userId].sort())
    if(!version.approved_at){
     let votes=(await db.query('SELECT approver_user_id,authority_line_user_id,decision FROM ue_authority_approval_decisions WHERE organization_id=$1 AND approval_request_id=$2',[branch,version.approval_request_id])).rows
     if(!votes.some(row=>row.approver_user_id===A.first.userId))await post(first,`/api/governance/authority/approvals/${version.approval_request_id}/decisions`,{decision:'approved'})
     votes=(await db.query('SELECT approver_user_id,authority_line_user_id,decision FROM ue_authority_approval_decisions WHERE organization_id=$1 AND approval_request_id=$2',[branch,version.approval_request_id])).rows
     if(votes.length===1){const insufficient=await first.post(`${policyPath}/${version.id}/approve`,{data:{}});expect([403,409]).toContain(insufficient.status());negatives.oneVote=insufficient.status()}
     if(!votes.some(row=>row.approver_user_id===A.second.userId))await post(second,`/api/governance/authority/approvals/${version.approval_request_id}/decisions`,{decision:'approved'})
     await post(first,`${policyPath}/${version.id}/approve`,{})
    }
    let publications=(await db.query('SELECT id::text,policy_version_id::text,policy_content_sha256,publisher_user_id,publication_month FROM ue_branch_reporting_snapshots WHERE organization_id=$1',[branch])).rows
    let observation='actual persisted readback after interruption'
    if(!publications.length){await post(publisher,'/api/governance/branch-reporting',{action:'publish'});observation='actual successful HTTP followed by independent PostgreSQL readback';publications=(await db.query('SELECT id::text,policy_version_id::text,policy_content_sha256,publisher_user_id,publication_month FROM ue_branch_reporting_snapshots WHERE organization_id=$1',[branch])).rows}
    expect(publications).toHaveLength(1);expect(publications[0]).toMatchObject({policy_version_id:version.id,policy_content_sha256:expectedContentSha256,publisher_user_id:A.publisher.userId,publication_month:state.publicationMonth})
    state.branches=state.branches.filter(row=>row.organizationId!==branch);state.branches.push({organizationId:branch,versionId:version.id,approvalRequestId:version.approval_request_id,...publications[0],observation});save()
   }
  }
  const stored=(await db.query("SELECT s.organization_id::text,s.id::text,s.policy_version_id::text,s.active_count,s.resolved_count,s.source_sha256,v.content_sha256,v.authored_by,v.approved_by,v.approval_request_id::text FROM ue_branch_reporting_snapshots s JOIN ue_governance_instrument_versions v ON v.id=s.policy_version_id WHERE s.organization_id=ANY($1::uuid[]) ORDER BY s.organization_id",[plan.branches])).rows
  expect(stored).toHaveLength(22)
  let active=0,resolved=0
  const independentReadback:Record<string,unknown>[]=[]
  for(const row of stored){
   const raw=(await db.query('SELECT claim_id::text,status FROM claims WHERE organization_id=$1 ORDER BY claim_id',[row.organization_id])).rows
   const expected=plan.cases.filter(c=>c.organizationId===row.organization_id);expect(raw.map(c=>({claim_id:c.claim_id,status:c.status}))).toEqual(expected.map(c=>({claim_id:c.id,status:c.phase})).sort((a,b)=>a.claim_id.localeCompare(b.claim_id)))
   const a=raw.filter(c=>c.status==='submitted').length,r=raw.filter(c=>c.status==='resolved').length
   expect(row).toMatchObject({active_count:a,resolved_count:r,source_sha256:sha(raw.map(c=>c.claim_id+':'+c.status).join(',')),authored_by:A.publisher.userId});expect([A.first.userId,A.second.userId]).toContain(row.approved_by)
   const votes=(await db.query('SELECT d.approver_user_id,d.authority_line_user_id,d.decision FROM ue_authority_approval_decisions d JOIN audit_logs a ON a.resource_id=d.id::text AND a.organization_id=d.organization_id AND a.action=$3 AND a.xmin=d.xmin WHERE d.organization_id=$1 AND d.approval_request_id=$2 ORDER BY d.approver_user_id',[row.organization_id,row.approval_request_id,'authority.approval.approved'])).rows
   expect(votes).toEqual([A.first.userId,A.second.userId].sort().map(user=>({approver_user_id:user,authority_line_user_id:user,decision:'approved'})))
   const audited=(await db.query('SELECT a.id::text,a.content_hash FROM ue_branch_reporting_snapshots s JOIN audit_logs a ON a.resource_id=s.id::text AND a.organization_id=s.organization_id AND a.xmin=s.xmin WHERE s.id=$1 AND a.action=$2 AND a.user_id=$3',[row.id,'governance.branch_report.publish',A.publisher.userId])).rows
   expect(audited).toHaveLength(1);expect(audited[0].content_hash).toMatch(/^[0-9a-f]{64}$/);independentReadback.push({organizationId:row.organization_id,approvalRequestId:row.approval_request_id,votes,publicationAudit:audited[0],sourceCount:raw.length,sourceSha256:row.source_sha256});active+=a;resolved+=r
  }
  const report=await post(recipient,'/api/governance/branch-reporting',{action:'read_national',branchOrganizationIds:plan.branches})
  expect(report).toMatchObject({branchCount:22,snapshot:true,active:{lower:Math.floor(active/20)*20,upper:Math.floor(active/20)*20+19},resolved:{lower:Math.floor(resolved/20)*20,upper:Math.floor(resolved/20)*20+19},contributorFloor:5,releaseBudget:'one_lifetime_publication_per_branch',publicationGuard:{decision:'publish'}})
  for(const id of [...plan.branches,plan.cases[0].id,A.publisher.userId])expect(JSON.stringify(report)).not.toContain(id)
  const wrong=await wrongRecipient.post('/api/governance/branch-reporting',{data:{action:'read_national',branchOrganizationIds:plan.branches}});expect([403,409]).toContain(wrong.status());negatives.wrongRecipient=wrong.status()
  const subset=await recipient.post('/api/governance/branch-reporting',{data:{action:'read_national',branchOrganizationIds:plan.branches.slice(1)}});expect(subset.status()).toBe(400);negatives.subset=subset.status()
  const repeated=await publisher.post('/api/governance/branch-reporting',{data:{action:'publish'}});expect([403,409]).toContain(repeated.status());negatives.secondPublication=repeated.status()
  state.complete=true;save()
  return{plan,servedBuild,candidateSha,databaseFingerprint:auth.databaseFingerprint,state,stored,independentReadback,report,negatives,recipient,wrongRecipient,file,close:async()=>{await db.query('ROLLBACK').catch(()=>undefined);await db.end();for(const context of clients)await context.dispose()}}
 }catch(error){await db.query('ROLLBACK').catch(()=>undefined);await db.end();for(const context of clients)await context.dispose();throw error}
}
