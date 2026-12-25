/** Actual CR25 kernel/guards + committed signing admission + platform chain SQL,
 * NAR HMAC seals and Azure SDK HTTP serialization over an owned in-memory transport.
 * This is component evidence, not native PostgreSQL or a real Azure qualification.
 */
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {Readable} from 'node:stream'
import {BlobServiceClient,type IHttpClient} from '@azure/storage-blob'
import {PGlite} from '@electric-sql/pglite'
import {drizzle} from 'drizzle-orm/pglite'
import {PgDialect} from 'drizzle-orm/pg-core'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {verifyNarRecord} from '@nzila/nar'
import type {SqlExecutor} from '../../authority/store/executor'
import {compileProofRecoveryStorageSql} from '../../../db/auth/decision-proof-recovery-storage'

const transport=vi.hoisted(()=>({platform:undefined as unknown,system:undefined as unknown}))
vi.mock('@nzila/db/platform',()=>({platformDb:new Proxy({}, {get:(_target,key)=>{
  const db=transport.platform as Record<PropertyKey,unknown>,value=db[key]
  return typeof value==='function'?value.bind(db):value
}})}))
vi.mock('@/db/system-context-storage',()=>({getActiveSystemDb:()=>undefined}))
vi.mock('@/lib/db/system-transaction-scope',()=>({withSystemContext:async(work:(tx:unknown)=>Promise<unknown>)=>{
  const system=transport.system as <T>(work:(tx:SqlExecutor)=>Promise<T>)=>Promise<T>
  return system(tx=>work({execute:(statement:Parameters<PgDialect['sqlToQuery']>[0])=>{
    const query=new PgDialect().sqlToQuery(statement);return tx.query(query.sql,query.params)
  }}))
}}))
const {recoveryFixture}=await import('./decision-proof-recovery-testkit')
const {proposeProofRecovery,admitProofRecovery}=await import('../decision-proof-recovery')
const {processDecisionProofRecovery,processExactDecisionProofRecovery}=await import('../decision-proof-recovery-worker')
const {inspectPlatformDecisionProof}=await import('../platform-decision-obligation')
type Fixture=Awaited<ReturnType<typeof recoveryFixture>>
let f:Fixture|undefined,platform:PGlite|undefined
const createService=BlobServiceClient.fromConnectionString.bind(BlobServiceClient)
beforeEach(()=>{
 vi.stubEnv('UE_CANONICAL_BOOTSTRAP_V2','1')
 vi.stubEnv('AZURE_STORAGE_CONNECTION_STRING',`DefaultEndpointsProtocol=https;AccountName=unitstorage;AccountKey=${Buffer.alloc(32,1).toString('base64')};EndpointSuffix=core.windows.net`)
 vi.stubEnv('NAR_AUDIT_CONTAINER_NAME','audit-records');vi.stubEnv('NAR_IMMUTABILITY_LOCK_MODE','locked')
 vi.stubEnv('NAR_LEGAL_HOLD','true');vi.stubEnv('NAR_SIGNING_KEY_ID','cr25-component')
 vi.stubEnv('NAR_SIGNING_SECRET','synthetic-cr25-component-key')
 vi.stubEnv('NAR_LOCAL_SANDBOX','false')
})
afterEach(async()=>{await f?.db.close();await platform?.close();f=undefined;platform=undefined;vi.restoreAllMocks();vi.unstubAllEnvs()})

