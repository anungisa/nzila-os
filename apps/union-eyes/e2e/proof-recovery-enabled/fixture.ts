/** Owned served acceptance plumbing. Never creates historical envelopes, resets
 * terminal rows, installs authority by SQL or starts jobs. Default mode never contacts
 * a provider; the separately frozen qualified mode invokes the bounded real worker.
 * Four genuine retained producer fixtures must be supplied by the qualified host.
 */
import assert from 'node:assert/strict'
import {execFileSync,execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {createHash,randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import path from 'node:path'
import {ownedRuntimeOperatorClient,ownedRuntimeRestrictedClient} from '../../scripts/runtime/owned-fixture-client'
import {z} from 'zod'
import {type APIRequestContext} from '@playwright/test'
import {runtimeRequestAs} from '../helpers/runtime-auth'
import {ownedRuntimeOperatorUrl,readRuntimeFixtureAuth} from '../../scripts/runtime/fixture-auth'
import {UE_TEST_USERS as U} from '../../tests/fixtures/test-users'
// Static on purpose: a dynamic import() hands the TypeScript file to Node uncompiled.
import {boundEnvelope} from '../../lib/audit/decision-proof-registry'
import {manifestShape,ORG,assertEnabledOrigin,assertOwnedContainer,assertCurrentBindings,assertRetainedProducerBinding,assertApplicationTransports,applicationTransportKeys,type Producer} from './contract'
import {RUNTIME_LOGIN_BINDINGS} from '../../../../tooling/scripts/lib/ue-runtime-canonical-auth.mjs'
import {requireViewportProfile,claimFreshProfileNamespace} from './viewport-profile'
import {assertGenuineProducerLineage,readOriginalProducer} from './producer-lineage-contract'
import {assertPrivateProducerFile,readPrivateProducerEvidence} from './producer-lineage-host'
import {loadServedSettlementQualification,assertServedPlatformTransport,readPrivateSettlementWitness} from './settlement-witness'
export {manifestShape,ORG}
export type {Producer}
export const BASE='/api/admin/operations/proof-obligations'
// The screen belongs to operational administrators; the office opens it, and only the accepted mandate lets this person recover anything.
export const PEOPLE={issuer:U.executivePrimary,first:U.governanceApprover,second:U.financePreparer,
 actor:U.adminPrimary,foreign:U.memberSecondary}as const
type Person=keyof typeof PEOPLE
type Row=Record<string,unknown>
const record=(value:unknown):Row=>{assert.ok(value&&typeof value==='object'&&!Array.isArray(value));return value as Row}
const uuid=(value:unknown)=>z.guid().parse(value)
const hash=(bytes:string|Buffer)=>createHash('sha256').update(bytes).digest('hex')
const privateJson=(file:string)=>readPrivateProducerEvidence(file)

export async function openEnabledProofFixture(){
 assert.equal(process.env.UE_PROOF_RECOVERY_SERVED_ACCEPTANCE,'owned-enabled-v1')
 assert.equal(process.env.UE_DECISION_PROOF_RECOVERY_ENABLED,'true','ENABLE_ONLY_IN_THE_OWNED_SERVER_START_ENVIRONMENT')
 assert.equal(process.env.PLAYWRIGHT_TEST_AUTH,'false','REAL_PASSWORD_MFA_AND_SESSION_AUTHENTICATION_REQUIRED')
 const profile=requireViewportProfile(process.env.UE_PROOF_RECOVERY_VIEWPORT_PROFILE)
 assert.equal(process.env.QA_TEST_ENV,'true');assert.equal(process.env.UE_ENVIRONMENT,'local');assert.equal(process.env.UE_CANONICAL_BOOTSTRAP_V2,'1')
 const origin=assertEnabledOrigin(process.env.PLAYWRIGHT_BASE_URL??'')
 const manifestPath=process.env.UE_PROOF_RECOVERY_SERVED_FIXTURE??'',document=privateJson(manifestPath)
 const manifest=manifestShape.parse(document.value)
 const settlementMode=process.env.UE_PROOF_RECOVERY_SERVED_SETTLEMENT
 assert.ok(settlementMode===undefined||settlementMode==='qualified-provider-v1')
 assert.equal(Boolean(manifest.settlement),settlementMode==='qualified-provider-v1','EXPLICIT_FROZEN_SETTLEMENT_SCOPE_REQUIRED')
 const settlementOwner=manifest.settlement?loadServedSettlementQualification(manifest.settlement,manifest):null
 const app=path.resolve(__dirname,'../..'),repo=path.resolve(app,'../..')
 assert.equal(execFileSync('git',['rev-parse','HEAD'],{cwd:repo,encoding:'utf8'}).trim(),manifest.gitSha)
 assert.equal(readFileSync(path.join(app,'.next/BUILD_ID'),'utf8').trim(),manifest.buildId,'EXACT_FROZEN_LOCAL_BUILD_REQUIRED')
 const planBytes=readFileSync(path.join(repo,'docs/union-eyes/bootstrap-v2/UE_CANONICAL_SCHEMA_V2_SOURCE_PLAN.json'))
 assert.equal(hash(planBytes),manifest.sourcePlanSha256)
 const tokenFile=manifest.ownerTokenPath;assert.ok(path.isAbsolute(tokenFile));assertPrivateProducerFile(tokenFile)
 const token=readFileSync(tokenFile,'utf8').trim()
 const [container]=JSON.parse(execFileSync('docker',['inspect',manifest.containerId],{encoding:'utf8'}))
 const operator=ownedRuntimeOperatorUrl(),auth=readRuntimeFixtureAuth(operator)
 assertOwnedContainer(container,manifest.containerId,token,operator)
 assert.equal(auth?.databaseFingerprint,manifest.databaseFingerprint)
 assertApplicationTransports(process.env,operator)
 if(settlementOwner)assertServedPlatformTransport(process.env.PLATFORM_DATABASE_URL??'',settlementOwner,operator)
 const version=await fetch(origin.origin+'/api/version',{redirect:'manual',cache:'no-store'});assert.equal(version.status,200)
 const identity=record(await version.json())
 assert.equal(identity.gitSha,manifest.gitSha,'SAME_BUILD_HTTP_IDENTITY_REQUIRED')
 assert.notEqual(manifest.artifactId,'unknown');assert.equal(identity.artifactId,manifest.artifactId,'EXACT_SERVED_ARTIFACT_REQUIRED')
 assertCurrentBindings(manifest,{viewportProfile:profile,gitSha:identity.gitSha,buildId:readFileSync(path.join(app,'.next/BUILD_ID'),'utf8').trim(),
  artifactId:identity.artifactId,sourcePlanSha256:hash(planBytes),databaseFingerprint:auth!.databaseFingerprint})
 const health=await fetch(origin.origin+'/api/health',{redirect:'manual',cache:'no-store'});assert.equal(health.status,200)
 const healthy=record(await health.json());assert.equal(healthy.ok,true)
 for(const key of ['database','auth','catalogAuthority'])assert.equal(record(record(healthy.checks)[key]).status,'ok')
 const db=ownedRuntimeOperatorClient();await db.connect()
 const clients=new Map<Person,APIRequestContext>(),mandates:string[]=[],rules:string[]=[]
 const rows=async<T=Row>(sql:string,params:unknown[]=[]) => (await db.query(sql,params)).rows as T[]
 const api=async(who:Person)=>{let client=clients.get(who);if(!client){const actor=PEOPLE[who];client=await runtimeRequestAs(actor.userId,actor.orgId,{'x-ue-expected-organization':actor.orgId});clients.set(who,client)}return client}
 const call=async(who:Person,url:string,body:unknown={},status=200)=>{
  const response=await(await api(who)).post(url,{data:body});assert.equal(response.status(),status,await response.text())
  const json=record(await response.json());assert.equal(json.success,true);return record(json.data)
 }
 const vote=async(who:'first'|'second',id:string)=>call(who,`/api/governance/authority/approvals/${id}/decisions`,{decision:'approved'},201)
 const baseline=async(p:Producer)=>({
  claim:await rows("SELECT encode(sha256(convert_to(to_jsonb(c)::text,'UTF8')),'hex') AS hash FROM claims c WHERE organization_id=$1 AND claim_id=$2",[ORG,p.claimId]),
  original:await rows("SELECT encode(sha256(convert_to(to_jsonb(o)::text,'UTF8')),'hex') AS hash FROM ue_decision_proof_obligations o WHERE organization_id=$1 AND decision_id=$2",[ORG,p.decisionId]),
 })
 try{
  const versionNumber=Number((await rows('SHOW server_version_num'))[0].server_version_num)
  assert.ok(versionNumber>=160000&&versionNumber<170000,'OWNED_NATIVE_PG16_REQUIRED')
  await db.query('BEGIN READ ONLY');assert.equal((await rows("SELECT current_setting('transaction_read_only') AS mode"))[0].mode,'on')
  for(const[name,key]of Object.entries(applicationTransportKeys)){
   const binding=RUNTIME_LOGIN_BINDINGS.find(value=>value.key===key);assert.ok(binding)
   const restricted=ownedRuntimeRestrictedClient(process.env[name]);await restricted.connect()
   try{
    await restricted.query('BEGIN READ ONLY')
    assert.deepEqual((await restricted.query('SELECT session_user AS name,rolcanlogin,rolsuper,rolbypassrls,rolinherit,rolcreatedb,rolcreaterole,rolreplication FROM pg_roles WHERE rolname=session_user')).rows,
     [{name:binding.role,rolcanlogin:true,rolsuper:false,rolbypassrls:false,rolinherit:false,rolcreatedb:false,rolcreaterole:false,rolreplication:false}])
    assert.deepEqual((await restricted.query('SELECT parent.rolname AS target,m.admin_option,m.inherit_option,m.set_option FROM pg_auth_members m JOIN pg_roles member ON member.oid=m.member JOIN pg_roles parent ON parent.oid=m.roleid WHERE member.rolname=session_user')).rows,
     [{target:binding.target,admin_option:false,inherit_option:false,set_option:true}])
   }finally{await restricted.query('ROLLBACK').catch(()=>undefined);await restricted.end()}
  }
  // No write-capable inspection connection is retained. Source materialization is
  // an explicit host prerequisite; this browser harness refuses to invent it.
  const origins:{databaseFingerprint:string;containerId:string}[]=[]
  for(const [slot,p] of Object.entries(manifest.producerFixtures)){
   const evidence=readPrivateProducerEvidence(p.producerEvidencePath)
   assert.equal(evidence.sha256,p.producerEvidenceSha256,'PRESERVED_PRODUCER_EVIDENCE_REQUIRED')
   const original=await readOriginalProducer(db,p.decisionId,p.producerAuditId)
   assertRetainedProducerBinding(p,original as unknown as Row)
   assert.ok(boundEnvelope(original.envelope,original as Parameters<typeof boundEnvelope>[1]),'ORIGINAL_IMMUTABLE_ENVELOPE_BINDING_REQUIRED')
   const receipt=assertGenuineProducerLineage(evidence.value,{candidate:manifest.gitSha,viewportProfile:profile,
    slot:slot as 'en'|'fr'|'revoked'|'foreign',sourceHash:relative=>hash(readFileSync(path.join(repo,relative))),row:original})
   origins.push({databaseFingerprint:receipt.databaseFingerprint,containerId:receipt.containerId})
  }
  for(const origin of origins)assert.deepEqual(origin,origins[0],'ONE_ORIGINAL_PRODUCER_HOST_REQUIRED')
  assert.equal(process.env.UE_PROOF_RECOVERY_CLONE_CUSTODY_FILE,manifest.cloneCustody?.path,'EXACT_FROZEN_CLONE_CUSTODY_REQUIRED')
  // Source commitments and the observed host are read by the constructor's own modules, which this runner cannot compile.
  await promisify(execFile)(process.execPath,['--import','tsx',path.join(app,'e2e/proof-recovery-enabled/check-owned-host.mts'),manifestPath,document.sha256],
   {cwd:app,timeout:120000,env:{...process.env,TSX_TSCONFIG_PATH:path.join(app,'tsconfig.json')}})
  assert.deepEqual(await rows("SELECT id FROM ue_governance_instrument_versions WHERE organization_id=$1 AND instrument_key='proof-recovery' AND approved_at IS NOT NULL",[ORG]),[],'FRESH_OWNED_POLICY_NAMESPACE_REQUIRED')
  assert.deepEqual(await rows("SELECT id FROM ue_authority_issuance_rules WHERE organization_id=$1 AND domain='governance_review' AND operation IN('issue','revoke') AND status='active'",[ORG]),[],'DO_NOT_REPLACE_EXISTING_AUTHORITY_RULES')
  assert.equal(hash(readFileSync(manifestPath)),document.sha256,'FROZEN_MANIFEST_CHANGED_DURING_PREFLIGHT')
  const consumptionMarker=claimFreshProfileNamespace({stateDirectory:process.env.UE_RUNTIME_STATE_DIR??'',viewportProfile:profile,
   containerId:manifest.containerId,databaseFingerprint:manifest.databaseFingerprint,manifestSha256:document.sha256})
  for(const operation of ['issue','revoke']){
   const draft=await call('issuer','/api/governance/authority/rules',{domain:'governance_review',operation,issuerCapacities:['executive'],allowedPowers:operation==='issue'?['recover_proof']:[],maxTermDays:operation==='issue'?1:null,requiresAcceptance:operation==='issue',requiredIndependentApprovals:operation==='issue'?1:0},201)
   const id=uuid((draft.ruleIds as unknown[])[0]);rules.push(id)
   const adoption=await call('issuer',`/api/governance/authority/rules/${id}/adoption`,{sourceInstrument:'Owned synthetic served proof recovery acceptance; not institutional adoption',namedApproverIds:[PEOPLE.first.userId,PEOPLE.second.userId]},201)
   const approvalId=uuid(adoption.approvalRequestId);await vote('first',approvalId);await vote('second',approvalId)
   await call('first',`/api/governance/authority/rules/${id}/activate`,{approvalRequestId:approvalId})
  }
  const policy=await call('issuer','/api/governance/instruments/policy/proof-recovery/versions',{content:{schema:'ue.proof-recovery-policy.v1',organizationId:ORG,allowedFailureClasses:['transient_provider'],maxRecoveryGenerations:1,maxAttemptsPerRecovery:1,authorizationMinutes:60,approverIds:[PEOPLE.first.userId,PEOPLE.second.userId].sort()},sourceInstrument:'Owned synthetic served recovery policy; not institutional adoption',namedApproverIds:[PEOPLE.first.userId]},201)
  const policyVersionId=uuid(policy.versionId);await vote('first',uuid(policy.approvalRequestId))
  await call('first',`/api/governance/instruments/policy/proof-recovery/versions/${policyVersionId}/approve`)
  const list=await(await api('actor')).get(BASE);assert.equal(list.status(),200)
  assert.equal(record(record(await list.json()).data).recoveryEnabled,true,'ACTUAL_SERVED_ENABLED_CONFIGURATION_REQUIRED')
  const grant=async(p:Producer)=>{
   const now=(await rows<{now:Date}>('SELECT clock_timestamp() AS now'))[0].now,id=randomUUID()
   const fields={holderUserId:PEOPLE.actor.userId,kind:'governance_review',powers:['recover_proof'],scope:{resourceIds:[p.decisionId]},sourceInstrument:'Owned synthetic exact proof recovery mandate',effectiveAt:new Date(now.getTime()-1000).toISOString(),expiresAt:new Date(now.getTime()+3600000).toISOString()}
   const q=await call('issuer',`/api/governance/authority/mandates/${id}/approval-request`,{...fields,namedApproverIds:[PEOPLE.first.userId]},201)
   await vote('first',uuid(q.approvalRequestId))
   await call('issuer','/api/governance/authority/mandates',{...fields,id,approvalRequestId:q.approvalRequestId},201);mandates.push(id)
   await call('actor',`/api/governance/authority/mandates/${id}/accept`)
   const [stored]=await rows("SELECT m.id FROM ue_authority_mandates m JOIN ue_authority_acceptances a ON a.organization_id=m.organization_id AND a.instrument_id=m.id AND a.accepted_by=m.principal_user_id WHERE m.id=$1 AND m.organization_id=$2 AND m.status='active' AND m.powers=ARRAY['recover_proof']::text[] AND m.scope=$3",[id,ORG,fields.scope]);assert.ok(stored)
   return id
  }
  const revoke=async(id:string)=>call('issuer',`/api/governance/authority/mandates/${id}/state`,{change:'revoke'})
  const body=(p:Producer)=>({operationId:randomUUID(),envelopeDigest:p.envelopeDigest,baseGeneration:0,expectedFailureCode:'PROVIDER_OBJECT_UNAVAILABLE_RETRY_EXHAUSTED',policyVersionId,purpose:'provider_restored',evidenceReference:'owned-served:provider-remediation-fixture'})
  const runQualifiedSettlement=async(p:Producer,recoveryAttemptId:string,replay=false)=>{
   assert.ok(settlementOwner&&manifest.settlement,'ACTUAL_QUALIFIED_PROVIDER_OWNER_INPUT_REQUIRED')
   assert.ok(settlementOwner.decisions.some(d=>d.decisionId===p.decisionId&&d.envelopeDigest===p.envelopeDigest))
   uuid(recoveryAttemptId);assert.equal(hash(readFileSync(manifestPath)),document.sha256)
   loadServedSettlementQualification(manifest.settlement,manifest)
   const receiptPath=path.join(path.resolve(process.env.UE_RUNTIME_STATE_DIR??''),`proof-recovery-settlement-${recoveryAttemptId}${replay?'.replay':''}.jsonl`)
   try{await promisify(execFile)(process.execPath,['--import','tsx',path.join(app,'e2e/proof-recovery-enabled/run-settlement.mts'),
    '--manifest',manifestPath,'--manifest-sha256',document.sha256,'--decision',p.decisionId,'--recovery',recoveryAttemptId,'--receipt',receiptPath,'--execute'],
    {cwd:repo,timeout:240000,maxBuffer:1024*1024,env:{...process.env,TSX_TSCONFIG_PATH:path.join(app,'tsconfig.json')}})}
   catch{throw Error('OWNED_SERVED_PROVIDER_SETTLEMENT_REFUSED_OR_INCOMPLETE')}
   const receipt=readPrivateSettlementWitness(receiptPath,undefined,1024*1024),events=receipt.bytes.toString().trim().split('\n').map(line=>record(JSON.parse(line)))
   const result=events.at(-1)!;assert.equal(result.event,'settlement_verified');assert.equal(result.decisionId,p.decisionId);assert.equal(result.recoveryAttemptId,recoveryAttemptId)
   assert.equal(result.providerVerified,true);assert.equal(result.status,'settled');assert.equal(result.originalProducerRetained,true);assert.equal(result.businessMutationReplayed,false)
   const auditRecordId=z.uuid().parse(result.auditRecordId),worker=z.object({attempted:z.number().int().min(0).max(1)}).passthrough().parse(result.worker)
   return {...result,receiptPath,receiptSha256:receipt.sha256,auditRecordId,worker}
  }
  const close=async()=>{try{for(const id of mandates){if((await rows('SELECT status FROM ue_authority_mandates WHERE id=$1',[id]))[0]?.status==='active')await revoke(id)}for(const id of rules)await call('issuer',`/api/governance/authority/rules/${id}/retire`)}finally{await Promise.all([...clients.values()].map(client=>client.dispose()));await db.query('ROLLBACK');await db.end()}}
  return{manifest,profile,consumptionMarker,settlementOwner,runQualifiedSettlement,api,call,vote,rows,grant,revoke,body,baseline,close,policyVersionId}
 }catch(error){await Promise.all([...clients.values()].map(client=>client.dispose()));await db.query('ROLLBACK').catch(()=>undefined);await db.end();throw error}
}
export type EnabledFixture=Awaited<ReturnType<typeof openEnabledProofFixture>>
