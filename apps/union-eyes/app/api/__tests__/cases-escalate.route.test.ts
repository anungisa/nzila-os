import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest'
import {NextRequest} from 'next/server'
import {PgDialect} from 'drizzle-orm/pg-core'
import {sql,type SQL} from 'drizzle-orm'
const caseId='11111111-1111-4111-8111-111111111111',org='22222222-2222-4222-8222-222222222222'
const member='33333333-3333-4333-8333-333333333333',staff='44444444-4444-4444-8444-444444444444'
const m=vi.hoisted(()=>({actor:vi.fn(),find:vi.fn(),withRLS:vi.fn(),updateStatus:vi.fn(),proof:vi.fn(),scope:vi.fn(),mirror:vi.fn(),
 select:vi.fn(),insert:vi.fn(),update:vi.fn(),where:vi.fn(),insertValues:vi.fn(),audit:vi.fn(),executor:{query:vi.fn()},deps:{},
 evaluate:vi.fn(),settle:vi.fn(),inspect:vi.fn(),updateSet:vi.fn(),canonical:vi.fn(),readReceipt:vi.fn(),verifyReceipt:vi.fn(),
 enqueue:vi.fn(),registered:vi.fn()}))
vi.mock('@/lib/api/framework',()=>({withApi:(_cfg:unknown,handler:(ctx:unknown)=>Promise<unknown>)=>(request:Request,ctx:{params?:object}={})=>handler({request,userId:'44444444-4444-4444-8444-444444444444',organizationId:'22222222-2222-4222-8222-222222222222',params:ctx.params??{caseId:'11111111-1111-4111-8111-111111111111'}})}))
vi.mock('@/lib/cases/case-authorization',()=>({
 getCaseActor:m.actor,findReadableCase:m.find,
 caseReferenceScope:(organizationId:string,reference:string)=>sql`organization_id = ${organizationId} AND claim_id = ${reference}`,
}))
vi.mock('@/lib/db/with-rls-context',()=>({withRLSContext:m.withRLS}))
vi.mock('@/lib/auth/canonical-bootstrap',()=>({currentStateContextEnabled:m.canonical}))
vi.mock('@/lib/audit/decision-proof-registry',()=>({enqueueDecisionProof:m.enqueue}))
const registryPresent = vi.hoisted(() => vi.fn())
vi.mock('@/lib/audit/decision-proof-registry-runtime',()=>({
 decisionProofRegistryPresentIn:registryPresent,inspectRegisteredCaseProofs:m.registered,
}))
vi.mock('@/lib/cases/escalation-receipt',async original=>({...(await original<typeof import('@/lib/cases/escalation-receipt')>()),
 readCanonicalEscalationReceiptIn:m.readReceipt,verifyCanonicalEscalationReceipt:m.verifyReceipt}))
vi.mock('@/lib/authority/store/route-adapter',()=>({drizzleExecutor:()=>m.executor,kernelDeps:m.deps}))
vi.mock('@/lib/authority/store/case-scope',()=>({ensureCaseAuthorityScope:m.scope,bindCaseGrievanceMirror:m.mirror}))
vi.mock('@/lib/procedural-rules/grievance-procedure',()=>({currentBinding:vi.fn(async()=>null),selectedWorkflowRuleIn:vi.fn(async()=>null),transferPrimaryProcedureIn:vi.fn(async()=>({bindingId:'formal-binding',copiedFacts:2}))}));
vi.mock('@/lib/procedural-rules/case-workflow',()=>({prepareGrievanceWorkflowIn:vi.fn(async()=>({allowed:true,mode:'legacy',calculations:[]}))}));
// Isolate the final archive service; its genuine SQL/audit/parent guards are separate storage tests.
vi.mock('@/lib/cases/formalization',()=>({completePrimaryFormalizationIn:vi.fn(async()=>undefined)}));
vi.mock('@/lib/workflow-engine',()=>({updateClaimStatusById:m.updateStatus}))
vi.mock('@/lib/audit/atomic-audit',()=>({persistAtomicAudit:m.audit}))
// The real nonmutating evaluator, observed; only proof finalization is replaced.
vi.mock('@nzila/decision-core',async original=>({...(await original<typeof import('@nzila/decision-core')>()),enforceDecision:m.proof,evaluateDecision:m.evaluate}))
vi.mock('@/lib/audit/platform-decision-obligation',async original=>({...(await original<typeof import('@/lib/audit/platform-decision-obligation')>()),settlePlatformDecisionProof:m.settle,inspectPlatformDecisionProof:m.inspect}))
vi.mock('@nzila/nar',async original=>({...(await original<typeof import('@nzila/nar')>()),createNarProofAdapter:vi.fn(),getNarSigningSecret:vi.fn()}))
vi.mock('@nzila/db/platform',()=>({platformDb:{}}))
const realDecisionCore=await vi.importActual<typeof import('@nzila/decision-core')>('@nzila/decision-core')
const {POST}=await import('../cases/[caseId]/escalate/route')
const request=()=>new NextRequest(`http://localhost/api/cases/${caseId}/escalate`,{method:'POST',body:JSON.stringify({notes:'private legal reason',priority:'high'})})
const baseClaim={claimId:caseId,id:'internal',organizationId:org,status:'investigation',claimType:'grievance_pay',
 description:'Verified member submission',priority:'medium',memberId:member,claimNumber:'CLM-1',metadata:{}}
