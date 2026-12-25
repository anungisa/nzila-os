/** Owned served fixture producer. Every business mutation uses the actual authenticated HTTP/kernel ceremony.
 * No direct database writes, age changes, role cookies, provider substitutions or invented packet rows. */
import { randomUUID } from 'node:crypto'
import { expect, type APIRequestContext, type APIResponse } from '@playwright/test'
import { DEFAULT_ISSUANCE_TEMPLATES } from '../../lib/authority/issuance'
import { PacketLifecycleViewSchema } from '../../lib/representation-workflows/packet-lifecycle-contract'
import { ownedRuntimeOperatorUrl, readRuntimeFixtureAuth } from '../../scripts/runtime/fixture-auth'
import { UE_TEST_USERS as U } from '../../tests/fixtures/test-users'
import { UE_TEST_ORGS } from '../../tests/fixtures/test-orgs'
import { runtimeRequestAs } from './runtime-auth'

const org=UE_TEST_ORGS.primary.id
const people={member:U.memberPrimary,issuer:U.executivePrimary,vice:U.governanceApprover,reviewer:U.financePreparer,coordinator:U.officerPrimary,recipient:U.labourRelationsPrimary,foreign:U.memberSecondary} as const
type Who=keyof typeof people
type Row=Record<string,unknown>
export const packetObject=(value:unknown):Row=>{expect(value&&typeof value==='object'&&!Array.isArray(value),'actual object receipt').toBeTruthy();return value as Row}
const identifier=(value:unknown)=>{expect(value,'actual returned UUID').toMatch(/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i);return value as string}
export async function packetPayload(response:Pick<APIResponse,'status'|'json'>,allowed=[200,201]):Promise<unknown>{
 expect(allowed,'actual HTTP success; never an error-page substitute').toContain(response.status())
 let value:unknown=await response.json()
 for(let depth=0;depth<3&&value&&typeof value==='object'&&!Array.isArray(value);depth++){
  const row=value as Row;expect(row.success,'no false success envelope').not.toBe(false)
  if(!('data'in row))break;value=row.data
 }
 return value
}
export type PreparedRuntimePacket={caseId:string;packetId:string;packetSha256:string;handoffRecordId:string;recipientUserId:string}

