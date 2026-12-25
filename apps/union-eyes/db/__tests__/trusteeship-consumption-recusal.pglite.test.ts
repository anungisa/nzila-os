/** Actual kernel votes/recusals/lifts and trusteeship transitions on an owned SQL component fixture; no native or institutional claim. */
import { compileTrusteeshipApprovalAuthoritySql,TRUSTEESHIP_APPROVAL_AUTHORITY_CATALOG_QUERY,trusteeshipApprovalAuthorityViolations } from '../auth/trusteeship-approval-authority'
import { assertAuthorityReadLock } from '../../lib/authority/store/read-lock'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { beforeEach,afterEach,expect,it,vi } from 'vitest'
import { ORG,ORG_B,U } from './authority-kernel-harness'
import { freshDb,kit } from './authority-kernel-testkit'
import { insertRecusal,recordApprovalDecision,openApprovalRequest } from '../../lib/authority/store/mutations'
import { liftRecusal,issueDelegation,acceptInstrument,revokeDelegationGoverned } from '../../lib/authority/store/lifecycle'
import { proposeTrusteeship,activateTrusteeship,requestTrusteeshipEnd,endTrusteeship } from '../../lib/authority/store/trusteeship'

let db:PGlite
let k:ReturnType<typeof kit>
const audit=vi.fn(async()=>{})
beforeEach(async()=>{
  audit.mockClear()
  db=await freshDb({canonicalAudit:true})
  k=kit(db)
  await k.asAdmin(async()=>{
    await db.exec('CREATE TABLE public.organizations(id uuid PRIMARY KEY)')
    await db.query('INSERT INTO public.organizations(id) VALUES($1),($2)',[ORG,ORG_B])
    await db.exec(readFileSync(new URL('../migrations-platform/0099_governance_trusteeships.sql',import.meta.url),'utf8'))
    await db.exec(`ALTER TABLE public.ue_governance_trusteeships ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.ue_governance_trusteeships FORCE ROW LEVEL SECURITY;
      CREATE POLICY component_trusteeship_tenant ON public.ue_governance_trusteeships TO union_eyes_runtime
        USING(organization_id::text=current_setting('app.current_org_id',true));
      GRANT SELECT,INSERT,UPDATE(status,activated_at,activated_by,end_approval_request_id,ended_at,ended_by,end_reason,restored_mandate_ids,revoked_mandate_ids)
        ON public.ue_governance_trusteeships TO union_eyes_runtime;`)
    await db.exec(compileTrusteeshipApprovalAuthoritySql())
  })
  await k.adoptDefaultRules(ORG,domain=>domain==='executive_office'||domain==='recusal'||domain==='delegation')
})
afterEach(async()=>{await db?.close()})

async function votedTrusteeship(cast=true,required=1){
  const office=await k.grantOffice(U.vp)
  const body={organizationId:ORG,proposerUserId:U.president,trusteeUserId:U.member,
    scope:{powers:['coordinate_governance_restoration']},sourceInstrument:'Synthetic independently approved temporary trusteeship',
    reason:'Synthetic post-vote recusal consumption regression',effectiveAt:new Date(Date.now()-60000),expiresAt:new Date(Date.now()+86400000),
    suspendMandateIds:[office],namedApproverIds:[U.treasurer]}
  const proposal=required===1?await k.as(U.president)(tx=>proposeTrusteeship(tx,k.deps,body,audit)):await k.as(U.president)(async tx=>{
    // A controlled higher-quorum initial source fixture; all subsequent votes use the actual kernel.
    const id=randomUUID(),request=randomUUID()
    await tx.query(`INSERT INTO ue_governance_trusteeships(id,organization_id,trustee_user_id,scope,source_instrument,reason,effective_at,expires_at,
      suspended_mandate_ids,proposed_by,approval_request_id) VALUES($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9::uuid[],$10,$11)`,
      [id,ORG,U.member,JSON.stringify(body.scope),body.sourceInstrument,body.reason,body.effectiveAt,body.expiresAt,[office],U.president,request])
    await openApprovalRequest(tx,{id:request,organizationId:ORG,subjectType:'trusteeship',subjectId:id,proposedBy:U.president,subjectAuthorId:U.member,
      requiredApprovals:required,riskClass:'medium',namedApproverIds:[U.treasurer,U.member2],adverseUserIds:[U.vp]})
    return{trusteeshipId:id,approvalRequestId:request}
  })
  const vote=(requestId:string)=>k.as(U.treasurer)(tx=>recordApprovalDecision(tx,k.deps,{organizationId:ORG,approvalRequestId:requestId,
    approverUserId:U.treasurer,decision:'approved'}))
  if(cast)await vote(proposal.approvalRequestId)
  const activate=()=>k.as(U.president)(tx=>activateTrusteeship(tx,k.deps,{organizationId:ORG,actorUserId:U.president,trusteeshipId:proposal.trusteeshipId},audit))
  return{office,proposal,vote,activate}
}

