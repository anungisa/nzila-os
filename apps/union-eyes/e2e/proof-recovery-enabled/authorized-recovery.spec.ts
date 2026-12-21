/** Real served recovery ceremony. Default admission-only; explicit frozen qualified-provider
 * mode additionally runs one exact real worker attempt and independently verifies custody.
 * No fabricated producers, terminal resets, scheduler or business mutation replay. */
import {test,expect} from '@playwright/test'
import {loginRuntimePage} from '../helpers/runtime-auth'
import {registerOptionalCookieRejection} from '../helpers/auth'
import {BASE,ORG,PEOPLE,openEnabledProofFixture,type EnabledFixture,type Producer} from './fixture'
import {requireViewportProfile} from './viewport-profile'
import {assertRecoveryExperience} from './experience'

let f:EnabledFixture
test.describe.configure({mode:'serial'})
test.beforeAll(async({},info)=>{
 expect(info.project.name).toBe(`enabled-${requireViewportProfile(process.env.UE_PROOF_RECOVERY_VIEWPORT_PROFILE)}`)
 f=await openEnabledProofFixture()
})
test.afterAll(async()=>{await f?.close()})
const labels={en:{title:'Governed proof recovery',open:'Review proof obligations',inspect:'Inspect',refresh:'Refresh proof evidence',
 evidence:'Opaque remediation evidence reference',propose:'Request independent recovery review',admit:'Admit approved recovery',retained:'Original obligation and prior attempts are retained.',admitted:'Recovery admitted'},
 fr:{title:'Rétablissement gouverné des preuves',open:'Examiner les obligations de preuve',inspect:'Examiner',refresh:'Actualiser les preuves',
 evidence:'Référence opaque de la preuve corrective',propose:'Demander un examen indépendant',admit:'Admettre le rétablissement approuvé',retained:'L’obligation originale et les tentatives antérieures sont conservées.',admitted:'Rétablissement admis'}}as const
async function detail(p:Producer){const response=await(await f.api('actor')).get(`${BASE}/${p.decisionId}`);expect(response.status()).toBe(200);return(await response.json()).data}
async function refuseAdmission(p:Producer,id:string,status=409){
 const before=await f.baseline(p),response=await(await f.api('actor')).post(`${BASE}/${p.decisionId}/recovery/${id}/admit`,{data:{}})
 expect(response.status(),await response.text()).toBe(status)
 expect(await f.baseline(p),'refusal cannot replay the original case or reset its producer').toEqual(before)
 expect(await f.rows('SELECT id FROM ue_decision_proof_recovery_attempts WHERE decision_id=$1',[p.decisionId])).toEqual([])
}