export async function prepareRuntimePacketJourney(count:number){
 expect(process.env.QA_TEST_ENV).toBe('true');expect(process.env.UE_ENVIRONMENT).toBe('local');expect(process.env.UE_CANONICAL_BOOTSTRAP_V2).toBe('1')
 expect(count).toBeGreaterThan(0);expect(count).toBeLessThanOrEqual(4)
 const fixture=readRuntimeFixtureAuth(ownedRuntimeOperatorUrl());expect(fixture,'private canonical fixture provenance').toBeTruthy()
 const candidateSha=process.env.UE_RUNTIME_CANDIDATE_SHA??process.env.GITHUB_SHA
 expect(candidateSha,'explicit candidate SHA for reproducible HTTP/DB receipts').toMatch(/^[a-f0-9]{40}$/i)
 const runId=randomUUID(),contexts=new Map<Who,APIRequestContext>(),ownedRules:string[]=[],ownedMandates:string[]=[]
 let delegationId:string|null=null,closed=false
 const api=async(who:Who)=>{let ctx=contexts.get(who);if(!ctx){const p=people[who];ctx=await runtimeRequestAs(p.userId,p.orgId,{'x-ue-expected-organization':p.orgId});contexts.set(who,ctx)}return ctx}
 const post=async(who:Who,url:string,body:unknown={})=>packetObject(await packetPayload(await(await api(who)).post(url,{data:body})))
 const get=async(who:Who,url:string)=>packetPayload(await(await api(who)).get(url))
 const decide=async(who:'vice'|'reviewer',requestId:string)=>{
  const result=await post(who,`/api/governance/authority/approvals/${requestId}/decisions`,{decision:'approved'})
  identifier(result.decisionId)
 }
 const ensureRule=async(domain:string,operation:string)=>{
  const existing=await get('issuer','/api/governance/authority/rules');expect(Array.isArray(existing)).toBe(true)
  const active=(existing as Row[]).filter(r=>r.domain===domain&&r.operation===operation&&r.status==='active')
  expect(active.length,'never replace or reinterpret an existing institutional rule').toBeLessThanOrEqual(1)
  if(active.length)return
  const template=DEFAULT_ISSUANCE_TEMPLATES.find(r=>r.domain===domain&&r.operation===operation);expect(template,'existing canonical rule template').toBeTruthy()
  const {rationale:_rationale,...body}=template!
  const draft=await post('issuer','/api/governance/authority/rules',body)
  expect(draft.status).toBe('draft');const ruleId=identifier((draft.ruleIds as unknown[])[0]);ownedRules.push(ruleId)
  const proposed=await post('issuer',`/api/governance/authority/rules/${ruleId}/adoption`,{sourceInstrument:`SYNTHETIC owned packet fixture ${runId}; not institutional qualification`,namedApproverIds:[people.vice.userId,people.reviewer.userId]})
  const requestId=identifier(proposed.approvalRequestId);await decide('vice',requestId);await decide('reviewer',requestId)
  await post('vice',`/api/governance/authority/rules/${ruleId}/activate`,{approvalRequestId:requestId})
 }
 const issue=async(holder:'vice'|'coordinator',kind:'executive_office'|'supervisory',powers:string[],resourceIds?:string[])=>{
  const id=randomUUID(),now=Date.now(),fields={holderUserId:people[holder].userId,kind,powers,...(resourceIds?{scope:{resourceIds}}:{}),
   sourceInstrument:`SYNTHETIC exact packet cohort ${runId}; no outside legal authority`,effectiveAt:new Date(now-5000).toISOString(),expiresAt:new Date(now+3600000).toISOString()}
  const request=await post('issuer',`/api/governance/authority/mandates/${id}/approval-request`,{...fields,namedApproverIds:[people.reviewer.userId]})
  const requestId=identifier(request.approvalRequestId);await decide('reviewer',requestId)
  const issued=await post('issuer','/api/governance/authority/mandates',{...fields,id,approvalRequestId:requestId});expect(issued.mandateId).toBe(id);ownedMandates.push(id)
  const accepted=await post(holder,`/api/governance/authority/mandates/${id}/accept`);expect(accepted.mandateId).toBe(id)
  return id
 }
 const lifecycle=async(who:Who,packet:PreparedRuntimePacket)=>PacketLifecycleViewSchema.parse(await get(who,`/api/grievances/${packet.caseId}/handoff-packets/${packet.packetId}/lifecycle`))
 const cleanup=async()=>{
  if(closed)return
  try{
   if(delegationId)await post('vice',`/api/governance/authority/delegations/${delegationId}/revoke`)
   for(const id of [...ownedMandates].reverse())await post('issuer',`/api/governance/authority/mandates/${id}/state`,{change:'revoke'})
   const grants=await get('issuer','/api/governance/authority/mandates');expect(Array.isArray(grants)).toBe(true)
   for(const id of ownedMandates)expect((grants as Row[]).find(r=>r.id===id)?.status,'own authority is closed by real readback').toBe('revoked')
   for(const id of [...ownedRules].reverse())await post('issuer',`/api/governance/authority/rules/${id}/retire`)
   closed=true
  }finally{for(const ctx of contexts.values())await ctx.dispose()}
 }
 try{
  const servedBuild=packetObject(await get('issuer','/api/version'))
  expect(servedBuild.app).toBe('union-eyes');expect(servedBuild.gitSha, 'served build identity must name the selected source candidate').toBe(candidateSha)
  const health=await(await api('issuer')).get('/api/health');expect(health.status()).toBe(200)
  const healthBody=packetObject(await health.json());expect(healthBody.ok).toBe(true)
  for(const key of ['database','auth','catalogAuthority'])expect(packetObject(packetObject(healthBody.checks)[key]).status).toBe('ok')
  for(const [domain,operation] of [['case_assignment','issue'],['supervisory','issue'],['supervisory','revoke'],['executive_office','issue'],['executive_office','revoke'],['delegation','issue'],['delegation','revoke']] as const)await ensureRule(domain,operation)
  const caseIds:string[]=[]
  for(let index=0;index<count;index++){
   const filed=await post('member','/api/cases/intake',{memberId:people.member.userId,caseType:'discipline',priority:'medium',title:`Synthetic packet ${runId} ${index}`,
    description:'Owned synthetic packet accessibility cohort; no actual dispute or institutional deadline.',incidentDate:new Date().toISOString().slice(0,10),location:'Owned synthetic fixture'})
   caseIds.push(identifier(filed.claimId))
  }
  const supervisionId=await issue('coordinator','supervisory',['read','assign'],caseIds)
  await issue('vice','executive_office',['approve'])
  const now=Date.now(),delegation=await post('vice','/api/governance/authority/delegations',{delegateUserId:people.issuer.userId,office:`Synthetic explicit case signature ${runId}`,
   actions:['case:sign_on_behalf'],resourceTypes:['case'],effectiveAt:new Date(now-5000).toISOString(),expiresAt:new Date(now+3600000).toISOString()})
  delegationId=identifier(delegation.delegationId);await post('issuer',`/api/governance/authority/delegations/${delegationId}/accept`)
  const packets:PreparedRuntimePacket[]=[]
  for(const caseId of caseIds){
   await post('coordinator',`/api/cases/${caseId}/assign`,{assigneeId:people.issuer.userId,reason:`Exact independently scoped packet fixture ${runId}`})
   const formal=await post('issuer',`/api/cases/${caseId}/escalate`,{priority:'medium',notes:`Synthetic formal continuation for packet ${runId}`})
   expect(packetObject(formal.grievance).id,'formal identity must be the actual governed same-case continuation').toBe(caseId)
   const ungranted = await (await api('recipient')).get(`/api/grievances/${caseId}`)
   expect([403,404], 'professional identity alone grants no file access').toContain(ungranted.status())
   await post('coordinator',`/api/grievances/${caseId}/access`,{userId:people.recipient.userId,accessRole:'secondary_lro',purpose:'joint_representation',canComment:true,canEditCaseNotes:true,expiresAt:new Date(Date.now()+3600000).toISOString()})
   const scopedAccess=packetObject(await get('recipient',`/api/grievances/${caseId}/access`))
   expect(packetObject(scopedAccess.effectiveAccess)).toMatchObject({canViewCase:true,isSecondaryCollaborator:true,accessRole:'secondary_lro',canEditCaseNotes:true,canManageAssignments:false})
   const handoff=await post('issuer',`/api/grievances/${caseId}/representation-records`,{kind:'final_level_handoff',parentRecordId:null,
    payload:{signedOnDay:new Date().toISOString().slice(0,10),signingDelegationId:delegationId,receivingComponentRef:`Owned synthetic recipient ${people.recipient.userId}`,packetDocumentRefs:[`case:${caseId}`],summary:`Synthetic signed documentary handoff ${runId}; no external delivery claim`}})
   const handoffRecordId=identifier(handoff.recordId)
   const assembled=await post('issuer',`/api/grievances/${caseId}/handoff-packets`,{recipientUserId:people.recipient.userId,handoffRecordId})
   const manifest=packetObject(assembled.manifest),packetId=identifier(assembled.packetId),packetSha256=manifest.packetSha256 as string
   expect(packetSha256).toMatch(/^[a-f0-9]{64}$/);expect(manifest.version).toBe('ue-handoff-packet/2')
   expect(packetObject(manifest.contentPolicy)).toMatchObject({mode:'internal',purpose:'final_level_handoff'})
   const packet={caseId,packetId,packetSha256,handoffRecordId,recipientUserId:people.recipient.userId};packets.push(packet)
   expect(await lifecycle('issuer',packet)).toMatchObject({packetSha256,records:[],permissions:{canSign:true,canAcknowledge:false},delivery:'not_asserted'})
   expect(await lifecycle('recipient',packet)).toMatchObject({packetSha256,records:[],permissions:{canSign:false,canAcknowledge:false}})
  }
  return{runId,candidateSha,servedBuild,organizationId:org,fingerprint:fixture!.databaseFingerprint,packets,people,api,post,get,lifecycle,cleanup,supervisionId}
 }catch(error){await cleanup().catch(()=>undefined);throw error}
}
export type RuntimePacketJourney=Awaited<ReturnType<typeof prepareRuntimePacketJourney>>