it.each(['activation','ending'] as const)('refuses trusteeship %s after a recorded approving line recuses, then consumes only after an independent governed lift',async phase=>{
  const f=await votedTrusteeship()
  let requestId:string=f.proposal.approvalRequestId
  let consume:()=>Promise<unknown>=f.activate
  if(phase==='ending'){
    await f.activate()
    await expect(k.as(U.president)(tx=>endTrusteeship(tx,k.deps,{organizationId:ORG,actorUserId:U.president,trusteeshipId:f.proposal.trusteeshipId,
      approvalRequestId:f.proposal.approvalRequestId,restore:[f.office],revoke:[],reason:'Initial activation vote cannot authorize an ending'},audit))).rejects.toThrow('APPROVAL_NOT_SATISFIED')
    const request=await k.as(U.president)(tx=>requestTrusteeshipEnd(tx,k.deps,{organizationId:ORG,actorUserId:U.president,
      trusteeshipId:f.proposal.trusteeshipId,namedApproverIds:[U.treasurer]}))
    requestId=request.approvalRequestId
    await f.vote(requestId)
    consume=()=>k.as(U.president)(tx=>endTrusteeship(tx,k.deps,{organizationId:ORG,actorUserId:U.president,trusteeshipId:f.proposal.trusteeshipId,
      approvalRequestId:requestId,restore:[f.office],revoke:[],reason:'Synthetic independently governed restoration'},audit))
  }
  const recusal=await k.as(U.treasurer)(tx=>insertRecusal(tx,{organizationId:ORG,principalUserId:U.treasurer,resourceType:'approval_request',
    resourceId:requestId,reason:'Synthetic conflict discovered after the recorded vote'}))
  // The canonical tenant runtime can see this other principal's restriction; review confidentiality is a separate policy family.
  expect((await k.as(U.president)(tx=>tx.query('SELECT id FROM ue_authority_recusals WHERE organization_id=$1 AND id=$2',[ORG,recusal]))).rows).toEqual([{id:recusal}])
  await expect(consume()).rejects.toThrow('APPROVAL_NOT_SATISFIED')
  const status=async()=>(await k.as(U.president)(tx=>tx.query<{status:string}>('SELECT status FROM ue_authority_mandates WHERE id=$1',[f.office]))).rows[0].status
  expect(await status()).toBe(phase==='activation'?'active':'suspended')
  await expect(k.as(U.treasurer)(tx=>liftRecusal(tx,k.deps,{organizationId:ORG,issuerUserId:U.treasurer,recusalId:recusal}))).rejects.toThrow()
  await expect(consume()).rejects.toThrow('APPROVAL_NOT_SATISFIED')
  await k.as(U.vp)(tx=>liftRecusal(tx,k.deps,{organizationId:ORG,issuerUserId:U.vp,recusalId:recusal}))
  await consume()
  expect(await status()).toBe(phase==='activation'?'suspended':'active')
})


const current=(tx:import('../../lib/authority/store/executor').SqlExecutor,org:string,id:string,request:string,phase:string,line:string|null=null)=>
  tx.query<{allowed:boolean}>('SELECT public.ue_trusteeship_approval_current($1,$2,$3,$4,$5) AS allowed',[org,id,request,phase,line]).then(r=>r.rows[0].allowed)