for(const locale of ['en','fr']as const)test(`enabled-recovery ${locale}: real UI proposal, two independent approvals, admission, retained readback and exact replay`,async({page},info)=>{
 if(f.settlementOwner)test.setTimeout(660000)
 const p=f.manifest.producerFixtures[locale],l=labels[locale],mandate=await f.grant(p),before=await f.baseline(p)
 try{
  await registerOptionalCookieRejection(page);await loginRuntimePage(page,PEOPLE.actor.userId,ORG)
  await page.goto(`/${locale}/dashboard/operations/controls`,{waitUntil:'domcontentloaded'})
  const panel=page.getByRole('region',{name:l.title});await expect(panel).toBeVisible()
  await expect(panel.getByText(l.retained,{exact:true})).toBeVisible()
  await panel.getByRole('button',{name:l.open,exact:true}).click()
  const ownRow=panel.getByRole('listitem').filter({hasText:p.decisionId})
  await expect(ownRow).toHaveCount(1);await ownRow.getByRole('button',{name:l.inspect,exact:true}).click()
  expect((await detail(p)).obligation).toMatchObject({eligible:true,status:'quarantined',recoveryGeneration:0,envelopeDigest:p.envelopeDigest})
  await panel.getByLabel(l.evidence,{exact:true}).fill(`owned-served:${locale}:verified-fixture-remediation`)
  await assertRecoveryExperience({page,panel,info,locale,profile:f.profile,phase:'proposal-ready'})
  await panel.getByLabel(l.evidence,{exact:true}).focus()
  await expect(panel.getByLabel(l.evidence,{exact:true})).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(panel.getByRole('button',{name:l.propose,exact:true})).toBeFocused()
  const proposed=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname===`${BASE}/${p.decisionId}/recovery`)
  await page.keyboard.press('Enter')
  const response=await proposed;expect(response.status(),await response.text()).toBe(201)
  const intent=response.request().postDataJSON(),receipt=(await response.json()).data
  expect(receipt.requestId).toBe(intent.operationId);expect(receipt.replayed).toBe(false)
  expect(intent).toMatchObject({envelopeDigest:p.envelopeDigest,baseGeneration:0,policyVersionId:f.policyVersionId,purpose:'provider_restored'})
  expect(intent.actorId).toBeUndefined();await refuseAdmission(p,receipt.requestId)
  expect(await f.rows('SELECT required_approvals,risk_class,subject_type,subject_id::text,named_approver_ids::text[] FROM ue_authority_approval_requests WHERE id=$1 AND organization_id=$2',[receipt.approvalRequestId,ORG]))
   .toEqual([{required_approvals:2,risk_class:'critical',subject_type:'decision_proof_recovery',subject_id:receipt.requestId,named_approver_ids:[PEOPLE.first.userId,PEOPLE.second.userId].sort()}])
  await f.vote('first',receipt.approvalRequestId);await refuseAdmission(p,receipt.requestId)
  await f.vote('second',receipt.approvalRequestId)
  const votes=await f.rows('SELECT approver_user_id,authority_line_user_id,delegation_id FROM ue_authority_approval_decisions WHERE organization_id=$1 AND approval_request_id=$2 ORDER BY approver_user_id',[ORG,receipt.approvalRequestId])
  expect(votes).toEqual([PEOPLE.first.userId,PEOPLE.second.userId].sort().map(id=>({approver_user_id:id,authority_line_user_id:id,delegation_id:null})))
  await panel.getByRole('button',{name:l.refresh,exact:true}).click()
  const admitted=page.waitForResponse(result=>result.request().method()==='POST'&&new URL(result.url()).pathname===`${BASE}/${p.decisionId}/recovery/${receipt.requestId}/admit`)
  await panel.getByRole('button',{name:l.admit,exact:true}).focus()
  await expect(panel.getByRole('button',{name:l.admit,exact:true})).toBeFocused()
  await page.keyboard.press('Enter')
  const accepted=await admitted;expect(accepted.status(),await accepted.text()).toBe(200)
  const admission=(await accepted.json()).data
  expect(admission).toMatchObject({recoveryAttemptId:receipt.requestId,decisionId:p.decisionId,generation:1,status:'pending',replayed:false})
  await expect(panel.getByRole('listitem').filter({hasText:l.admitted})).toHaveCount(1)
  await expect(panel.getByRole('button',{name:l.admit,exact:true})).toHaveCount(0)
  await assertRecoveryExperience({page,panel,info,locale,profile:f.profile,phase:'admitted-pending'})
  const observed=await detail(p)
  expect(observed.recoveryEnabled).toBe(true)
  expect(observed.obligation).toMatchObject({recoveryGeneration:1,status:'pending',attempts:0,lifetimeAttempts:expect.any(Number)})
  expect(observed.requests).toEqual(expect.arrayContaining([expect.objectContaining({id:receipt.requestId,state:'admitted'})]))
  expect(observed.history).toEqual(expect.arrayContaining([expect.objectContaining({event:'original_snapshot',generation:0}),expect.objectContaining({event:'recovery_admitted',generation:1,attempts:0})]))
  const replay=await f.call('actor',`${BASE}/${p.decisionId}/recovery/${receipt.requestId}/admit`)
  expect(replay).toMatchObject({...admission,replayed:true})
  const proposalReplay=await f.call('actor',`${BASE}/${p.decisionId}/recovery`,intent,201)
  expect(proposalReplay).toMatchObject({requestId:receipt.requestId,approvalRequestId:receipt.approvalRequestId,replayed:true})
  expect(await f.rows('SELECT id,generation,status,attempts,audit_record_id FROM ue_decision_proof_recovery_attempts WHERE decision_id=$1',[p.decisionId]))
   .toEqual([{id:receipt.requestId,generation:1,status:'pending',attempts:0,audit_record_id:null}])
  for(const[table,action]of [['ue_decision_proof_recovery_requests','decision_proof.recovery.propose'],['ue_decision_proof_recovery_attempts','decision_proof.recovery.admit']]){
   expect(await f.rows(`SELECT a.user_id,a.xmin=t.xmin AS atomic FROM ${table} t JOIN audit_logs a ON a.organization_id=t.organization_id
    AND a.resource_type=$3 AND a.resource_id=t.id::text AND a.action=$4 AND a.content_hash ~ '^[a-f0-9]{64}$'
    WHERE t.id=$1 AND t.organization_id=$2`,[receipt.requestId,ORG,table,action])).toEqual([{user_id:PEOPLE.actor.userId,atomic:true}])
  }
  expect(await f.baseline(p),'admission and replay preserve original business state and immutable producer').toEqual(before)
  await info.attach('admission-scope.json',{body:Buffer.from(JSON.stringify({decisionId:p.decisionId,requestId:receipt.requestId,generation:1,status:'pending',providerSettlementQualified:false,businessMutationReplayed:false,locale,viewportProfile:f.profile,consumptionMarker:f.consumptionMarker})),contentType:'application/json'})
  if(f.settlementOwner){
   expect(observed.custody?.state,'actual served prepared-settlement mode is required').toBe('absent')
   const settled=await f.runQualifiedSettlement(p,receipt.requestId)
   await info.attach('actual-provider-settlement.jsonl',{path:settled.receiptPath,contentType:'application/x-ndjson'})
   const refreshed=page.waitForResponse(r=>r.request().method()==='GET'&&new URL(r.url()).pathname===`${BASE}/${p.decisionId}`)
   await panel.getByRole('button',{name:l.refresh,exact:true}).click();expect((await refreshed).status()).toBe(200)
   const verified=await detail(p)
   expect(verified.obligation).toMatchObject({status:'settled',recoveryGeneration:1,attempts:1})
   expect(verified.custody).toMatchObject({state:'settled',providerVerification:'not_checked'})
   expect(verified.history).toEqual(expect.arrayContaining([expect.objectContaining({event:'settled',generation:1,status:'settled',attempts:1})]))
   await expect(panel.getByText(locale==='fr'?'Réglé':'Settled',{exact:false}).first()).toBeVisible()
   await assertRecoveryExperience({page,panel,info,locale,profile:f.profile,phase:'settled-verified'})
   const repeated=await f.runQualifiedSettlement(p,receipt.requestId,true)
   expect(repeated.auditRecordId).toBe(settled.auditRecordId)
   expect(repeated.worker).toMatchObject({attempted:0})
   await info.attach('actual-provider-settlement-replay.jsonl',{path:repeated.receiptPath,contentType:'application/x-ndjson'})
   expect(await f.baseline(p),'verified settlement preserves the original producer and business mutation').toEqual(before)
   await info.attach('settlement-scope.json',{body:Buffer.from(JSON.stringify({decisionId:p.decisionId,requestId:receipt.requestId,generation:1,status:'settled',providerSettlementQualified:true,
    providerReceiptSha256:settled.receiptSha256,replayReceiptSha256:repeated.receiptSha256,businessMutationReplayed:false,originalProducerRetained:true,locale,viewportProfile:f.profile})),contentType:'application/json'})
  }

 }finally{await f.revoke(mandate)}
})