function selection(rows:unknown[]){
 const chain={limit:(_n:number)=>chain,for:vi.fn(async()=>rows),then:(yes:(v:unknown)=>unknown,no?:(e:unknown)=>unknown)=>Promise.resolve(rows).then(yes,no)}
 return {from:()=>({where:(condition:unknown)=>{m.where(condition);return chain}})}
}
const tx={select:m.select,insert:m.insert,update:m.update}
beforeEach(()=>{
 vi.clearAllMocks();m.actor.mockResolvedValue({userId:staff,organizationId:org,role:'steward'})
 vi.stubEnv('UE_DECISION_PROOF_REGISTRY_MODE', 'dual');m.enqueue.mockResolvedValue(undefined);m.registered.mockResolvedValue(new Map())
 registryPresent.mockResolvedValue(true)
 m.canonical.mockReturnValue(false);m.readReceipt.mockResolvedValue(null);m.verifyReceipt.mockResolvedValue(null)
 m.find.mockResolvedValue({claimId:caseId,organizationId:org,visibility:'internal'});m.scope.mockResolvedValue({});m.mirror.mockResolvedValue(undefined)
 m.proof.mockResolvedValue({allowed:true,decision:{id:'proof'}});m.updateStatus.mockResolvedValue({success:true});m.audit.mockResolvedValue(undefined)
 const rows:unknown[][]=[[baseClaim],[]]
 m.select.mockImplementation(()=>selection(rows.shift()??[]))
 m.withRLS.mockImplementation(async fn=>fn(tx))
 m.insert.mockImplementation(()=>({values:(value:unknown)=>{m.insertValues(value);return {returning:async()=>[{...value as object,id:caseId,grievanceNumber:'GRV-1'}],then:(yes:(v:unknown)=>unknown)=>Promise.resolve(undefined).then(yes)}}}))
 m.update.mockReturnValue({set:(value:unknown)=>{m.updateSet(value);return {where:async()=>[]}}})
 m.evaluate.mockImplementation(realDecisionCore.evaluateDecision)
 m.settle.mockImplementation(async(committed?:{decisionId:string})=>committed?.decisionId?({status:'recorded',decisionId:committed.decisionId,result:{decision:{id:committed.decisionId}}}):null)
 m.inspect.mockResolvedValue(null)
})
afterEach(()=>vi.unstubAllEnvs())
describe('escalation preserves one logical kernel case',()=>{
 it('enrolls the completed escalation in dual mode without sealing it from the request',async()=>{
  vi.stubEnv('UE_DECISION_PROOF_REGISTRY_MODE','dual')
  const response=await POST(request()) as Response
  expect(response.status).toBe(202)
  expect(await response.json()).toMatchObject({grievance:{id:caseId,status:'filed'},decisionProof:{state:'pending',resubmissionRequired:false}})
  expect(m.enqueue).toHaveBeenCalledExactlyOnceWith(m.executor,{organizationId:org,claimId:caseId,operation:'escalation',actorId:staff},
   expect.objectContaining({decisionType:'union.case.escalated'}))
  expect(m.settle).not.toHaveBeenCalled()
 })
 it.each(['legacy', 'dual'])('refuses new escalation without durable enrollment (%s)',async mode=>{
  vi.stubEnv('UE_DECISION_PROOF_REGISTRY_MODE',mode)
  registryPresent.mockResolvedValue(mode==='legacy')
  await expect(POST(request())).rejects.toThrow('DURABLE_ENROLLMENT_NOT_ADMITTED')
  expect(m.scope).not.toHaveBeenCalled();expect(m.insert).not.toHaveBeenCalled();expect(m.settle).not.toHaveBeenCalled()
 })
 it('refuses a missing case reference',async()=>{expect((await POST(request(),{params:{}}) as Response).status).toBe(400)})
 it('refuses an unreadable case before a proof or write',async()=>{
  m.find.mockResolvedValueOnce(null);expect((await POST(request()) as Response).status).toBe(404)
  expect(m.proof).not.toHaveBeenCalled();expect(m.insert).not.toHaveBeenCalled()
 })
 it('binds canonical parent before creating a same-ID mirror, preserving actual member identity and restricted reasons',async()=>{
  const response=await (await POST(request()) as Response).json()
  expect(response).toMatchObject({claim:{claimId:caseId},grievance:{id:caseId}})
  expect(m.find).toHaveBeenCalledWith(tx,expect.objectContaining({userId:staff,organizationId:org}),caseId,false,'case:transition')
  expect(m.scope).toHaveBeenCalledWith(m.executor,m.deps,{organizationId:org,caseId,actorUserId:staff})
  expect(m.insertValues.mock.calls[0][0]).toMatchObject({id:caseId,representedMemberUserId:member,createdBy:staff,organizationId:org})
  expect(m.insertValues.mock.calls[0][0]).not.toHaveProperty('grievantName')
  expect(m.insertValues.mock.calls[0][0]).not.toHaveProperty('grievantId')
  expect(m.mirror).toHaveBeenCalledWith(m.executor,m.deps,{organizationId:org,caseId,actorUserId:staff})
  expect(m.insertValues.mock.calls[1][0].notes).not.toContain('private legal reason')
  expect(m.audit).toHaveBeenCalledWith(tx,expect.objectContaining({details:expect.objectContaining({kernelIdentity:caseId,reason:'private legal reason'})}))
  expect(new PgDialect().sqlToQuery(m.where.mock.calls[0][0] as SQL).params).toEqual([org,caseId])
  expect(m.scope.mock.invocationCallOrder[0]).toBeLessThan(m.insert.mock.invocationCallOrder[0])
 })
 it('refuses an unrelated existing same-ID grievance without attaching, overwriting or granting scope',async()=>{
  m.select.mockReset();const rows=[[baseClaim],[{id:caseId}]];m.select.mockImplementation(()=>selection(rows.shift()??[]))
  expect((await POST(request()) as Response).status).toBe(422)
  expect(m.scope).not.toHaveBeenCalled();expect(m.insert).not.toHaveBeenCalled();expect(m.updateStatus).not.toHaveBeenCalled()
 })
 it('rechecks the live relationship inside the locked mutation transaction',async()=>{
  m.find.mockResolvedValueOnce(null)
  expect((await POST(request()) as Response).status).toBe(404);expect(m.insert).not.toHaveBeenCalled()
 })
 it('propagates failure to bind canonical provenance before any business insertion',async()=>{
  m.scope.mockRejectedValue(new Error('scope unavailable'))
  await expect(POST(request())).rejects.toThrow('scope unavailable');expect(m.insert).not.toHaveBeenCalled()
 })
 it('permits one result under serialized competing retries and never creates a second mirror',async()=>{
  const current={...baseClaim};let exists=false,tail=Promise.resolve()
  m.select.mockImplementation((projection?:unknown)=>selection(projection?(exists?[{id:caseId}]:[]):[{...current}]))
  m.withRLS.mockImplementation(async fn=>{const previous=tail;let release!:()=>void;tail=new Promise<void>(resolve=>{release=resolve});await previous;try{return await fn(tx)}finally{release()}})
  m.insertValues.mockImplementation(()=>{exists=true})
  m.updateStatus.mockImplementation(async()=>{current.status='resolved';return {success:true}})
  const results=await Promise.all([POST(request()),POST(request())])
  expect(results.filter(v=>(v as Response).status===422 || (v as Response).status===400)).toHaveLength(1)
  expect(m.insertValues.mock.calls.filter(([v])=>v.id===caseId)).toHaveLength(1)
  expect(m.audit.mock.calls.filter(([,entry])=>entry.action==='case.escalate_to_grievance')).toHaveLength(1)
  expect(m.audit.mock.calls.filter(([,entry])=>entry.action==='grievance.status_change')).toHaveLength(1)
  expect(m.audit).toHaveBeenCalledTimes(2)
 })
 it('preserves a nonUUID canonical member principal without UUID/profile substitution',async()=>{
  const legacy={...baseClaim,memberId:'canonical-member-principal-opaque'}
  const rows=[[legacy],[]];m.select.mockImplementation(()=>selection(rows.shift()??[]))
  await POST(request())
  expect(m.insertValues.mock.calls[0][0]).toMatchObject({representedMemberUserId:'canonical-member-principal-opaque'})
  expect(m.insertValues.mock.calls[0][0]).not.toHaveProperty('grievantId')
 })

 it('binds one decision to the locked case and the formal procedure outcome, then settles after commit',async()=>{
  m.find.mockResolvedValueOnce({claimId:caseId,authority:[{kind:'assignment',id:'verified-assignment'}]})
  const response=await (await POST(request()) as Response).json()
  expect(m.proof).not.toHaveBeenCalled()
  expect(m.evaluate.mock.invocationCallOrder[0]).toBeGreaterThan(m.insert.mock.invocationCallOrder[0])
  const [serialized]=new PgDialect().sqlToQuery(m.updateSet.mock.calls.at(-1)![0].metadata as SQL).params
  const envelope=JSON.parse(String(serialized)).escalationDecisionProof
  expect(envelope).toMatchObject({system:'platform-nar',version:'ue.platform-decision-envelope.v1',decisionId:expect.stringMatching(/^[0-9a-f-]{36}$/),
   decision:{resourceId:caseId,input:{caseId,grievanceId:caseId,reason:'governed_primary_formal_referral',authority:[{kind:'assignment',id:'verified-assignment'}],
     procedureBindingId:'formal-binding',priority:'high',formalStatus:'filed',sourceStatus:'investigation',requestDigest:expect.stringMatching(/^[0-9a-f]{64}$/)},
     actor:{id:staff},outcome:{status:'approved'}}})
  expect(JSON.stringify(envelope)).not.toContain('private legal reason')
  // The committed envelope is settled exactly; there is no second evaluation from the request.
  expect(m.settle).not.toHaveBeenCalled()
  expect(m.enqueue.mock.calls.at(-1)?.[2]).toEqual(envelope)
  expect(m.evaluate).toHaveBeenCalledOnce()
  expect(m.enqueue).toHaveBeenCalledOnce()
  expect(response.decisionProof).toMatchObject({state:'pending',status:'pending',decisionId:envelope.decisionId})
  expect(response.decision).toMatchObject({id:envelope.decisionId})
 })
 it('reports a committed escalation with an unsettled proof as 202 pending',async()=>{
  m.settle.mockImplementation(async(committed?:{decisionId:string})=>committed?.decisionId?({status:'pending',decisionId:committed.decisionId}):null)
  const response=await POST(request()) as Response
  expect(response.status).toBe(202)
  expect(await response.json()).toMatchObject({grievance:{id:caseId},decisionProof:{state:'pending',resubmissionRequired:false}})
 })
 it('recovers a committed escalation by read only, without evaluating or settling it again',async()=>{
  const {authorizePlatformDecision}=await import('@/lib/audit/platform-decision-obligation')
  const original=authorizePlatformDecision('union.case.escalated',caseId,{organizationId:org,resourceId:caseId,actionType:'case:escalate',
   actor:{id:staff,type:'user',authorityScope:['case:escalate']},authorityScope:['case:escalate'],input:{caseId,reason:'original reason'},
   policy:{id:'labour.case.escalation',version:'1.0.0',domain:'labour'}},{operation:'POST /api/cases/[caseId]/escalate'})
  const committed={...baseClaim,status:'resolved',resolutionOutcome:'escalated_to_grievance',metadata:{escalationDecisionProof:original}}
  m.select.mockReset();const rows=[[committed],[{id:caseId,grievanceNumber:'GRV-1',status:'filed',type:'individual'}]];m.select.mockImplementation(()=>selection(rows.shift()??[]))
  m.inspect.mockResolvedValue({status:'pending',decisionId:original.decisionId})
  const response=await POST(request()) as Response
  expect(response.status).toBe(202)
  expect(await response.json()).toMatchObject({replayed:true,grievance:{id:caseId},decisionProof:{state:'pending',resubmissionRequired:false}})
  expect(m.inspect).toHaveBeenCalledExactlyOnceWith(original, { requireProviderObject: true })
  expect(m.settle).not.toHaveBeenCalled()
  expect(m.find).not.toHaveBeenCalledWith(expect.anything(),expect.anything(),expect.anything(),expect.anything(),'case:transition')
  expect(m.insert).not.toHaveBeenCalled()
  expect(m.update).not.toHaveBeenCalled()
  expect(m.audit).not.toHaveBeenCalled()
 })
 it('binds the original canonical operation audit and final proof to the same decision identity',async()=>{
  m.canonical.mockReturnValue(true)
  m.proof.mockImplementation(async (input:{decisionId:string})=>({allowed:true,decision:{id:input.decisionId,proof:{verified:true}}}))
  await expect(POST(request())).resolves.toMatchObject({claim:{claimId:caseId},grievance:{id:caseId}})
  const id=m.proof.mock.calls[0][0].decisionId
  expect(id).toMatch(/^[0-9a-f-]{36}$/)
  expect(m.audit).toHaveBeenCalledWith(tx,expect.objectContaining({action:'case.escalate_to_grievance',details:expect.objectContaining({
    escalationDecisionId:id,receiptVersion:'ue.case.escalation-receipt.v1',formalStatus:'filed',
  })}))
  expect(m.proof.mock.calls[0][0].input).toMatchObject({grievanceId:caseId,grievanceNumber:'GRV-1',formalStatus:'filed'})
  expect(m.settle).not.toHaveBeenCalled()
 })
 it('recovers a registered escalation on a replica configured for legacy writes',async()=>{
  const committed={...baseClaim,status:'resolved',resolutionOutcome:'escalated_to_grievance'}
  const rows=[[committed],[{id:caseId,grievanceNumber:'GRV-1',status:'filed',type:'individual'}]]
  m.select.mockImplementation(()=>selection(rows.shift()??[]))
  registryPresent.mockResolvedValue(true)
  m.registered.mockResolvedValue(new Map([['escalation',{status:'pending',decisionId:'registered-proof'}]]))
  const response=await POST(request()) as Response
  expect(response.status).toBe(202)
  expect(await response.json()).toMatchObject({replayed:true,decisionProof:{state:'pending',decisionId:'registered-proof'}})
  expect(m.registered).toHaveBeenCalledExactlyOnceWith(org,caseId,'escalation')
  expect(m.settle).not.toHaveBeenCalled();expect(m.inspect).not.toHaveBeenCalled();expect(m.update).not.toHaveBeenCalled()
 })
 it('returns the original canonical receipt alongside the current grievance without starting a new action',async()=>{
  m.canonical.mockReturnValue(true)
  const committed={...baseClaim,status:'resolved',resolutionOutcome:'escalated_to_grievance'}
  const rows=[[committed],[{id:caseId,grievanceNumber:'GRV-1',status:'closed',type:'individual'}]]
  m.select.mockImplementation(()=>selection(rows.shift()??[]))
  const receipt={decisionId:'original-decision',proofAuditId:'proof-row',formalStatus:'filed'}
  m.readReceipt.mockResolvedValue({original:'read-only snapshot'})
  m.verifyReceipt.mockResolvedValue(receipt)
  await expect(POST(request())).resolves.toMatchObject({replayed:true,grievance:{status:'closed'},
    escalationReceipt:receipt,decisionProof:{state:'verified',decisionId:'original-decision'}})
  expect(m.verifyReceipt).toHaveBeenCalledExactlyOnceWith({original:'read-only snapshot'})
  expect(m.proof).not.toHaveBeenCalled();expect(m.update).not.toHaveBeenCalled();expect(m.audit).not.toHaveBeenCalled()
 })
 it('reports pre-receipt canonical recovery as committed but requiring evidence reconciliation',async()=>{
  m.canonical.mockReturnValue(true)
  const committed={...baseClaim,status:'resolved',resolutionOutcome:'escalated_to_grievance'}
  const rows=[[committed],[{id:caseId,grievanceNumber:'GRV-1',status:'filed',type:'individual'}]]
  m.select.mockImplementation(()=>selection(rows.shift()??[]))
  const response=await POST(request()) as Response
  expect(response.status).toBe(202)
  expect(await response.json()).toMatchObject({replayed:true,grievance:{id:caseId},
    decisionProof:{state:'reconciliation_required',resubmissionRequired:false}})
  expect(m.proof).not.toHaveBeenCalled();expect(m.update).not.toHaveBeenCalled()
 })
})