it('refuses a post-vote recusal hidden from the ordinary consuming actor by restrictive RLS',async()=>{
  const f=await votedTrusteeship()
  await k.asAdmin(()=>db.exec(`CREATE POLICY component_hidden_recusals ON public.ue_authority_recusals AS RESTRICTIVE FOR SELECT TO union_eyes_runtime
    USING(principal_user_id::text=current_setting('app.current_user_id',true))`))
  const recusal=await k.as(U.treasurer)(tx=>insertRecusal(tx,{organizationId:ORG,principalUserId:U.treasurer,resourceType:'approval_request',resourceId:f.proposal.approvalRequestId,reason:'Synthetic RLS-hidden post-vote conflict'}))
  expect((await k.as(U.president)(tx=>tx.query('SELECT id FROM ue_authority_recusals WHERE id=$1',[recusal]))).rows).toEqual([])
  expect(await k.as(U.president)(tx=>current(tx,ORG,f.proposal.trusteeshipId,f.proposal.approvalRequestId,'activate'))).toBe(false)
  await expect(f.activate()).rejects.toThrow('APPROVAL_NOT_SATISFIED')
  expect((await k.as(U.president)(tx=>tx.query<{status:string}>('SELECT status FROM ue_authority_mandates WHERE id=$1',[f.office]))).rows[0].status).toBe('active')
})

it('binds the closed boolean to the verified governed actor, exact tenant, stored subject, phase and recorded authority line',async()=>{
  const f=await votedTrusteeship()
  const read=(org:string=ORG,id:string=f.proposal.trusteeshipId,request:string=f.proposal.approvalRequestId,phase:string='activate',line:string|null=null)=>
    k.as(U.president)(tx=>current(tx,org,id,request,phase,line))
  expect(await read()).toBe(true)
  expect(await read(ORG,f.proposal.trusteeshipId,f.proposal.approvalRequestId,'activate',U.treasurer)).toBe(true)
  expect(await read(ORG_B)).toBe(false)
  expect(await read(ORG,randomUUID())).toBe(false)
  expect(await read(ORG,f.proposal.trusteeshipId,randomUUID())).toBe(false)
  const otherRequest=(await k.as(U.president)(tx=>tx.query<{id:string}>("SELECT id::text FROM ue_authority_approval_requests WHERE organization_id=$1 AND subject_type='rule_adoption' AND status='satisfied' LIMIT 1",[ORG]))).rows[0].id
  expect(await read(ORG,f.proposal.trusteeshipId,otherRequest)).toBe(false)
  expect(await read(ORG,f.proposal.trusteeshipId,f.proposal.approvalRequestId,'end')).toBe(false)
  expect(await read(ORG,f.proposal.trusteeshipId,f.proposal.approvalRequestId,'arbitrary_inspection')).toBe(false)
  expect(await read(ORG,f.proposal.trusteeshipId,f.proposal.approvalRequestId,'activate',U.member2)).toBe(false)
  expect(await k.as(U.member2)(tx=>current(tx,ORG,f.proposal.trusteeshipId,f.proposal.approvalRequestId,'activate',U.treasurer))).toBe(false)
  await k.as(U.president)(async tx=>{
    await tx.query("SELECT set_config('ue.trusteeship_people',$1,true),set_config('ue.trusteeship_org','previous-scope',true)",['{unrelated-private-principal}'])
    expect(await current(tx,ORG,f.proposal.trusteeshipId,f.proposal.approvalRequestId,'activate')).toBe(true)
    expect((await tx.query<{scope:string}>("SELECT current_setting('ue.trusteeship_org',true) AS scope")).rows[0].scope).toBe('previous-scope')
  })
})