test('enabled-recovery revoked authority: two retained approval votes cannot admit a generation after actual mandate revocation',async()=>{
 const p=f.manifest.producerFixtures.revoked,mandate=await f.grant(p),before=await f.baseline(p)
 const requested=await f.call('actor',`${BASE}/${p.decisionId}/recovery`,f.body(p),201)
 await f.vote('first',String(requested.approvalRequestId));await f.vote('second',String(requested.approvalRequestId))
 await f.revoke(mandate);await refuseAdmission(p,String(requested.requestId),403)
 const hidden=await(await f.api('actor')).get(`${BASE}/${p.decisionId}`);expect(hidden.status()).toBe(403)
 expect(await f.rows('SELECT status FROM ue_authority_approval_requests WHERE id=$1',[requested.approvalRequestId])).toEqual([{status:'satisfied'}])
 expect(await f.baseline(p)).toEqual(before)
})

test('enabled-recovery foreign actor: a real foreign MFA session cannot inspect, propose or substitute the expected tenant',async()=>{
 const p=f.manifest.producerFixtures.foreign,mandate=await f.grant(p),before=await f.baseline(p),foreign=await f.api('foreign')
 try{
  expect((await foreign.get(`${BASE}/${p.decisionId}`)).status()).toBe(403)
  expect((await foreign.post(`${BASE}/${p.decisionId}/recovery`,{data:f.body(p)})).status()).toBe(403)
  expect((await foreign.get(BASE,{headers:{'x-ue-expected-organization':ORG}})).status()).toBe(409)
  expect(await f.rows('SELECT id FROM ue_decision_proof_recovery_requests WHERE decision_id=$1',[p.decisionId])).toEqual([])
  expect(await f.baseline(p)).toEqual(before)
 }finally{await f.revoke(mandate)}
})