async function setup(mode:'valid'|'content'|'retention'|'identity'|'ledger_failure'|'ledger_outage'='valid'){
 f=await recoveryFixture(async db=>{await db.exec(compileProofRecoveryStorageSql())})
 const x=f;transport.system=x.system
 platform=new PGlite();transport.platform=drizzle(platform)
 const root=new URL('../../../../../migrations/platform/',import.meta.url)
 for(const file of ['20260501_nar_audit_records.sql','20260502_nar_phase3_hardening.sql','20261210_nar_chain_linearity.sql','20261211_nar_chain_slots.sql','20261216_nar_prepared_settlement.sql']){
  await platform.exec(readFileSync(new URL(file,root),'utf8'))
 }
 if(mode==='ledger_failure'||mode==='ledger_outage')await platform.exec(`CREATE FUNCTION component_fail_ledger() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'SYNTHETIC_LEDGER_PERSISTENCE_FAILURE' USING ERRCODE='${mode==='ledger_outage'?'08006':'P0001'}';END$$;
  CREATE TRIGGER component_fail_ledger BEFORE INSERT ON audit_records FOR EACH ROW EXECUTE FUNCTION component_fail_ledger()`)
 const requested=await x.k.as(x.actor.userId)(tx=>proposeProofRecovery(tx,x.k.deps,x.actor,x.envelope.decisionId,x.input()))
 await x.review(requested.approvalRequestId)
 await x.k.as(x.actor.userId)(tx=>admitProofRecovery(tx,x.k.deps,x.actor,x.envelope.decisionId,requested.requestId))
 const requests:Array<{method:string;url:string;headers:Record<string,string>}>=[]
 const objects=new Map<string,{content:Buffer;policy:Record<string,string>}>()
 let afterUpload=false
 const httpClient:IHttpClient={async sendRequest(request){
  expect(x.systemDepth()).toBe(0)
  requests.push({method:request.method,url:request.url,headers:request.headers.toJson()})
  const headers=request.headers.clone();for(const {name}of headers.headersArray())headers.remove(name)
  const reply=(status:number,values:Record<string,string>={},bodyAsText='')=>{
   for(const[name,value]of Object.entries(values))headers.set(name,value)
   return {request,status,headers,bodyAsText}
  }
  if(request.method==='PUT'&&request.url.includes('restype=container'))return reply(201)
  const key=new URL(request.url).pathname
  if(request.method==='PUT'){
   if(objects.has(key))return reply(409,{'x-ms-error-code':'BlobAlreadyExists','content-type':'application/xml'},'<Error><Code>BlobAlreadyExists</Code><Message>Owned fixture conflict</Message></Error>')
   objects.set(key,{content:Buffer.from(request.body as Buffer),policy:{
    'x-ms-immutability-policy-until-date':request.headers.get('x-ms-immutability-policy-until-date')??'',
    'x-ms-immutability-policy-mode':request.headers.get('x-ms-immutability-policy-mode')??'',
    'x-ms-legal-hold':request.headers.get('x-ms-legal-hold')??'',
   }})
   return reply(201,{etag:'"component-v1"','x-ms-version-id':'component-v1'})
  }
  const object=objects.get(key);if(!object)return reply(404,{'x-ms-error-code':'BlobNotFound'})
  // The upload performs its own HEAD+GET. Tamper only on the independent worker readback.
  const tampered=afterUpload
  const content=tampered&&mode==='content'?Buffer.from(object.content.toString().replace('Synthetic','Subverted')):object.content
  const values={...object.policy,etag:'"component-v1"','x-ms-version-id':tampered&&mode==='identity'?'foreign-version':'component-v1',
   'content-length':String(content.length),'content-type':'application/octet-stream','last-modified':'Wed, 16 Dec 2026 12:00:00 GMT',
   ...(tampered&&mode==='retention'?{'x-ms-legal-hold':'false'}:{})}
  if(request.method==='HEAD')return reply(200,values)
  if(request.method==='GET'){
   const result={...reply(206,{...values,'content-range':`bytes 0-${content.length-1}/${content.length}`}),readableStreamBody:Readable.from([content])}
   afterUpload=true;return result
  }
  throw new Error('Unexpected owned Azure transport operation')
 }}
 vi.spyOn(BlobServiceClient,'fromConnectionString').mockImplementation(connectionString=>createService(connectionString,{httpClient,retryOptions:{maxTries:1}}))
 return {x,requests,objects}
}

it('executes exact guarded recovery through signing and refuses substituted attempt/org/decision/generation before provider I/O',async()=>{
 const {x,requests,objects}=await setup()
 const original=await x.k.asAdmin(()=>x.db.query('SELECT * FROM ue_decision_proof_obligations'))
 const actual=(await x.k.asAdmin(()=>x.db.query<{id:string}>('SELECT id FROM ue_decision_proof_recovery_attempts'))).rows[0].id
 const selection={organizationId:x.org,decisionId:x.envelope.decisionId,recoveryAttemptId:actual,generation:1}
 for(const bad of [{...selection,organizationId:randomUUID()},{...selection,decisionId:randomUUID()},{...selection,recoveryAttemptId:randomUUID()},{...selection,generation:2}]){
  expect(await processExactDecisionProofRecovery(x.system,bad)).toMatchObject({attempted:0,settled:0})
  expect(requests).toHaveLength(0);expect(objects.size).toBe(0)
 }
 expect(await processExactDecisionProofRecovery(x.system,selection)).toMatchObject({attempted:1,settled:1,quarantined:0,leaseLost:0})
 const ledger=await platform!.query<{id:string;nar_signature:string;storage_uri:string}>('SELECT id,nar_signature,storage_uri FROM audit_records')
 expect(ledger.rows).toHaveLength(1);expect(ledger.rows[0].nar_signature).toMatch(/^[a-f0-9]{64}$/)
 const bytes=[...objects.values()][0].content
 expect(await verifyNarRecord(JSON.parse(bytes.toString()))).toMatchObject({valid:true,signatureValid:true,keyStatus:'current_key'})
 expect(await inspectPlatformDecisionProof(x.envelope,{requireProviderObject:true})).toMatchObject({status:'already_recorded',auditRecordId:ledger.rows[0].id})
 expect((await platform!.query('SELECT slot_kind FROM audit_nar_chain_slots ORDER BY slot_kind')).rows)
  .toEqual([{slot_kind:'predecessor'},{slot_kind:'record'}])
 const writes=requests.filter(request=>request.method==='PUT'&&!request.url.includes('restype=container'))
 expect(writes).toHaveLength(1);expect(writes[0].headers).toMatchObject({'if-none-match':'*','x-ms-immutability-policy-mode':'Locked','x-ms-legal-hold':'true'})
 expect(requests.filter(request=>request.method==='GET').length).toBeGreaterThanOrEqual(2)
 expect(await x.k.asAdmin(()=>x.db.query('SELECT * FROM ue_decision_proof_obligations'))).toEqual(original)
},90000)

