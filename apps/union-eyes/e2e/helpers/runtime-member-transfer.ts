/** Completes the documentary transfer beside the actual Demo03 transmittal.
 * Real invitation/MFA onboarding is separate; the transfer never moves access or cases. */
import {honouringRateLimits} from './rate-limit-client'
import {createHash,randomUUID} from 'node:crypto'
import {readFileSync,statSync} from 'node:fs'
import path from 'node:path'
import {ownedRuntimeOperatorClient} from '../../scripts/runtime/owned-fixture-client'
import {expect,request,type Browser,type APIRequestContext,type TestInfo} from '@playwright/test'
import {computeTotp} from '@nzila/platform-auth/mfa'
import {ownedRuntimeOperatorUrl,readRuntimeFixtureAuth} from '../../scripts/runtime/fixture-auth'
import {UE_TEST_USERS as U} from '../../tests/fixtures/test-users'
import {UE_TEST_ORGS} from '../../tests/fixtures/test-orgs'
import {packetObject,packetPayload,type RuntimePacketJourney,type PreparedRuntimePacket} from './runtime-packet-journey'
import {runtimeRequestAs} from './runtime-auth'
import {runtimeRequestInOrganization,selectRuntimeOrganization,loginRuntimePageInOrganization} from './runtime-organization-auth'
import {registerOptionalCookieRejection} from './auth'
import {checkFrozenDemoPage,bindFrozenDemoBrowserContext} from './frozen-demo-runtime'

