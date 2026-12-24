/** READY FOR OWNED NATIVE EXECUTION; source preparation is not a passing receipt.
 * Owns one empty labelled loopback PG16 container per case through the existing
 * authority fixture. DDL/seed uses its owner; every tested admission/worker uses
 * a separate NOINHERIT LOGIN principal granted only runtime or system authority.
 * Provider observations are controlled here; real seals/SDK transport are covered
 * separately in decision-proof-recovery-provider.pglite.test.ts, not real Azure.
 */
import {randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import {ownedDisposableClient,type OwnedFixtureClient} from '../../../scripts/runtime/owned-fixture-client'
import {afterAll,afterEach,beforeEach,describe,expect,it,vi} from 'vitest'
import type {CaseDomainDb} from '../../../db/__tests__/case-primary-domain-testkit'
import type {SqlExecutor} from '../../authority/store/executor'
import {compileProofRecoveryStorageSql} from '../../../db/auth/decision-proof-recovery-storage'

const enabled=process.env.UE_PROOF_RECOVERY_NATIVE==='1'
if(enabled)vi.stubEnv('UE_AUTHORITY_KERNEL_NATIVE','1')
vi.mock('@nzila/db/platform',()=>({platformDb:{}}))
const {recoveryFixture}=await import('./decision-proof-recovery-testkit')
const {canonicalAuditFixtureSession}=await import('../../../db/__tests__/authority-kernel-testkit')
const {runAuthorityTransaction}=await import('../../authority/store/executor')
const {proposeProofRecovery,admitProofRecovery}=await import('../decision-proof-recovery')
const {processDecisionProofRecovery}=await import('../decision-proof-recovery-worker')
type Fixture=Awaited<ReturnType<typeof recoveryFixture>>
let f:Fixture|undefined
const connections:OwnedFixtureClient[]=[]
beforeEach(()=>{if(enabled)vi.stubEnv('UE_CANONICAL_BOOTSTRAP_V2','1')})
afterEach(async()=>{
 await Promise.allSettled(connections.splice(0).map(client=>client.end()))
 await f?.db.close();f=undefined
 // Keep the opt-in native switch until the file's existing authority fixture has
 // finished; its import-time choice must never silently switch to PGlite.
 if(enabled)vi.stubEnv('UE_CANONICAL_BOOTSTRAP_V2','1')
})
afterAll(()=>vi.unstubAllEnvs())
type Transaction=<T>(work:(tx:SqlExecutor)=>Promise<T>)=>Promise<T>

async function setup(){
 if(!enabled)throw Error('UE_PROOF_RECOVERY_NATIVE=1 required; native recovery was not executed')
 f=await recoveryFixture(async db=>{await db.exec(compileProofRecoveryStorageSql())},{attempts:2})
 const x=f,owned=x.db as unknown as CaseDomainDb
 if(!owned.client||!owned.connect)throw Error('Refusing a non-native recovery fixture')
 const config=(owned.client as unknown as {connectionParameters:{host?:string;port?:number;database?:string}}).connectionParameters
 if(!['127.0.0.1','localhost','::1'].includes(String(config.host)))throw Error('Owned loopback native fixture required')
 expect(Number((await owned.client.query('SHOW server_version_num')).rows[0].server_version_num)).toBeGreaterThanOrEqual(160000)
 const suffix=randomUUID().replaceAll('-',''),runtimeLogin=`cr25_runtime_${suffix}`,systemLogin=`cr25_worker_${suffix}`
 const runtimePassword=randomUUID(),systemPassword=randomUUID()
 await x.k.asAdmin(async()=>{
  for(const [name,password,role]of [[runtimeLogin,runtimePassword,'union_eyes_runtime'],[systemLogin,systemPassword,'union_eyes_system']]){
   // All interpolated values are internally generated UUID/role literals in the owned disposable container.
   await x.db.exec(`CREATE ROLE ${name} LOGIN PASSWORD '${password}' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION;GRANT ${role} TO ${name}`)
  }
 })
 async function connection(kind:'runtime'|'system'){
  const user=kind==='runtime'?runtimeLogin:systemLogin,password=kind==='runtime'?runtimePassword:systemPassword
  const client=ownedDisposableClient({host:config.host,port:config.port,database:config.database,user,password})
  await client.connect();connections.push(client)
  const principal=(await client.query(`SELECT session_user AS name,rolsuper,rolbypassrls,rolcreatedb,rolcreaterole,rolinherit,
   (SELECT array_agg(parent.rolname::text ORDER BY parent.rolname) FROM pg_auth_members m JOIN pg_roles parent ON parent.oid=m.roleid WHERE m.member=r.oid) AS memberships
   FROM pg_roles r WHERE r.rolname=session_user`)).rows[0]
  expect(principal).toEqual({name:user,rolsuper:false,rolbypassrls:false,rolcreatedb:false,rolcreaterole:false,rolinherit:false,
   memberships:[kind==='runtime'?'union_eyes_runtime':'union_eyes_system']})
  expect((await client.query("SELECT has_schema_privilege(session_user,'public','CREATE') AS allowed")).rows[0].allowed).toBe(false)
  return client
 }
 const token=await canonicalAuditFixtureSession(x.db,x.actor.userId,x.org)
 if(!token)throw Error('Canonical fixture session required; no controlled authorization fallback')
 async function runtime(client:OwnedFixtureClient,work:(tx:SqlExecutor)=>Promise<unknown>){
  await client.query('SET ROLE union_eyes_runtime')
  return runAuthorityTransaction({query:(text,params)=>client.query(text,params)},
   {organizationId:x.org,userId:x.actor.userId,sessionToken:token},work)
 }
 const system=(client:OwnedFixtureClient):Transaction=>async work=>{
  await client.query('BEGIN');await client.query('SET LOCAL ROLE union_eyes_system')
  await client.query("SET LOCAL statement_timeout='15s'")
  try{const value=await work({query:(text,params)=>client.query(text,params)});await client.query('COMMIT');return value}
  catch(error){await client.query('ROLLBACK');throw error}
 }
 const proposal=()=>x.k.as(x.actor.userId)(tx=>proposeProofRecovery(tx,x.k.deps,x.actor,x.envelope.decisionId,x.input()))
 const approved=async()=>{const q=await proposal();await x.review(q.approvalRequestId);return q}
 const admission=(tx:SqlExecutor,id:string)=>admitProofRecovery(tx,x.k.deps,x.actor,x.envelope.decisionId,id)
 const rows=<T=Record<string,unknown>>(sql:string,params:unknown[]=[])=>x.k.asAdmin(()=>x.db.query<T>(sql,params)).then(value=>value.rows)
 return{x,connection,runtime,system,approved,admission,rows}
}

describe.skipIf(!enabled)('CR25 owned PG16 independent restricted-login concurrency and rollback',()=>{
 it('serializes competing approved generations on separate runtime connections and keeps the losing approval',async()=>{
  const t=await setup(),one=await t.approved(),two=await t.approved()
  const a=await t.connection('runtime'),b=await t.connection('runtime')
  let release!:()=>void,entered!:()=>void
  const gate=new Promise<void>(resolve=>{release=resolve}),ready=new Promise<void>(resolve=>{entered=resolve})
  const first=t.runtime(a,async tx=>{const value=await t.admission(tx,one.requestId);entered();await gate;return value})
  await ready;let secondDone=false
  const second=t.runtime(b,tx=>t.admission(tx,two.requestId)).finally(()=>{secondDone=true})
  // Attach rejection handling before releasing the first transaction.
  const combined=Promise.allSettled([first,second])
  await delay(50);expect(secondDone).toBe(false);release()
  const result=await combined
  expect(result.map(value=>value.status)).toEqual(['fulfilled','rejected'])
  expect(await t.rows('SELECT id,generation FROM ue_decision_proof_recovery_attempts')).toEqual([{id:one.requestId,generation:1}])
  expect(await t.rows("SELECT status FROM ue_authority_approval_requests WHERE subject_type='decision_proof_recovery'"))
   .toEqual([{status:'satisfied'},{status:'satisfied'}])
  expect(await t.rows('SELECT status,attempts FROM ue_decision_proof_obligations')).toEqual([{status:'quarantined',attempts:1}])
 },180000)

 it('commits one worker lease before provider I/O and prevents another restricted connection from claiming it',async()=>{
  const t=await setup(),q=await t.approved(),actor=await t.connection('runtime')
  await t.runtime(actor,tx=>t.admission(tx,q.requestId))
  const a=await t.connection('system'),b=await t.connection('system')
  let entered!:()=>void,release!:()=>void
  const ready=new Promise<void>(resolve=>{entered=resolve}),gate=new Promise<void>(resolve=>{release=resolve})
  const inspect=vi.fn(async()=>{entered();await gate;return{status:'already_recorded' as const,decisionId:t.x.envelope.decisionId,
   auditRecordId:randomUUID(),decision:t.x.envelope.decision,sealVerification:'current_key' as const}})
  const first=processDecisionProofRecovery(t.system(a),1,{inspect,settle:vi.fn()})
  await ready
  expect(await t.system(b)(tx=>tx.query('SELECT status,attempts,lease_id IS NOT NULL AS leased FROM ue_decision_proof_recovery_attempts')))
   .toMatchObject({rows:[{status:'processing',attempts:1,leased:true}]})
  expect(await processDecisionProofRecovery(t.system(b),1,{inspect:vi.fn(),settle:vi.fn()}))
   .toMatchObject({attempted:0,settled:0,backlog:{processing:1}})
  release();expect(await first).toMatchObject({attempted:1,settled:1,leaseLost:0})
  expect(inspect).toHaveBeenCalledTimes(1)
  expect(await t.rows('SELECT event FROM ue_decision_proof_attempt_events ORDER BY recorded_at,id'))
   .toEqual([{event:'original_snapshot'},{event:'recovery_admitted'},{event:'claimed'},{event:'settled'}])
 },180000)

 it('refuses a completion from an expired lease after another connection reclaims within the finite budget',async()=>{
  const t=await setup(),q=await t.approved(),actor=await t.connection('runtime')
  await t.runtime(actor,tx=>t.admission(tx,q.requestId))
  const a=t.system(await t.connection('system')),b=t.system(await t.connection('system')),old=randomUUID(),fresh=randomUUID()
  await a(tx=>tx.query(`UPDATE ue_decision_proof_recovery_attempts SET status='processing',attempts=1,lease_id=$2,
   lease_expires_at=clock_timestamp()+interval '40 milliseconds' WHERE id=$1`,[q.requestId,old]))
  await delay(75)
  await b(tx=>tx.query(`UPDATE ue_decision_proof_recovery_attempts SET attempts=2,lease_id=$2,
   lease_expires_at=clock_timestamp()+interval '5 minutes' WHERE id=$1`,[q.requestId,fresh]))
  expect(await a(tx=>tx.query(`UPDATE ue_decision_proof_recovery_attempts SET status='settled',lease_id=NULL,lease_expires_at=NULL,
   finished_at=clock_timestamp(),audit_record_id=$3 WHERE id=$1 AND lease_id=$2 AND lease_expires_at>clock_timestamp() RETURNING id`,
   [q.requestId,old,randomUUID()]))).toMatchObject({rows:[]})
  expect(await t.rows('SELECT status,attempts,lease_id FROM ue_decision_proof_recovery_attempts'))
   .toEqual([{status:'processing',attempts:2,lease_id:fresh}])
  expect(await t.rows("SELECT attempts FROM ue_decision_proof_attempt_events WHERE event='claimed' ORDER BY recorded_at,id"))
   .toEqual([{attempts:1},{attempts:2}])
 },180000)

 it('rolls a guarded admission, original snapshot, history and canonical audit back on a real connection rollback',async()=>{
  const t=await setup(),q=await t.approved(),actor=await t.connection('runtime')
  const audit=await t.rows('SELECT count(*)::int AS n FROM audit_logs')
  await expect(t.runtime(actor,async tx=>{await t.admission(tx,q.requestId);throw Error('SYNTHETIC_NATIVE_ABORT')})).rejects.toThrow('SYNTHETIC_NATIVE_ABORT')
  expect(await t.rows('SELECT id FROM ue_decision_proof_recovery_attempts')).toEqual([])
  expect(await t.rows('SELECT id FROM ue_decision_proof_attempt_events')).toEqual([])
  expect(await t.rows('SELECT count(*)::int AS n FROM audit_logs')).toEqual(audit)
  expect(await t.rows('SELECT status FROM ue_authority_approval_requests WHERE id=$1',[q.approvalRequestId])).toEqual([{status:'satisfied'}])
 },180000)
})