it.each([
 {mode:'content',code:'PROVIDER_OBJECT_CONTENT_MISMATCH'},
 {mode:'retention',code:'PROVIDER_OBJECT_RETENTION_UNVERIFIED'},
 {mode:'identity',code:'PROVIDER_OBJECT_IDENTITY_MISMATCH'},
]as const)('refuses a real signed ledger receipt when independent SDK readback detects $mode substitution',async({mode,code})=>{
 const {x,requests}=await setup(mode)
 expect(await processDecisionProofRecovery(x.system,1)).toMatchObject({settled:0,quarantined:1})
 expect(await x.k.asAdmin(()=>x.db.query('SELECT audit_record_id,failure_code FROM ue_decision_proof_recovery_attempts')))
  .toMatchObject({rows:[{audit_record_id:null,failure_code:code}]})
 expect((await platform!.query('SELECT id FROM audit_records')).rows).toHaveLength(1)
 expect(requests.filter(request=>request.method==='PUT'&&!request.url.includes('restype=container'))).toHaveLength(1)
},90000)

it('retains an immutable provider write but refuses settlement when the platform ledger transaction fails',async()=>{
 const {x,objects,requests}=await setup('ledger_failure')
 expect(await processDecisionProofRecovery(x.system,1)).toMatchObject({settled:0,quarantined:1})
 expect(objects.size).toBe(1)
 expect((await platform!.query('SELECT id FROM audit_records')).rows).toEqual([])
 expect((await platform!.query('SELECT slot_hash FROM audit_nar_chain_slots')).rows).toEqual([])
 expect(await x.k.asAdmin(()=>x.db.query('SELECT audit_record_id,failure_code FROM ue_decision_proof_recovery_attempts')))
  .toMatchObject({rows:[{audit_record_id:null,failure_code:'PROOF_SETTLEMENT_LEDGER_REFUSED'}]})
 expect(requests.filter(request=>request.method==='PUT'&&!request.url.includes('restype=container'))).toHaveLength(1)
 expect(await inspectPlatformDecisionProof(x.envelope,{requireProviderObject:true})).toMatchObject({status:'pending'})
 await expect(x.k.as(x.actor.userId)(tx=>proposeProofRecovery(tx,x.k.deps,x.actor,x.envelope.decisionId,
  x.input({baseGeneration:1,expectedFailureCode:'PROOF_SETTLEMENT_LEDGER_REFUSED',purpose:'existing_receipt_reconciliation'}))))
  .rejects.toThrow(/PROHIBITED/)
 expect(objects.size).toBe(1)
 expect(requests.filter(request=>request.method==='PUT'&&!request.url.includes('restype=container'))).toHaveLength(1)
},90000)

it('recovers a structured ledger outage through a separately approved generation without overwriting the orphan immutable object',async()=>{
 const {x,objects,requests}=await setup('ledger_outage')
 expect(await processDecisionProofRecovery(x.system,1)).toMatchObject({settled:0,quarantined:1})
 expect((await x.k.asAdmin(()=>x.db.query('SELECT failure_code FROM ue_decision_proof_recovery_attempts'))).rows)
  .toEqual([{failure_code:'LEDGER_READ_UNAVAILABLE_RETRY_EXHAUSTED'}])
 const originalObject=[...objects.entries()].map(([key,value])=>({key,bytes:Buffer.from(value.content)}))
 await platform!.exec('DROP TRIGGER component_fail_ledger ON audit_records')
 const requested=await x.k.as(x.actor.userId)(tx=>proposeProofRecovery(tx,x.k.deps,x.actor,x.envelope.decisionId,
  x.input({baseGeneration:1,expectedFailureCode:'LEDGER_READ_UNAVAILABLE_RETRY_EXHAUSTED',purpose:'ledger_restored'})))
 await x.review(requested.approvalRequestId)
 await x.k.as(x.actor.userId)(tx=>admitProofRecovery(tx,x.k.deps,x.actor,x.envelope.decisionId,requested.requestId))
 expect(await processDecisionProofRecovery(x.system,1)).toMatchObject({settled:1,backlog:{quarantined:0,pending:0,processing:0}})
 expect(objects.size).toBe(2)
 for(const prior of originalObject)expect(objects.get(prior.key)!.content).toEqual(prior.bytes)
 const writes=requests.filter(request=>request.method==='PUT'&&!request.url.includes('restype=container'))
 expect(writes).toHaveLength(2);expect(new Set(writes.map(write=>write.url)).size).toBe(2)
 expect(writes.every(write=>write.headers['if-none-match']==='*')).toBe(true)
 expect((await platform!.query('SELECT id FROM audit_records')).rows).toHaveLength(1)
 expect((await x.k.asAdmin(()=>x.db.query('SELECT generation,status FROM ue_decision_proof_recovery_attempts ORDER BY generation'))).rows)
  .toEqual([{generation:1,status:'quarantined'},{generation:2,status:'settled'}])
},90000)
