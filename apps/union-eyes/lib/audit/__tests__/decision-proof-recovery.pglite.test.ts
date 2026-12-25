/** Real authority-kernel mutations, source recovery guards/readers and canonical audit
 * on a controlled component database. No native socket/provider/browser claim.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ProofRecoveryInput } from '../decision-proof-recovery-contract'
import { compileProofRecoveryStorageSql } from '../../../db/auth/decision-proof-recovery-storage'
import { randomUUID } from 'node:crypto'
import type { SqlExecutor } from '../../authority/store/executor'
import type { PlatformDecisionSettlement } from '../platform-decision-obligation'
import { insertRecusal } from '../../authority/store/mutations'
import {instrumentContentHash} from '../../authority/store/governance-instruments'

vi.mock('@nzila/db/platform', () => ({ platformDb: {} }))
const { recoveryFixture } = await import('./decision-proof-recovery-testkit')
const { proposeProofRecovery, admitProofRecovery, readProofRecoveryDetails } = await import('../decision-proof-recovery')
const { processDecisionProofRecovery } = await import('../decision-proof-recovery-worker')
type Fixture = Awaited<ReturnType<typeof recoveryFixture>>
let f: Fixture | undefined
beforeEach(()=>vi.stubEnv('UE_CANONICAL_BOOTSTRAP_V2','1'))
afterEach(async()=>{await f?.db.close();f=undefined;vi.unstubAllEnvs()})
const setup=async(options:Parameters<typeof recoveryFixture>[1]={})=>f=await recoveryFixture(async db=>{await db.exec(compileProofRecoveryStorageSql())},options)
const propose=(x:Fixture,input:ProofRecoveryInput=x.input(),user=x.actor.userId,org=x.org)=>x.k.as(user,org)(tx=>proposeProofRecovery(tx,x.k.deps,{organizationId:org,userId:user},x.envelope.decisionId,input))
const admit=(x:Fixture,id:string,user=x.actor.userId,org=x.org)=>x.k.as(user,org)(tx=>admitProofRecovery(tx,x.k.deps,{organizationId:org,userId:user},x.envelope.decisionId,id))
const adminRows=<T=Record<string,unknown>>(x:Fixture,query:string,params:unknown[]=[])=>x.k.asAdmin(()=>x.db.query<T>(query,params)).then(result=>result.rows)
const admitted=async(x:Fixture,body=x.input())=>{const requested=await propose(x,body);await x.review(requested.approvalRequestId);return admit(x,requested.requestId)}
const pending=(x:Fixture):PlatformDecisionSettlement=>({status:'pending',decisionId:x.envelope.decisionId})
const verified=(x:Fixture):PlatformDecisionSettlement=>({status:'already_recorded',decisionId:x.envelope.decisionId,auditRecordId:randomUUID(),decision:x.envelope.decision,sealVerification:'current_key'})

it('proposes, independently approves twice and admits only the exact immutable obligation without replaying the business mutation',async()=>{
  const x=await setup(),before=await adminRows(x,'SELECT * FROM claims WHERE claim_id=$1',[x.claimId])
  const producer=await adminRows(x,'SELECT * FROM ue_decision_proof_obligations WHERE decision_id=$1',[x.envelope.decisionId])
  const input=x.input(),requested=await propose(x,input)
  // A refusal the caller can act on, not a fault: the served route answers 409 for it.
  await expect(admit(x,requested.requestId)).rejects.toMatchObject({code:'PRECONDITION',message:'PROOF_RECOVERY_CURRENT_APPROVAL_REQUIRED'})
  await x.review(requested.approvalRequestId)
  expect(await propose(x,input)).toMatchObject({requestId:requested.requestId,state:'approved',replayed:true})
  const admitted=await admit(x,requested.requestId)
  expect(admitted).toMatchObject({generation:1,status:'pending',replayed:false})
  expect(await admit(x,requested.requestId)).toMatchObject({...admitted,replayed:true})
  expect(await propose(x,input)).toMatchObject({requestId:requested.requestId,state:'admitted',replayed:true})
  expect(await adminRows(x,'SELECT * FROM claims WHERE claim_id=$1',[x.claimId])).toEqual(before)
  expect(await adminRows(x,'SELECT * FROM ue_decision_proof_obligations WHERE decision_id=$1',[x.envelope.decisionId])).toEqual(producer)
  const detail=await x.k.as(x.actor.userId)(tx=>readProofRecoveryDetails(tx,x.k.deps,x.actor,x.envelope.decisionId))
  expect(detail.obligation).toMatchObject({recoveryGeneration:1,status:'pending',lifetimeAttempts:1})
  expect(detail.history).toEqual(expect.arrayContaining([expect.objectContaining({event:'original_snapshot',generation:0,attempts:1}),expect.objectContaining({event:'recovery_admitted',generation:1,attempts:0})]))
  expect(JSON.stringify(detail)).not.toContain('Synthetic component fixture escalation')
},60000)

it('refuses unmandated administrators/actors and another organization before any recovery request or approval is inserted',async()=>{
  const x=await setup(),before=await adminRows(x,'SELECT count(*)::int n FROM ue_authority_approval_requests')
  await x.k.asAdmin(()=>x.db.query("UPDATE user_management.organization_users SET role='admin' WHERE user_id=$1",[x.U.member]))
  await expect(propose(x,x.input(),x.U.member)).rejects.toThrow()
  await expect(propose(x,x.input(),x.actor.userId,x.foreignOrg)).rejects.toThrow()
  expect(await adminRows(x,'SELECT count(*)::int n FROM ue_authority_approval_requests')).toEqual(before)
  expect(await adminRows(x,'SELECT id FROM ue_decision_proof_recovery_requests')).toEqual([])
},60000)

it('refuses envelope, terminal-generation and failure substitution; duplicate request IDs replay only the identical intent',async()=>{
  const x=await setup()
  for(const changed of [{envelopeDigest:'b'.repeat(64)},{baseGeneration:1},{expectedFailureCode:'LEDGER_READ_UNAVAILABLE_RETRY_EXHAUSTED'}]) {
    await expect(propose(x,x.input(changed))).rejects.toThrow(/STALE/)
  }
  const input=x.input(),first=await propose(x,input)
  expect(await propose(x,input)).toMatchObject({...first,replayed:true})
  await expect(propose(x,{...input,evidenceReference:'component:different-evidence'})).rejects.toThrow(/IDEMPOTENCY_CONFLICT/)
  expect(await adminRows(x,'SELECT id FROM ue_decision_proof_recovery_requests')).toHaveLength(1)
},60000)

it('refuses permanent integrity conflicts instead of granting an administrative retry shortcut',async()=>{
  const x=await setup({failure:'LEDGER_RECORD_CONFLICT'})
  await expect(propose(x,x.input())).rejects.toThrow(/PROHIBITED/)
  expect(await adminRows(x,'SELECT id FROM ue_decision_proof_recovery_requests')).toEqual([])
},60000)

it('retains committed approvals but refuses execution when recovery authority was revoked after approval',async()=>{
  const x=await setup(),requested=await propose(x)
  await x.review(requested.approvalRequestId)
  await x.revokeAuthority()
  await expect(admit(x,requested.requestId)).rejects.toThrow()
  expect(await adminRows(x,'SELECT id FROM ue_decision_proof_recovery_attempts')).toEqual([])
  expect((await adminRows<{status:string}>(x,'SELECT status FROM ue_authority_approval_requests WHERE id=$1',[requested.approvalRequestId]))[0].status).toBe('satisfied')
},60000)

it('rolls admitted attempt and append-only snapshot/history back when mandatory audit persistence fails',async()=>{
  const x=await setup(),requested=await propose(x);await x.review(requested.approvalRequestId)
  await expect(x.k.as(x.actor.userId)(tx=>{
    const fault:SqlExecutor={query:async<Row>(query:string,params?:unknown[])=>{
      if(/INSERT\s+INTO\s+public\.audit_logs/i.test(query)) throw new Error('SYNTHETIC_AUDIT_PERSISTENCE_FAILURE')
      return tx.query<Row>(query,params)
    }}
    return admitProofRecovery(fault,x.k.deps,x.actor,x.envelope.decisionId,requested.requestId)
  })).rejects.toThrow('SYNTHETIC_AUDIT_PERSISTENCE_FAILURE')
  expect(await adminRows(x,'SELECT id FROM ue_decision_proof_recovery_attempts')).toEqual([])
  expect(await adminRows(x,'SELECT id FROM ue_decision_proof_attempt_events')).toEqual([])
  expect(await adminRows(x,'SELECT id FROM ue_decision_proof_recovery_requests')).toHaveLength(1)
},60000)

it('settles only after a separate verified readback and commits leases before controlled proof I/O',async()=>{
  const x=await setup();await admitted(x)
  let reads=0
  const inspect=vi.fn(async()=>{expect(x.systemDepth()).toBe(0);return reads++===0?pending(x):verified(x)})
  const settle=vi.fn(async()=>({status:'recorded' as const,decisionId:x.envelope.decisionId,result:{decision:x.envelope.decision}}))
  expect(await processDecisionProofRecovery(x.system,1,{inspect,settle})).toMatchObject({attempted:1,settled:1,quarantined:0,leaseLost:0})
  expect(inspect).toHaveBeenCalledTimes(2)
  expect(settle).toHaveBeenCalledExactlyOnceWith(x.envelope,expect.objectContaining({decisionId:x.envelope.decisionId,recoveryGeneration:1,recoveryAttemptId:expect.any(String),leaseId:expect.any(String)}))
  expect((await adminRows<{status:string}>(x,'SELECT status FROM ue_decision_proof_obligations'))[0].status).toBe('quarantined')
},60000)

it('refuses a provider acknowledgment followed by conflicting readback and retains the failed attempt',async()=>{
  const x=await setup();await admitted(x);let reads=0
  const inspect=vi.fn(async():Promise<PlatformDecisionSettlement>=>reads++===0?pending(x):
    {status:'reconciliation_required',decisionId:x.envelope.decisionId,reason:'PROVIDER_OBJECT_CONTENT_MISMATCH'})
  expect(await processDecisionProofRecovery(x.system,1,{inspect,settle:vi.fn(async()=>verified(x))})).toMatchObject({quarantined:1,settled:0})
  expect(await adminRows(x,'SELECT generation,status,attempts,failure_code FROM ue_decision_proof_recovery_attempts'))
    .toEqual([{generation:1,status:'quarantined',attempts:1,failure_code:'PROVIDER_OBJECT_CONTENT_MISMATCH'}])
  expect(await adminRows(x,'SELECT event FROM ue_decision_proof_attempt_events')).toEqual(expect.arrayContaining([
    {event:'original_snapshot'},{event:'recovery_admitted'},{event:'claimed'},{event:'quarantined'}]))
},60000)

it('exhausts a finite recovery budget without erasing any generation and refuses further recovery',async()=>{
  const x=await setup({generations:2,attempts:1});await admitted(x)
  const inspect=vi.fn(async():Promise<PlatformDecisionSettlement>=>({status:'reconciliation_required',decisionId:x.envelope.decisionId,reason:'PROVIDER_OBJECT_UNAVAILABLE'}))
  expect(await processDecisionProofRecovery(x.system,1,{inspect,settle:vi.fn()})).toMatchObject({quarantined:1,settled:0})
  const code=(await adminRows<{failure_code:string}>(x,'SELECT failure_code FROM ue_decision_proof_recovery_attempts'))[0].failure_code
  const originalEvents=await adminRows(x,'SELECT id,event FROM ue_decision_proof_attempt_events ORDER BY recorded_at,id')
  await admitted(x,x.input({baseGeneration:1,expectedFailureCode:code}))
  expect(await processDecisionProofRecovery(x.system,1,{inspect,settle:vi.fn()})).toMatchObject({quarantined:1,settled:0})
  await expect(propose(x,x.input({baseGeneration:2,expectedFailureCode:code}))).rejects.toThrow(/POLICY/)
  expect(await adminRows(x,'SELECT generation,attempts FROM ue_decision_proof_recovery_attempts ORDER BY generation')).toEqual([{generation:1,attempts:1},{generation:2,attempts:1}])
  expect((await adminRows(x,'SELECT id,event FROM ue_decision_proof_attempt_events ORDER BY recorded_at,id')).slice(0,originalEvents.length)).toEqual(originalEvents)
  expect(await adminRows(x,'SELECT attempts FROM ue_decision_proof_obligations')).toEqual([{attempts:1}])
},60000)

it('refuses a superseded governing policy and a current case recusal before execution',async()=>{
  const x=await setup(),requested=await propose(x);await x.review(requested.approvalRequestId)
  await x.adoptPolicy({...x.policyContent,maxAttemptsPerRecovery:2})
  await expect(admit(x,requested.requestId)).rejects.toThrow(/POLICY_SUPERSEDED/)
  await x.k.as(x.actor.userId)(tx=>insertRecusal(tx,{organizationId:x.org,principalUserId:x.actor.userId,resourceType:'case',resourceId:x.claimId,reason:'Synthetic case conflict'}))
  await expect(propose(x,x.input({policyVersionId:(await adminRows<{id:string}>(x,'SELECT id FROM ue_governance_instrument_versions ORDER BY version DESC LIMIT 1'))[0].id}))).rejects.toThrow()
  expect(await adminRows(x,'SELECT id FROM ue_decision_proof_recovery_attempts')).toEqual([])
},60000)

it('refuses a second active worker lease and a stale completion under the actual guarded attempt state',async()=>{
  const x=await setup(),attempt=await admitted(x),lease=randomUUID()
  await x.system(tx=>tx.query(`UPDATE ue_decision_proof_recovery_attempts SET status='processing',attempts=1,lease_id=$2,
    lease_expires_at=clock_timestamp()+interval '20 milliseconds' WHERE id=$1`,[attempt.recoveryAttemptId,lease]))
  await expect(x.system(tx=>tx.query(`UPDATE ue_decision_proof_recovery_attempts SET attempts=attempts+1,lease_id=$2,
    lease_expires_at=clock_timestamp()+interval '5 minutes' WHERE id=$1`,[attempt.recoveryAttemptId,randomUUID()]))).rejects.toThrow(/TRANSITION|constraint/)
  await x.k.asAdmin(()=>x.db.query('SELECT pg_sleep(0.04)'))
  await expect(x.system(tx=>tx.query(`UPDATE ue_decision_proof_recovery_attempts SET status='settled',lease_id=NULL,lease_expires_at=NULL,
    finished_at=clock_timestamp(),audit_record_id=$2 WHERE id=$1`,[attempt.recoveryAttemptId,randomUUID()]))).rejects.toThrow(/TRANSITION/)
  expect(await adminRows(x,'SELECT attempts,status FROM ue_decision_proof_recovery_attempts')).toEqual([{attempts:1,status:'processing'}])
},60000)

it('never signs or writes a missing receipt for an unknown exhausted historical failure',async()=>{
  const x=await setup({failure:'PROOF_RETRY_EXHAUSTED'})
  await admitted(x,x.input({purpose:'existing_receipt_reconciliation'}))
  const settle=vi.fn(),inspect=vi.fn(async()=>pending(x))
  expect(await processDecisionProofRecovery(x.system,1,{inspect,settle})).toMatchObject({quarantined:1,settled:0})
  expect(settle).not.toHaveBeenCalled()
  expect(await adminRows(x,'SELECT failure_code FROM ue_decision_proof_recovery_attempts')).toEqual([{failure_code:'RECOVERY_EXISTING_RECEIPT_NOT_FOUND'}])
},60000)

it('rejects a competing approved intent after one generation is admitted, without clearing either approval',async()=>{
  const x=await setup(),one=await propose(x),two=await propose(x)
  await x.review(one.approvalRequestId);await x.review(two.approvalRequestId)
  await admit(x,one.requestId)
  await expect(admit(x,two.requestId)).rejects.toThrow()
  expect(await adminRows(x,'SELECT id,generation FROM ue_decision_proof_recovery_attempts')).toEqual([{id:one.requestId,generation:1}])
  expect(await adminRows(x,"SELECT status FROM ue_authority_approval_requests WHERE subject_type='decision_proof_recovery'"))
    .toEqual([{status:'satisfied'},{status:'satisfied'}])
},60000)

it('does not execute any proof I/O after actual recovery authority is revoked between admission and worker execution',async()=>{
  const x=await setup();await admitted(x);await x.revokeAuthority()
  const inspect=vi.fn(),settle=vi.fn()
  expect(await processDecisionProofRecovery(x.system,1,{inspect,settle})).toMatchObject({attempted:1,quarantined:1,settled:0})
  expect(inspect).not.toHaveBeenCalled();expect(settle).not.toHaveBeenCalled()
  expect(await adminRows(x,'SELECT attempts,failure_code FROM ue_decision_proof_recovery_attempts')).toEqual([{attempts:0,failure_code:'PROOF_RECOVERY_AUTHORITY_NOT_CURRENT'}])
},60000)

it('refuses a stale success disposition when authority is revoked during controlled proof verification',async()=>{
  const x=await setup();await admitted(x)
  const inspect=vi.fn(async()=>{expect(x.systemDepth()).toBe(0);await x.revokeAuthority();return verified(x)})
  expect(await processDecisionProofRecovery(x.system,1,{inspect,settle:vi.fn()})).toMatchObject({quarantined:1,settled:0})
  expect(await adminRows(x,'SELECT audit_record_id,failure_code FROM ue_decision_proof_recovery_attempts'))
    .toEqual([{audit_record_id:null,failure_code:'PROOF_RECOVERY_AUTHORITY_NOT_CURRENT'}])
},60000)

it('rolls a recovery proposal and its kernel request/audit back together on transaction failure',async()=>{
  const x=await setup(),input=x.input(),before=await adminRows(x,'SELECT count(*)::int n FROM audit_logs')
  await expect(x.k.as(x.actor.userId)(async tx=>{
    await proposeProofRecovery(tx,x.k.deps,x.actor,x.envelope.decisionId,input)
    throw new Error('SYNTHETIC_TRANSACTION_ABORT')
  })).rejects.toThrow('SYNTHETIC_TRANSACTION_ABORT')
  expect(await adminRows(x,'SELECT id FROM ue_decision_proof_recovery_requests')).toEqual([])
  expect(await adminRows(x,"SELECT id FROM ue_authority_approval_requests WHERE subject_type='decision_proof_recovery'")).toEqual([])
  expect(await adminRows(x,'SELECT count(*)::int n FROM audit_logs')).toEqual(before)
},60000)

it('resolves the latest generation backlog while retaining its earlier quarantined generation and history',async()=>{
  const x=await setup({generations:2,attempts:1});await admitted(x)
  const outage=vi.fn(async():Promise<PlatformDecisionSettlement>=>({status:'reconciliation_required',decisionId:x.envelope.decisionId,reason:'PROVIDER_OBJECT_UNAVAILABLE'}))
  expect(await processDecisionProofRecovery(x.system,1,{inspect:outage,settle:vi.fn()})).toMatchObject({backlog:{quarantined:1}})
  const old=await adminRows(x,'SELECT id,generation,status,failure_code FROM ue_decision_proof_recovery_attempts')
  const history=await adminRows(x,'SELECT id FROM ue_decision_proof_attempt_events ORDER BY recorded_at,id')
  await admitted(x,x.input({baseGeneration:1,expectedFailureCode:String(old[0].failure_code)}))
  expect(await processDecisionProofRecovery(x.system,1,{inspect:vi.fn(async()=>verified(x)),settle:vi.fn()}))
    .toMatchObject({attempted:1,settled:1,backlog:{pending:0,processing:0,quarantined:0}})
  expect(await adminRows(x,'SELECT id,generation,status,failure_code FROM ue_decision_proof_recovery_attempts WHERE generation=1')).toEqual(old)
  expect((await adminRows(x,'SELECT id FROM ue_decision_proof_attempt_events ORDER BY recorded_at,id')).slice(0,history.length)).toEqual(history)
  expect(await adminRows(x,'SELECT status,attempts FROM ue_decision_proof_obligations')).toEqual([{status:'quarantined',attempts:1}])
},60000)

it.each([
  {mismatches:['tip_key_unavailable'],expected:'HISTORICAL_SIGNING_KEY_UNAVAILABLE_RETRY_EXHAUSTED'},
  {mismatches:['tip_unverified'],expected:'NAR_CHAIN_RECONCILIATION_REQUIRED'},
  {mismatches:['tip_key_unavailable','fork'],expected:'NAR_CHAIN_RECONCILIATION_REQUIRED'},
])('normalizes only the sole unavailable historical tip key: $mismatches',async({mismatches,expected})=>{
  const x=await setup();await admitted(x)
  const inspect=vi.fn(async():Promise<PlatformDecisionSettlement>=>({status:'reconciliation_required',decisionId:x.envelope.decisionId,
    reason:'NAR_CHAIN_RECONCILIATION_REQUIRED',mismatches}))
  const settle=vi.fn()
  expect(await processDecisionProofRecovery(x.system,1,{inspect,settle})).toMatchObject({quarantined:1,settled:0})
  expect(settle).not.toHaveBeenCalled()
  expect(await adminRows(x,'SELECT failure_code FROM ue_decision_proof_recovery_attempts')).toEqual([{failure_code:expected}])
  const next=x.input({baseGeneration:1,expectedFailureCode:expected,purpose:'signing_material_restored'})
  if(mismatches.length===1&&mismatches[0]==='tip_key_unavailable') await expect(propose(x,next)).resolves.toMatchObject({replayed:false})
  else await expect(propose(x,next)).rejects.toThrow(/PROHIBITED/)
},60000)

it.each(['missing_schema','null_schema','missing_org','null_org']as const)('source guard refuses a retained adopted policy with %s even on a direct runtime insert',async defect=>{
  const x=await setup(),q=await propose(x),content:Record<string,unknown>={...x.policyContent}
  if(defect==='missing_schema')delete content.schema
  if(defect==='null_schema')content.schema=null
  if(defect==='missing_org')delete content.organizationId
  if(defect==='null_org')content.organizationId=null
  const hash=instrumentContentHash(content)
  // Synthetic pre-existing malformed adoption only: operator changes this owned
  // fixture's retained source to challenge the physical SQL guard independently
  // of the application validator. No institution's immutable policy is edited.
  await x.k.asAdmin(async()=>{
    await x.db.exec('ALTER TABLE ue_governance_instrument_versions DISABLE TRIGGER ue_governance_instrument_versions_approve_once')
    try{await x.db.query('UPDATE ue_governance_instrument_versions SET content=$2,content_sha256=$3 WHERE id=$1',[x.policy.versionId,content,hash])}
    finally{await x.db.exec('ALTER TABLE ue_governance_instrument_versions ENABLE TRIGGER ue_governance_instrument_versions_approve_once')}
  })
  await expect(x.k.as(x.actor.userId)(tx=>tx.query(`INSERT INTO ue_decision_proof_recovery_requests
    (id,organization_id,decision_id,claim_id,envelope_sha256,base_generation,terminal_recovery_id,failure_code,failure_class,recovery_mode,
      purpose,evidence_reference,actor_id,authority_mandate_id,policy_version_id,policy_sha256,approval_request_id,created_at,expires_at)
    SELECT $2,organization_id,decision_id,claim_id,envelope_sha256,base_generation,terminal_recovery_id,failure_code,failure_class,recovery_mode,
      purpose,evidence_reference,actor_id,authority_mandate_id,policy_version_id,$3,approval_request_id,clock_timestamp(),expires_at
    FROM ue_decision_proof_recovery_requests WHERE id=$1`,[q.requestId,randomUUID(),hash]))).rejects.toThrow(/PROOF_RECOVERY_ADOPTED_POLICY_REQUIRED/)
  expect(await adminRows(x,'SELECT id FROM ue_decision_proof_recovery_requests')).toEqual([{id:q.requestId}])
  expect(await adminRows(x,'SELECT id FROM ue_decision_proof_recovery_attempts')).toEqual([])
},60000)