it('fences the complete approval and affected-mandate census before current membership consumption in the original transaction',async()=>{
  const f=await votedTrusteeship()
  const fences:Array<{people:string[];resources:string[]}>=[]
  const deps={...k.deps,memberships:async(...args:Parameters<typeof k.deps.memberships>)=>{
    await assertAuthorityReadLock(args[0])
    return k.deps.memberships(...args)
  }}
  await k.as(U.president)(tx=>activateTrusteeship({query:async(text,params)=>{
    if(text.includes('/* ue.authority.read-lock */'))fences.push({people:params?.[0] as string[],resources:params?.[1] as string[]})
    return tx.query(text,params)
  }},deps,{organizationId:ORG,actorUserId:U.president,trusteeshipId:f.proposal.trusteeshipId},audit))
  expect(fences[0].people).toEqual(expect.arrayContaining([U.president,U.member,U.vp,U.treasurer]))
  expect(fences[0].resources).toEqual(expect.arrayContaining([f.proposal.trusteeshipId,f.proposal.approvalRequestId,f.office]))
  expect(fences[0].people).toEqual([...fences[0].people].sort())
  expect(fences[0].resources).toEqual([...fences[0].resources].sort())
})


it('checks the actual installed helper catalog and refuses PUBLIC execution, invoker semantics, cost drift and reader privilege edges',async()=>{
  const signature='public.ue_trusteeship_approval_current(uuid,uuid,uuid,text,text)'
  const inspect=()=>k.asAdmin(async()=>trusteeshipApprovalAuthorityViolations((await db.query<Record<string,unknown>>(TRUSTEESHIP_APPROVAL_AUTHORITY_CATALOG_QUERY)).rows))
  expect(await inspect()).toEqual([])
  for(const [tamper,restore] of [
    [`GRANT EXECUTE ON FUNCTION ${signature} TO PUBLIC`,`REVOKE EXECUTE ON FUNCTION ${signature} FROM PUBLIC`],
    [`ALTER FUNCTION ${signature} SECURITY INVOKER`,`ALTER FUNCTION ${signature} SECURITY DEFINER`],
    [`ALTER FUNCTION ${signature} COST 101`,`ALTER FUNCTION ${signature} COST 100`],
    ['GRANT nzila_auth_org_authority_reader TO union_eyes_runtime','REVOKE nzila_auth_org_authority_reader FROM union_eyes_runtime'],
    ['GRANT CREATE ON SCHEMA public TO nzila_auth_org_authority_reader','REVOKE CREATE ON SCHEMA public FROM nzila_auth_org_authority_reader'],
  ]){
    await k.asAdmin(()=>db.exec(tamper))
    try{expect((await inspect()).length).toBeGreaterThan(0)}finally{await k.asAdmin(()=>db.exec(restore))}
    expect(await inspect()).toEqual([])
  }
})


async function delegatedVoteFixture(required=1,expiresAt=new Date(Date.now()+86400000)){
  const f=await votedTrusteeship(false,required)
  await k.grantOffice(U.treasurer,U.president,U.vp)
  const issued=await k.as(U.treasurer)(tx=>issueDelegation(tx,k.deps,{organizationId:ORG,delegatorUserId:U.treasurer,delegateUserId:U.officer,
    office:'Synthetic secretary treasurer',actions:['governance:approve'],resourceTypes:['approval_request'],effectiveAt:new Date(Date.now()-60000),expiresAt}))
  await k.as(U.officer)(tx=>acceptInstrument(tx,{organizationId:ORG,instrumentType:'delegation',instrumentId:issued.delegationId,holderUserId:U.officer}))
  await k.as(U.officer)(tx=>recordApprovalDecision(tx,k.deps,{organizationId:ORG,approvalRequestId:f.proposal.approvalRequestId,
    approverUserId:U.officer,decision:'approved',delegationId:issued.delegationId}))
  return{...f,delegationId:issued.delegationId}
}