export async function completeRuntimeMemberTransfer(input:{journey:RuntimePacketJourney;packet:PreparedRuntimePacket;locale:'en-CA'|'fr-CA';browser:Browser;viewport:{width:number;height:number};info:TestInfo}){
 const {journey,packet,locale,browser,viewport,info}=input,source=journey.organizationId,destination=UE_TEST_ORGS.proceduralRefusal.id
 const operator=ownedRuntimeOperatorUrl(),fixture=readRuntimeFixtureAuth(operator),directory=process.env.UE_RUNTIME_STATE_DIR
 if(!fixture||!directory||!path.isAbsolute(directory))throw Error('Private current canonical fixture required')
 const db=ownedRuntimeOperatorClient(),clients:APIRequestContext[]=[],failures:unknown[]=[]
 let connected=false,originalFailure:unknown
 try{
  await db.connect();connected=true;await db.query('BEGIN READ ONLY');expect((await db.query("SELECT current_setting('transaction_read_only') AS mode")).rows[0].mode).toBe('on')
  const sourceAdmin=await runtimeRequestAs(U.adminPrimary.userId,source);clients.push(sourceAdmin)
  const destinationAdmin=await runtimeRequestAs(U.procedureAdopter.userId,destination);clients.push(destinationAdmin)
  const members=(await db.query('SELECT id::text FROM organization_members WHERE organization_id=$1 AND user_id=$2 AND deleted_at IS NULL',[source,U.memberPrimary.userId])).rows;expect(members).toHaveLength(1)
  const memberId=String(members[0].id),operationId=randomUUID(),effectiveFrom=new Date().toISOString(),reference=`SYNTHETIC Demo03 ${journey.runId} ${locale}`
  const authority=async()=>(await db.query('SELECT organization_id::text,user_id,role,is_active FROM user_management.organization_users WHERE user_id=$1 ORDER BY organization_id',[U.memberPrimary.userId])).rows
  const caseRows=async()=>(await db.query('SELECT organization_id::text,claim_id::text,member_id FROM claims WHERE claim_id=$1 ORDER BY organization_id',[packet.caseId])).rows
  const initial={authority:await authority(),cases:await caseRows()};expect(initial.cases).toEqual([{organization_id:source,claim_id:packet.caseId,member_id:U.memberPrimary.userId}])
  const command={operationId,memberId,destinationOrganizationId:destination,effectiveFrom,evidenceRef:reference,consentEvidenceRef:`SYNTHETIC alternate consent fixture ${journey.runId} ${locale}`,note:'Owned synthetic documentary allocation only; no actual institutional attestation, account move or case transfer.'}
  const proposed=packetObject(await packetPayload(await sourceAdmin.post('/api/membership-transfers',{data:command}))),event=packetObject(proposed.event),transferId=String(event.transferId)
  expect(event).toMatchObject({action:'requested',revision:1,memberUserId:U.memberPrimary.userId,sourceOrganizationId:source,destinationOrganizationId:destination})
  const replay=packetObject(await packetPayload(await sourceAdmin.post('/api/membership-transfers',{data:command})));expect(replay).toMatchObject({replay:true,event:{id:event.id,transferId}})
  const sourceReviewed=packetObject(await packetPayload(await sourceAdmin.post(`/api/membership-transfers/${transferId}`,{data:{operationId:randomUUID(),action:'source_reviewed',expectedRevision:1,evidenceRef:reference+' source_reviewed',note:null}})))
  expect(sourceReviewed).toMatchObject({event:{transferId,action:'source_reviewed',revision:2}})
  expect(await authority()).toEqual(initial.authority);expect(await caseRows()).toEqual(initial.cases)
  let invitationId:string|null=null,onboarding:'ACTUAL_INVITATION_ACCEPTED_WITH_MFA'|'CURRENT_PRIOR_OWNED_INVITATION_READBACK'='CURRENT_PRIOR_OWNED_INVITATION_READBACK'
  const prior=(await db.query('SELECT role,is_active FROM user_management.organization_users WHERE organization_id=$1 AND user_id=$2',[destination,U.memberPrimary.userId])).rows
  const negativeStatus:Record<string,number>={}
  if(!prior.length){
   const observations=async()=>({events:(await db.query('SELECT id::text,revision,action FROM ue_member_transfer_events WHERE transfer_id=$1 ORDER BY revision',[transferId])).rows,audits:(await db.query('SELECT id::text,action,resource_id FROM audit_logs WHERE resource_id IN(SELECT id::text FROM ue_member_transfer_events WHERE transfer_id=$1) ORDER BY id',[transferId])).rows})
   const beforeRefusal=await observations();expect(beforeRefusal.events.map(row=>row.revision)).toEqual([1,2]);expect(beforeRefusal.audits).toHaveLength(2)
   const missing=await destinationAdmin.post(`/api/membership-transfers/${transferId}`,{data:{operationId:randomUUID(),action:'destination_confirmed',expectedRevision:2,evidenceRef:reference+' destination_confirmed',note:null}});expect([403,409]).toContain(missing.status());negativeStatus.beforeDestinationOnboarding=missing.status()
   expect(await observations(),'the same otherwise-current transition writes no partial event/audit before onboarding').toEqual(beforeRefusal)
   const invitation=packetObject(await packetPayload(await destinationAdmin.post('/api/auth/invite/create',{data:{email:U.memberPrimary.email,role:'member'}}),[201]));invitationId=String(invitation.inviteId)
   const stored=(await db.query('SELECT token_hash,accepted_at FROM user_management.invites WHERE id=$1 AND organization_id=$2 AND email=$3',[invitationId,destination,U.memberPrimary.email])).rows;expect(stored).toHaveLength(1);expect(stored[0].accepted_at).toBeNull()
   const outbox=path.join(directory,'invitation-outbox.jsonl');expect(statSync(outbox).mode&0o077).toBe(0)
   const delivered=readFileSync(outbox,'utf8').trim().split('\n').filter(Boolean).map(line=>packetObject(JSON.parse(line))).find(row=>row.to===U.memberPrimary.email&&typeof row.token==='string'&&createHash('sha256').update(row.token).digest('hex')===stored[0].token_hash)
   if(!delivered||typeof delivered.token!=='string')throw Error('Actual private fixture invitation bearer not found')
   const guest=honouringRateLimits(await request.newContext({baseURL:process.env.PLAYWRIGHT_BASE_URL}));clients.push(guest)
   const accepted=packetObject(await packetPayload(await guest.post('/api/auth/invite/accept',{data:{token:delivered.token,firstName:U.memberPrimary.firstName,lastName:U.memberPrimary.lastName}})))
   expect(accepted).toMatchObject({requiresMfa:true,user:{id:U.memberPrimary.userId,organizationId:destination,role:'member'}});expect(typeof accepted.challengeToken).toBe('string')
   const secret=fixture.users[U.memberPrimary.userId]?.mfaSecret;if(!secret)throw Error('Existing private MFA fixture required')
   const mfa=packetObject(await packetPayload(await guest.post('/api/auth/mfa/challenge',{data:{challengeToken:accepted.challengeToken,code:computeTotp(secret)}})));expect(mfa).toMatchObject({ok:true,userId:U.memberPrimary.userId})
   await selectRuntimeOrganization(guest,destination);await packetPayload(await guest.post('/api/members/self/bootstrap',{data:{}}))
   onboarding='ACTUAL_INVITATION_ACCEPTED_WITH_MFA'
  }else{
   expect(prior).toEqual([{role:'member',is_active:true}])
   const accepted=(await db.query('SELECT id::text FROM user_management.invites WHERE organization_id=$1 AND accepted_user_id=$2 AND accepted_at IS NOT NULL ORDER BY accepted_at DESC LIMIT 1',[destination,U.memberPrimary.userId])).rows;expect(accepted).toHaveLength(1);invitationId=accepted[0].id
   const member=await runtimeRequestInOrganization(U.memberPrimary.userId,destination);clients.push(member);await packetPayload(await member.post('/api/members/self/bootstrap',{data:{}}))
  }
  const before={authority:await authority(),cases:await caseRows()};expect(before.cases).toEqual([{organization_id:source,claim_id:packet.caseId,member_id:U.memberPrimary.userId}])
  expect(before.authority.filter(row=>row.organization_id!==destination)).toEqual(initial.authority.filter(row=>row.organization_id!==destination))
  const actions:Record<string,unknown>[]=[packetObject(sourceReviewed.event)]
  for(const [index,action,client] of [[2,'destination_confirmed',destinationAdmin],[3,'completed',destinationAdmin]] as const){
   const actual=packetObject(await packetPayload(await client.post(`/api/membership-transfers/${transferId}`,{data:{operationId:randomUUID(),action,expectedRevision:index,evidenceRef:reference+' '+action,note:null}})))
   expect(actual).toMatchObject({event:{transferId,action,revision:index+1}});actions.push(packetObject(actual.event))
  }
  expect(await authority()).toEqual(before.authority);expect(await caseRows()).toEqual(before.cases)
  const records=(await db.query("SELECT e.id::text,e.action,e.revision,e.source_organization_id::text,e.destination_organization_id::text,e.member_user_id,e.effective_from::text,e.recorded_by,a.organization_id::text AS audited_in,a.content_hash FROM ue_member_transfer_events e JOIN audit_logs a ON a.resource_id=e.id::text AND a.action='member.transfer.'||e.action AND a.xmin=e.xmin WHERE e.transfer_id=$1 ORDER BY e.revision",[transferId])).rows
  expect((await db.query('SELECT id::text,revision FROM ue_member_transfer_events WHERE transfer_id=$1 ORDER BY revision',[transferId])).rows).toEqual(records.map(row=>({id:row.id,revision:row.revision})))
  expect(records.map(row=>[row.action,row.revision])).toEqual([['requested',1],['source_reviewed',2],['destination_confirmed',3],['completed',4]])
  for(const row of records){expect(row).toMatchObject({source_organization_id:source,destination_organization_id:destination,member_user_id:U.memberPrimary.userId});expect(row.content_hash).toMatch(/^[0-9a-f]{64}$/)}
  const foreign=await runtimeRequestAs(U.memberSecondary.userId,U.memberSecondary.orgId);clients.push(foreign)
  const foreignView=packetObject(await packetPayload(await foreign.get('/api/membership-transfers')));expect(Array.isArray(foreignView.events)).toBe(true);expect((foreignView.events as unknown[]).map(packetObject).some(row=>row.transferId===transferId)).toBe(false)
  const denied=await foreign.post(`/api/membership-transfers/${transferId}`,{data:{operationId:randomUUID(),action:'completed',expectedRevision:4,evidenceRef:reference,note:null}});expect([403,404]).toContain(denied.status());negativeStatus.otherBranchTransfer=denied.status()
  const issuer=await journey.api('issuer'),listed=await packetPayload(await issuer.get('/api/cases'));if(!Array.isArray(listed))throw Error('Actual case list required')
  const visible=listed.map(packetObject).filter(row=>!row.triageOnly),stats=packetObject(await packetPayload(await issuer.get('/api/dashboard/stats')))
  expect(visible.some(row=>row.claimId===packet.caseId)).toBe(true)
  // Independent expectation for this freshly referred, still-filed local cohort.
  const activePrimary=new Set(['submitted','under_review','assigned','investigation','pending_documentation']),resolvedPrimary=new Set(['resolved','closed','rejected','denied']),activeFormal=new Set(['draft','new','filed','acknowledged','investigating','response_due','response_received','escalated','mediation','arbitration']),resolvedFormal=new Set(['settled','withdrawn','denied','closed','converted','closed_no_case'])
  const coherent=new Map(visible.map(row=>{const referred=row.resolutionOutcome==='escalated_to_grievance',id=referred?row.formalGrievanceId:row.claimId,status=String(referred?row.formalGrievanceStatus:row.status);if(typeof id!=='string')throw Error('Actual formal identity required');return[id,{active:(referred?activeFormal:activePrimary).has(status),resolved:(referred?resolvedFormal:resolvedPrimary).has(status),priority:row.priority}]}))
  expect(stats).toMatchObject({activeClaims:[...coherent.values()].filter(row=>row.active).length,resolvedCases:[...coherent.values()].filter(row=>row.resolved).length,highPriorityClaims:[...coherent.values()].filter(row=>row.active&&['high','critical'].includes(String(row.priority))).length})
  const otherCase=await(await journey.api('foreign')).get(`/api/cases/${packet.caseId}`);expect([403,404]).toContain(otherCase.status());negativeStatus.otherBranchCase=otherCase.status()
  const context=await browser.newContext({viewport,baseURL:process.env.PLAYWRIGHT_BASE_URL})
  try{
   const page=await context.newPage();await registerOptionalCookieRejection(page);await loginRuntimePageInOrganization(page,U.adminPrimary.userId,source)
   const response=await page.goto(`/${locale}/dashboard/members/${memberId}`,{waitUntil:'domcontentloaded'});expect(response?.status()).toBeLessThan(400)
   bindFrozenDemoBrowserContext(page,info,locale)
   const region=page.getByRole('region',{name:locale==='fr-CA'?'Affectation et transferts de section':'Branch allocation and transfers',exact:true});await expect(region).toBeVisible()
   const current=region.locator('article').filter({hasText:reference+' completed'});await expect(current).toBeVisible();await current.locator('summary').press('Enter');await expect(current).toContainText(reference+' source_reviewed');await expect(current).toContainText(reference+' destination_confirmed')
   await expect(region).toContainText(locale==='fr-CA'?'Ce parcours ne modifie pas l’accès au portail.':'This workflow does not change portal access.');await checkFrozenDemoPage(page)
  }finally{await context.close()}
  return{transferId,memberId,sourceOrganizationId:source,destinationOrganizationId:destination,effectiveFrom,invitationId,onboarding,mailDelivery:'LOCAL_BEARER_OUTBOX_ONLY_NOT_EXTERNAL_DELIVERY',records,actions,accountAuthorityChangedByTransfer:false,sourceCasesPreserved:true,aggregate:{scope:'CALLER_AUTHORIZED_LOCAL_CASES_ONLY',stats,visibleCaseIds:visible.map(row=>row.claimId)},negativeStatus,institutionalAttestation:'NOT_ASSERTED'}
 }catch(error){originalFailure=error;throw error}
 finally{
  if(connected)try{await db.query('ROLLBACK')}catch(error){failures.push(error)}
  try{await db.end()}catch(error){failures.push(error)}
  for(const client of clients)try{await client.dispose()}catch(error){failures.push(error)}
  if(failures.length)throw new AggregateError(originalFailure?[originalFailure,...failures]:failures,'Demo03 transfer observer/context cleanup failed')
 }
}
