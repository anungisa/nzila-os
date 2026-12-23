/** Demo02 uses real member preparation, governed assignment and private readback.
 * Fixture membership is not case authority; every authority mutation uses HTTP. */
import {randomUUID} from 'node:crypto'
import {ownedRuntimeOperatorClient} from '../../scripts/runtime/owned-fixture-client'
import {expect,type APIRequestContext} from '@playwright/test'
import {DEFAULT_ISSUANCE_TEMPLATES} from '../../lib/authority/issuance'
import {ownedRuntimeOperatorUrl,readRuntimeFixtureAuth} from '../../scripts/runtime/fixture-auth'
import {UE_TEST_USERS as U} from '../../tests/fixtures/test-users'
import {runtimeRequestAs} from './runtime-auth'
import {packetObject,packetPayload} from './runtime-packet-journey'

const people={member:U.memberPrimary,handler:U.groupDemoSteward,issuer:U.executivePrimary,first:U.governanceApprover,second:U.financePreparer,coordinator:U.officerPrimary,admin:U.adminPrimary,unrelated:U.stewardPrimaryTwo,foreign:U.memberSecondary} as const
type Who=keyof typeof people
const uuid=(value:unknown)=>{expect(value,'actual returned UUID').toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i);return value as string}
export async function prepareRuntimeGroupJourney(){
 expect(process.env.QA_TEST_ENV).toBe('true');expect(process.env.UE_ENVIRONMENT).toBe('local');expect(process.env.UE_CANONICAL_BOOTSTRAP_V2).toBe('1')
 const operator=ownedRuntimeOperatorUrl(),fixture=readRuntimeFixtureAuth(operator),candidateSha=process.env.UE_RUNTIME_CANDIDATE_SHA
 if(!fixture||!candidateSha||! /^[0-9a-f]{40}$/.test(candidateSha))throw Error('Actual current candidate and private canonical fixture required')
 const db=ownedRuntimeOperatorClient()
 try{await db.connect();await db.query('BEGIN READ ONLY');expect((await db.query("SELECT current_setting('transaction_read_only') AS mode")).rows[0].mode).toBe('on')}
 catch(error){try{await db.end()}catch(closeError){throw new AggregateError([error,closeError],'Demo02 observer initialization and close failed')}throw error}
 const runId=randomUUID(),contexts=new Map<Who,APIRequestContext>(),ownedRules:string[]=[],ownedMandates:string[]=[]
 const api=async(who:Who)=>{let context=contexts.get(who);if(!context){const person=people[who];context=await runtimeRequestAs(person.userId,person.orgId);contexts.set(who,context)}return context}
 const post=async(who:Who,url:string,data:unknown={})=>packetObject(await packetPayload(await(await api(who)).post(url,{data})))
 const decide=async(who:'first'|'second',requestId:string)=>uuid((await post(who,`/api/governance/authority/approvals/${requestId}/decisions`,{decision:'approved'})).decisionId)
 const rule=async(domain:string,operation:string)=>{
  const existing=await packetPayload(await(await api('issuer')).get('/api/governance/authority/rules'));if(!Array.isArray(existing))throw Error('Actual authority rules required')
  const active=existing.map(packetObject).filter(row=>row.domain===domain&&row.operation===operation&&row.status==='active');expect(active.length,'never replace an institutional rule').toBeLessThanOrEqual(1);if(active.length)return
  const template=DEFAULT_ISSUANCE_TEMPLATES.find(row=>row.domain===domain&&row.operation===operation);if(!template)throw Error('Existing canonical rule template required')
  const {rationale:_rationale,...body}=template,draft=await post('issuer','/api/governance/authority/rules',body),id=uuid((draft.ruleIds as unknown[])[0]);ownedRules.push(id)
  const approval=await post('issuer',`/api/governance/authority/rules/${id}/adoption`,{sourceInstrument:`SYNTHETIC Demo02 ${runId}; no institutional attestation`,namedApproverIds:[people.first.userId,people.second.userId]})
  const requestId=uuid(approval.approvalRequestId);await decide('first',requestId);await decide('second',requestId);await post('first',`/api/governance/authority/rules/${id}/activate`,{approvalRequestId:requestId})
 }
 let closed=false,designationId:string|null=null
 const cleanup=async()=>{
  if(closed)return
  closed=true
  const failures:unknown[]=[],attempt=async(label:string,work:()=>Promise<unknown>)=>{try{await work()}catch(cause){failures.push(new Error(label,{cause}))}}
  if(designationId)await attempt('Owned Demo02 designation revocation failed',()=>api('admin').then(context=>context.delete(`/api/triage-designations?designationId=${designationId}`)).then(response=>packetPayload(response)))
  for(const id of [...ownedMandates].reverse())await attempt('Owned Demo02 mandate revocation failed',()=>post('issuer',`/api/governance/authority/mandates/${id}/state`,{change:'revoke'}))
  for(const id of [...ownedRules].reverse())await attempt('Owned Demo02 rule retirement failed',()=>post('issuer',`/api/governance/authority/rules/${id}/retire`))
  await attempt('Owned Demo02 observer rollback failed',()=>db.query('ROLLBACK'))
  await attempt('Owned Demo02 observer close failed',()=>db.end())
  for(const context of contexts.values())await attempt('Owned Demo02 authenticated context close failed',()=>context.dispose())
  if(failures.length)throw new AggregateError(failures,'Owned Demo02 cleanup was incomplete; every remaining action was attempted')
 }
 try{
  const servedBuild=packetObject(await packetPayload(await(await api('member')).get('/api/version')));expect(servedBuild).toMatchObject({app:'union-eyes',gitSha:candidateSha})
  for(const [domain,operation] of [['case_assignment','issue'],['supervisory','issue'],['supervisory','revoke']])await rule(domain,operation)
  const group=await post('member','/api/grievances',{type:'group',title:`Synthetic group consent ${runId}`,description:`SYNTHETIC QA group preparation ${runId}. No actual dispute, consent, signature or institutional filing.`,employerName:'Synthetic employer portion'})
  const caseId=uuid(group.id);expect(group).toMatchObject({type:'group',status:'draft',isGroupGrievance:true})
  designationId=uuid((await post('admin','/api/triage-designations',{scope:'cases',userId:people.handler.userId,expiresAt:new Date(Date.now()+3600000).toISOString()})).id)
  const queue=await packetPayload(await(await api('handler')).get('/api/grievances?status=intakes'));if(!Array.isArray(queue))throw Error('Actual triage queue required')
  const triage=queue.map(packetObject).find(row=>row.id===caseId);expect(triage).toMatchObject({id:caseId,accessScope:'intake_triage',status:'draft'})
  expect(Object.keys(triage!).sort()).toEqual(['id','grievanceNumber','type','status','priority','createdAt','accessScope'].sort())
  const before=await(await api('handler')).get(`/api/grievances/${caseId}`);expect([403,404]).toContain(before.status())
  const now=Date.now(),mandateId=randomUUID(),fields={holderUserId:people.coordinator.userId,kind:'supervisory',powers:['read','assign'],scope:{resourceIds:[caseId]},sourceInstrument:`SYNTHETIC exact Demo02 ${runId}; no outside legal authority`,effectiveAt:new Date(now-5000).toISOString(),expiresAt:new Date(now+3600000).toISOString()}
  const approval=await post('issuer',`/api/governance/authority/mandates/${mandateId}/approval-request`,{...fields,namedApproverIds:[people.second.userId]}),requestId=uuid(approval.approvalRequestId)
  await decide('second',requestId);await post('issuer','/api/governance/authority/mandates',{...fields,id:mandateId,approvalRequestId:requestId});ownedMandates.push(mandateId);await post('coordinator',`/api/governance/authority/mandates/${mandateId}/accept`)
  const profiles=packetObject(await packetPayload(await(await api('admin')).get('/api/assignment-profiles')))
  if(!Array.isArray(profiles.profiles))throw Error('Actual matching profiles required')
  const existing=profiles.profiles.map(packetObject).filter(row=>row.userId===people.handler.userId);expect(existing.length).toBeLessThanOrEqual(1)
  const profile=existing.length?existing[0]:packetObject(await packetPayload(await(await api('admin')).put('/api/assignment-profiles',{data:{userId:people.handler.userId,specialization:'general',maxCaseload:100,active:true}})))
  expect(profile).toMatchObject({userId:people.handler.userId,active:true});const profileId=uuid(profile.id)
  await packetPayload(await(await api('coordinator')).patch(`/api/grievances/${caseId}/assign`,{data:{stewardId:profileId}}))
  const effective=packetObject(packetObject(await packetPayload(await(await api('handler')).get(`/api/grievances/${caseId}/access`))).effectiveAccess)
  expect(effective).toMatchObject({canViewCase:true,isPrimaryOwner:true,canUploadDocuments:true,canTransition:true})
  const assigned=(await db.query("SELECT r.id::text,r.principal_user_id,r.granted_by,r.origin,r.status FROM ue_authority_resource_relationships r WHERE r.organization_id=$1 AND r.resource_id=$2 AND r.principal_user_id=$3 AND r.relation IN ('owner','assignee') AND r.status='active'",[people.handler.orgId,caseId,people.handler.userId])).rows
  expect(assigned).toHaveLength(1);expect(assigned[0]).toMatchObject({principal_user_id:people.handler.userId,granted_by:people.coordinator.userId,origin:'explicit',status:'active'})
  const unrelatedCase=await post('member','/api/cases/intake',{memberId:people.member.userId,caseType:'discipline',priority:'medium',title:`Unrelated Demo02 ${runId}`,description:`Unrelated synthetic private case ${runId}`,incidentDate:new Date().toISOString().slice(0,10),location:'Synthetic workplace'})
  const unrelatedCaseId=uuid(unrelatedCase.claimId),unrelated=await(await api('handler')).get(`/api/cases/${unrelatedCaseId}`);expect([403,404]).toContain(unrelated.status())
  return{runId,caseId,organizationId:people.handler.orgId,people,api,post,db,servedBuild,candidateSha,databaseFingerprint:fixture.databaseFingerprint,mandateId,assignment:assigned[0],triage,unrelatedCaseId,negativeStatus:{beforeAssignment:before.status(),unrelatedCase:unrelated.status()},cleanup}
 }catch(error){try{await cleanup()}catch(cleanupError){throw new AggregateError([error,cleanupError],'Demo02 preparation and its attempted cleanup failed')}throw error}
}