it('refuses a direct SQL vote that claims a different authority line without a delegation',async()=>{
  const f=await votedTrusteeship(false)
  await expect(k.as(U.officer)(tx=>tx.query(`INSERT INTO ue_authority_approval_decisions(organization_id,approval_request_id,approver_user_id,authority_line_user_id,decision)
    VALUES($1,$2,$3,$4,'approved')`,[ORG,f.proposal.approvalRequestId,U.officer,U.treasurer]))).rejects.toThrow('ue_authority_dec_line_chk')
  expect((await k.as(U.president)(tx=>tx.query<{status:string}>('SELECT status FROM ue_authority_approval_requests WHERE id=$1',[f.proposal.approvalRequestId]))).rows[0].status).toBe('open')
  expect(await k.as(U.president)(tx=>current(tx,ORG,f.proposal.trusteeshipId,f.proposal.approvalRequestId,'activate',U.treasurer))).toBe(false)
  await expect(f.activate()).rejects.toThrow('APPROVAL_NOT_SATISFIED')
})

it('consumes a legitimate accepted medium-risk delegated vote on its exact stored authority line',async()=>{
  const f=await delegatedVoteFixture()
  expect(await k.as(U.president)(tx=>current(tx,ORG,f.proposal.trusteeshipId,f.proposal.approvalRequestId,'activate',U.treasurer))).toBe(true)
  expect(await k.as(U.president)(tx=>current(tx,ORG,f.proposal.trusteeshipId,f.proposal.approvalRequestId,'activate',U.officer))).toBe(false)
  const conflict=await k.as(U.officer)(tx=>insertRecusal(tx,{organizationId:ORG,principalUserId:U.officer,resourceType:'approval_request',resourceId:f.proposal.approvalRequestId,
    reason:'Synthetic conflict of the actual delegated voter'}))
  await expect(f.activate()).rejects.toThrow('APPROVAL_NOT_SATISFIED')
  await k.as(U.vp)(tx=>liftRecusal(tx,k.deps,{organizationId:ORG,issuerUserId:U.vp,recusalId:conflict}))
  expect(await f.activate()).toMatchObject({status:'active',approvers:[U.treasurer]})
})

it('refuses consuming a recorded medium-risk vote after its delegation is revoked',async()=>{
  const f=await delegatedVoteFixture()
  await k.as(U.treasurer)(tx=>revokeDelegationGoverned(tx,k.deps,{organizationId:ORG,issuerUserId:U.treasurer,delegationId:f.delegationId}))
  await expect(f.activate()).rejects.toThrow('APPROVAL_NOT_SATISFIED')
})

it('uses the database clock to refuse consuming a recorded vote after its accepted delegation expires',async()=>{
  const expiresAt=new Date(Date.now()+8000)
  const f=await delegatedVoteFixture(1,expiresAt)
  expect(await k.as(U.president)(tx=>current(tx,ORG,f.proposal.trusteeshipId,f.proposal.approvalRequestId,'activate'))).toBe(true)
  const remaining=expiresAt.getTime()-Date.now()
  if(remaining>0)await new Promise(resolve=>setTimeout(resolve,remaining+30))
  await expect(f.activate()).rejects.toThrow('APPROVAL_NOT_SATISFIED')
})

it('refuses retained delegated-vote metadata falsely presented as high risk even when its stored quorum is satisfied',async()=>{
  const f=await delegatedVoteFixture(2)
  await k.as(U.member2)(tx=>recordApprovalDecision(tx,k.deps,{organizationId:ORG,approvalRequestId:f.proposal.approvalRequestId,approverUserId:U.member2,decision:'approved'}))
  const read=()=>k.as(U.president)(tx=>current(tx,ORG,f.proposal.trusteeshipId,f.proposal.approvalRequestId,'activate'))
  expect(await read()).toBe(true)
  // Deliberate malformed retained-source simulation in this owned disposable fixture; production request terms are immutable.
  const risk=async(value:string)=>k.asAdmin(async()=>{
    await db.exec('ALTER TABLE ue_authority_approval_requests DISABLE TRIGGER USER')
    try{await db.query('UPDATE ue_authority_approval_requests SET risk_class=$1 WHERE id=$2',[value,f.proposal.approvalRequestId])}
    finally{await db.exec('ALTER TABLE ue_authority_approval_requests ENABLE TRIGGER USER')}
  })
  await risk('high')
  try{expect(await read()).toBe(false);await expect(f.activate()).rejects.toThrow('APPROVAL_NOT_SATISFIED')}
  finally{await risk('medium')}
  expect(await read()).toBe(true)
})
