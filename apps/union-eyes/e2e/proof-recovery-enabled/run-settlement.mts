/** Qualified owned-host single-attempt bridge. No producer creation, terminal reset, authority grant or scheduler. */
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {openSync,writeSync,fsyncSync,closeSync,readFileSync,statSync} from 'node:fs'
import {parseArgs} from 'node:util'
import {fileURLToPath} from 'node:url'
import path from 'node:path'
import pg from 'pg'
import {createHash} from 'node:crypto'
import {z} from 'zod'
const app=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),repo=path.resolve(app,'../..')
async function main(){
 const {values}=parseArgs({options:{manifest:{type:'string'},'manifest-sha256':{type:'string'},decision:{type:'string'},recovery:{type:'string'},receipt:{type:'string'},execute:{type:'boolean',default:false}},strict:true,allowPositionals:false})
 const decisionId=z.uuid().parse(values.decision),recoveryAttemptId=z.uuid().parse(values.recovery)
 assert.ok(values.manifest&&values.receipt&&path.isAbsolute(values.manifest)&&path.isAbsolute(values.receipt))
 z.string().regex(/^[a-f0-9]{64}$/).parse(values['manifest-sha256'])
 const cRaw=await import('./contract.js'),contract=(cRaw as unknown as {default?:typeof cRaw}).default??cRaw
 const wRaw=await import('./settlement-witness.js'),witness=(wRaw as unknown as {default?:typeof wRaw}).default??wRaw
 const manifest=contract.manifestShape.parse(JSON.parse(witness.readPrivateSettlementWitness(values.manifest,values['manifest-sha256']).bytes.toString()))
 assert.ok(manifest.settlement,'EXPLICIT_SERVED_SETTLEMENT_BINDING_REQUIRED')
 const owner=witness.loadServedSettlementQualification(manifest.settlement,manifest),declared=owner.decisions.find(d=>d.decisionId===decisionId)
 assert.ok(declared,'DECLARED_SERVED_PRODUCER_REQUIRED')
 const check=()=>{assert.equal(execFileSync('git',['rev-parse','HEAD'],{cwd:repo,encoding:'utf8',timeout:10000}).trim(),owner.candidate)
  assert.equal(execFileSync('git',['status','--porcelain=v1','--untracked-files=all'],{cwd:repo,encoding:'utf8',timeout:10000}).trim(),'','CLEAN_EXACT_SERVED_CANDIDATE_REQUIRED')
  witness.loadServedSettlementQualification(manifest.settlement!,manifest)
 }
 check()
 assert.equal(process.env.UE_PROOF_RECOVERY_SERVED_SETTLEMENT,'qualified-provider-v1')
 assert.equal(process.env.QA_TEST_ENV,'true');assert.equal(process.env.UE_ENVIRONMENT,'local');assert.equal(process.env.UE_CANONICAL_BOOTSTRAP_V2,'1')
 const authRaw=await import('../../scripts/runtime/fixture-auth.js'),auth=(authRaw as unknown as {default?:typeof authRaw}).default??authRaw
 const operator=auth.ownedRuntimeOperatorUrl(),runtime=auth.readRuntimeFixtureAuth(operator);assert.equal(runtime?.databaseFingerprint,manifest.databaseFingerprint)
 contract.assertApplicationTransports(process.env,operator)
 const token=readFileSync(manifest.ownerTokenPath,'utf8').trim();assert.equal(statSync(manifest.ownerTokenPath).mode&0o077,0)
 const [container]=JSON.parse(execFileSync('docker',['inspect',manifest.containerId],{encoding:'utf8',timeout:10000}));contract.assertOwnedContainer(container,manifest.containerId,token,operator)
 assert.equal(readFileSync(path.join(app,'.next/BUILD_ID'),'utf8').trim(),manifest.buildId)
 const sourceBytes=readFileSync(path.join(repo,'docs/union-eyes/bootstrap-v2/UE_CANONICAL_SCHEMA_V2_SOURCE_PLAN.json'))
 assert.equal(createHash('sha256').update(sourceBytes).digest('hex'),owner.sourcePlanSha256)
 const sourceRaw=await import('../../scripts/bootstrap-v2/source.js'),source=(sourceRaw as unknown as {default?:typeof sourceRaw}).default??sourceRaw
 source.assertCurrentSourceCommitments(JSON.parse(sourceBytes.toString()))
 const origin=contract.assertEnabledOrigin(process.env.PLAYWRIGHT_BASE_URL??''),response=await fetch(origin.origin+'/api/version',{redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(15000)})
 assert.equal(response.status,200);const identity=await response.json()as{gitSha?:unknown;artifactId?:unknown};assert.equal(identity.gitSha,owner.candidate);assert.equal(identity.artifactId,owner.artifactId)
 const platformUrl=witness.assertServedPlatformTransport(process.env.PLATFORM_DATABASE_URL??'',owner,operator)
 assert.equal(path.dirname(values.receipt),path.resolve(process.env.UE_RUNTIME_STATE_DIR??''));assert.equal(statSync(path.dirname(values.receipt)).mode&0o077,0)
 const out=openSync(values.receipt,'wx',0o600)
 const save=(event:Record<string,unknown>)=>{writeSync(out,JSON.stringify({schema:'ue.proof-recovery-served-settlement-receipt.v1',candidate:owner.candidate,artifactId:owner.artifactId,
  ownerPlanSha256:manifest.settlement!.ownerPlanSha256,decisionId,recoveryAttemptId,productionActivated:false,...event})+'\n');fsyncSync(out)}
 let deadline:ReturnType<typeof setTimeout>|undefined
 const read=async<T,>(work:(db:pg.Client)=>Promise<T>)=>{const db=new pg.Client({connectionString:operator,connectionTimeoutMillis:10000,statement_timeout:15000});await db.connect();try{await db.query('BEGIN READ ONLY');return await work(db)}finally{await db.query('ROLLBACK').catch(()=>undefined);await db.end()}}
 try{
  save({event:'scope_admitted',executed:false,maximumNewObjects:2})
  if(!values.execute)return
  for(const flag of ['UE_DECISION_PROOF_RECOVERY_ENABLED','UE_NAR_V2_SIGNING_ENABLED','UE_NAR_PREPARED_SETTLEMENT_ENABLED','UE_NAR_PROVIDER_QUALIFICATION_ENABLED'])assert.equal(process.env[flag],'true','EXPLICIT_QUALIFIED_HOST_FLAGS_REQUIRED')
  assert.equal(process.env.NODE_ENV,'production');assert.equal(process.env.PLAYWRIGHT_TEST_AUTH,'false')
  assert.equal(process.env.AZURE_STORAGE_ACCOUNT_NAME,owner.account);assert.equal(process.env.NAR_AUDIT_CONTAINER_NAME,owner.container);assert.ok(!process.env.AZURE_STORAGE_CONNECTION_STRING)
  assert.equal(process.env.NAR_LEGAL_HOLD??'true','true');assert.equal(process.env.NAR_IMMUTABILITY_LOCK_MODE??'locked','locked')
  deadline=setTimeout(()=>{process.stderr.write('SERVED_SETTLEMENT_DEADLINE_REACHED\n');process.exit(2)},Math.max(1,Math.min(240000,Date.parse(owner.expiresAt)-Date.now())));deadline.unref()
  const systemClient=new pg.Client({connectionString:process.env.SYSTEM_DATABASE_URL,connectionTimeoutMillis:10000,statement_timeout:15000});await systemClient.connect()
  try{await systemClient.query('BEGIN READ ONLY');await systemClient.query('SET LOCAL ROLE union_eyes_system')
   const login=(await systemClient.query(`SELECT rolsuper,rolbypassrls,rolinherit,rolcreatedb,rolcreaterole,rolreplication FROM pg_roles WHERE rolname=session_user`)).rows[0]
   assert.deepEqual(login,{rolsuper:false,rolbypassrls:false,rolinherit:false,rolcreatedb:false,rolcreaterole:false,rolreplication:false})
   assert.equal((await systemClient.query("SELECT current_setting('role') AS role")).rows[0].role,'union_eyes_system')
  }finally{await systemClient.query('ROLLBACK').catch(()=>undefined);await systemClient.end()}
  const platform=new pg.Client({connectionString:platformUrl,connectionTimeoutMillis:10000,statement_timeout:15000});await platform.connect()
  try{
   await platform.query('BEGIN READ ONLY')
   const role=(await platform.query(`SELECT session_user AS name,rolcanlogin,rolsuper,rolbypassrls,rolinherit,rolcreatedb,rolcreaterole,rolreplication FROM pg_roles WHERE rolname=session_user`)).rows[0]
   assert.deepEqual(role,{name:owner.platformPrincipal,rolcanlogin:true,rolsuper:false,rolbypassrls:false,rolinherit:false,rolcreatedb:false,rolcreaterole:false,rolreplication:false})
   assert.equal((await platform.query('SELECT 1 FROM pg_auth_members WHERE member=(SELECT oid FROM pg_roles WHERE rolname=session_user)')).rowCount,0,'UNPRIVILEGED_PLATFORM_MEMBERSHIP_REQUIRED')
   const scoped=(await platform.query('SELECT organization_id::text,decision_id FROM public.audit_nar_prepared_settlements')).rows
   assert.ok(scoped.length<=owner.maxNewObjects&&scoped.every(row=>row.organization_id===owner.organizationId&&owner.decisions.some(d=>d.decisionId===row.decision_id)),'ISOLATED_SERVED_PLATFORM_CUSTODY_REQUIRED')
   const ledger=(await platform.query('SELECT organization_id::text,decision_record_id FROM public.audit_records')).rows
   assert.ok(ledger.length<=owner.maxNewObjects&&ledger.every(row=>row.organization_id===owner.organizationId&&owner.decisions.some(d=>d.decisionId===row.decision_record_id)),'ISOLATED_SERVED_PLATFORM_LEDGER_REQUIRED')
  }finally{await platform.query('ROLLBACK').catch(()=>undefined);await platform.end()}
  const before=await read(async db=>{
   const row=(await db.query(`SELECT o.envelope,o.envelope_sha256,o.claim_id::text,r.actor_id,a.status,a.generation,
    encode(sha256(convert_to(to_jsonb(o)::text,'UTF8')),'hex') AS producer_hash,
    (SELECT encode(sha256(convert_to(to_jsonb(c)::text,'UTF8')),'hex') FROM public.claims c WHERE c.organization_id=o.organization_id AND c.claim_id=o.claim_id) AS claim_hash
    FROM public.ue_decision_proof_recovery_attempts a JOIN public.ue_decision_proof_obligations o ON o.organization_id=a.organization_id AND o.decision_id=a.decision_id
    JOIN public.ue_decision_proof_recovery_requests r ON r.id=a.id AND r.organization_id=a.organization_id
    WHERE a.id=$1 AND a.organization_id=$2 AND a.decision_id=$3`,[recoveryAttemptId,owner.organizationId,decisionId])).rows[0]
   assert.ok(row);assert.equal(row.generation,1);assert.ok(['pending','settled'].includes(row.status));assert.equal(row.envelope_sha256,declared.envelopeDigest);assert.equal(row.claim_id,declared.claimId)
   assert.equal(row.actor_id,'ue-qa-officer-primary');assert.match(row.producer_hash,/^[a-f0-9]{64}$/);assert.match(row.claim_hash,/^[a-f0-9]{64}$/)
   return row
  })
  save({event:'preserved_producer_verified',producerSha256:before.producer_hash,claimSha256:before.claim_hash})
  check()
  const workerRaw=await import('../../lib/audit/decision-proof-recovery-worker.js'),worker=(workerRaw as unknown as {default?:typeof workerRaw}).default??workerRaw
  const systemRaw=await import('../../lib/db/system-transaction-scope.js'),system=(systemRaw as unknown as {default?:typeof systemRaw}).default??systemRaw
  const executorRaw=await import('../../lib/authority/store/route-adapter.js'),executor=(executorRaw as unknown as {default?:typeof executorRaw}).default??executorRaw
  const report=await worker.processExactDecisionProofRecovery(work=>system.withSystemContext(tx=>work(executor.drizzleExecutor(tx))),{organizationId:owner.organizationId,decisionId,recoveryAttemptId,generation:1})
  const proofRaw=await import('../../lib/audit/platform-decision-obligation.js'),proof=(proofRaw as unknown as {default?:typeof proofRaw}).default??proofRaw
  const verified=await proof.inspectPlatformDecisionProof(before.envelope,{requireProviderObject:true});assert.equal(verified?.status,'already_recorded')
  assert.ok(verified&&verified.status==='already_recorded');const auditRecordId=verified.auditRecordId
  const after=await read(async db=>{
   const row=(await db.query(`SELECT a.status,a.attempts,a.audit_record_id::text,encode(sha256(convert_to(to_jsonb(o)::text,'UTF8')),'hex') AS producer_hash,
    (SELECT encode(sha256(convert_to(to_jsonb(c)::text,'UTF8')),'hex') FROM public.claims c WHERE c.organization_id=o.organization_id AND c.claim_id=o.claim_id) AS claim_hash
    FROM public.ue_decision_proof_recovery_attempts a JOIN public.ue_decision_proof_obligations o ON o.organization_id=a.organization_id AND o.decision_id=a.decision_id WHERE a.id=$1 AND a.organization_id=$2 AND a.decision_id=$3`,[recoveryAttemptId,owner.organizationId,decisionId])).rows[0]
   assert.equal(row?.status,'settled');assert.equal(row.audit_record_id,auditRecordId);assert.equal(row.producer_hash,before.producer_hash);assert.equal(row.claim_hash,before.claim_hash);return row
  })
  check();save({event:'settlement_verified',executed:true,status:'settled',auditRecordId,providerVerified:true,attempts:after.attempts,worker:report,businessMutationReplayed:false,originalProducerRetained:true})
 }finally{if(deadline)clearTimeout(deadline);closeSync(out)}
}
main().then(()=>process.exit(0)).catch(()=>{process.stderr.write('SERVED_PROOF_SETTLEMENT_REFUSED_OR_INCOMPLETE\n');process.exit(2)})
