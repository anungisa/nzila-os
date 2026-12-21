/** Read-only owned-host manifest preparation. Creates one private manifest with
 * exclusive-create semantics; never seeds history or grants application authority.
 */
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync,statSync,writeFileSync} from 'node:fs'
import path from 'node:path'
import pg from 'pg'
import {z} from 'zod'
import {ownedRuntimeOperatorUrl,readRuntimeFixtureAuth} from '../../scripts/runtime/fixture-auth'
import {assertCurrentSourceCommitments} from '../../scripts/bootstrap-v2/source'
import {manifestShape,ORG,assertOwnedContainer,assertEnabledOrigin} from './contract'
import {requireViewportProfile} from './viewport-profile'
import {loadServedSettlementQualification,readPrivateSettlementWitness,assertServedPlatformTransport} from './settlement-witness'

const input=z.strictObject({decisionId:z.guid(),producerAuditId:z.guid(),producerEvidencePath:z.string().min(1)})
const shape=z.strictObject({en:input,fr:input,revoked:input,foreign:input})
const hash=(bytes:string|Buffer)=>createHash('sha256').update(bytes).digest('hex')
async function main(){
 assert.equal(process.env.UE_PROOF_RECOVERY_SERVED_ACCEPTANCE,'owned-enabled-v1')
 const profile=requireViewportProfile(process.env.UE_PROOF_RECOVERY_VIEWPORT_PROFILE)
 const [inputPath,outputPath]=process.argv.slice(2);assert.ok(inputPath&&outputPath&&path.isAbsolute(inputPath)&&path.isAbsolute(outputPath))
 assert.equal(statSync(inputPath).mode&0o077,0,'PRIVATE_PRODUCER_INPUT_REQUIRED')
 const inputs=shape.parse(JSON.parse(readFileSync(inputPath,'utf8')))
 const operator=ownedRuntimeOperatorUrl(),auth=readRuntimeFixtureAuth(operator)
 assert.ok(auth)
 const containerId=process.env.UE_RUNTIME_POSTGRES_CONTAINER_ID??'';assert.match(containerId,/^[a-f0-9]{64}$/)
 const tokenPath=process.env.UE_RUNTIME_OWNER_TOKEN_FILE??'';assert.ok(path.isAbsolute(tokenPath));assert.equal(statSync(tokenPath).mode&0o077,0)
 const token=readFileSync(tokenPath,'utf8').trim(),[container]=JSON.parse(execFileSync('docker',['inspect',containerId],{encoding:'utf8'}))
 assertOwnedContainer(container,containerId,token,operator)
 const app=path.resolve(__dirname,'../..'),repo=path.resolve(app,'../..')
 const gitSha=execFileSync('git',['rev-parse','HEAD'],{cwd:repo,encoding:'utf8'}).trim()
 const plan=readFileSync(path.join(repo,'docs/union-eyes/bootstrap-v2/UE_CANONICAL_SCHEMA_V2_SOURCE_PLAN.json'))
 assertCurrentSourceCommitments(JSON.parse(plan.toString()))
 const origin=assertEnabledOrigin(process.env.PLAYWRIGHT_BASE_URL??'')
 const version=await fetch(origin.origin+'/api/version',{redirect:'manual',cache:'no-store'});assert.equal(version.status,200)
 const identity=await version.json()as{gitSha?:unknown;artifactId?:unknown};assert.equal(identity.gitSha,gitSha)
 const expectedArtifact=process.env.UE_PROOF_RECOVERY_EXPECTED_ARTIFACT_ID
 assert.ok(expectedArtifact&&expectedArtifact!=='unknown','QUALIFIED_HOST_FROZEN_ARTIFACT_ID_REQUIRED')
 assert.equal(identity.artifactId,expectedArtifact,'LIVE_METADATA_CANNOT_DEFINE_ITS_OWN_EXPECTED_ARTIFACT')
 const db=new pg.Client({connectionString:operator});await db.connect()
 try{
  await db.query('BEGIN READ ONLY')
  const number=Number((await db.query('SHOW server_version_num')).rows[0].server_version_num);assert.ok(number>=160000&&number<170000)
  const entries=await Promise.all(Object.entries(inputs).map(async([key,p])=>{
   assert.ok(path.isAbsolute(p.producerEvidencePath));assert.equal(statSync(p.producerEvidencePath).mode&0o077,0)
   const[row]=(await db.query('SELECT claim_id::text,envelope_sha256,status,failure_code FROM ue_decision_proof_obligations WHERE decision_id=$1 AND organization_id=$2',[p.decisionId,ORG])).rows
   assert.ok(row,'QUALIFIED_HOST_MUST_SUPPLY_A_GENUINE_RETAINED_PRODUCER')
   assert.equal(row.status,'quarantined');assert.equal(row.failure_code,'PROVIDER_OBJECT_UNAVAILABLE_RETRY_EXHAUSTED')
   return[key,{...p,claimId:row.claim_id,envelopeDigest:row.envelope_sha256,producerEvidenceSha256:hash(readFileSync(p.producerEvidencePath))}]
  }))
  const settlementMode=process.env.UE_PROOF_RECOVERY_SERVED_SETTLEMENT
  assert.ok(settlementMode===undefined||settlementMode==='qualified-provider-v1','EXPLICIT_QUALIFIED_SETTLEMENT_SCOPE_REQUIRED')
  const ownerPlanPath=process.env.UE_PROOF_RECOVERY_SETTLEMENT_OWNER_PLAN
  assert.equal(Boolean(ownerPlanPath),settlementMode==='qualified-provider-v1','OWNER_PLAN_AND_SETTLEMENT_SCOPE_MUST_AGREE')
  const manifest=manifestShape.parse({schema:'ue.proof-recovery-served-fixture.v1',viewportProfile:profile,gitSha,
   buildId:readFileSync(path.join(app,'.next/BUILD_ID'),'utf8').trim(),artifactId:identity.artifactId,
   sourcePlanSha256:hash(plan),databaseFingerprint:auth.databaseFingerprint,containerId,ownerTokenPath:tokenPath,
   producerFixtures:Object.fromEntries(entries),...(ownerPlanPath?{settlement:{ownerPlanPath,ownerPlanSha256:readPrivateSettlementWitness(ownerPlanPath).sha256}}:{})})
  if(manifest.settlement){const owner=loadServedSettlementQualification(manifest.settlement,manifest);assertServedPlatformTransport(process.env.PLATFORM_DATABASE_URL??'',owner,operator)}
  writeFileSync(outputPath,JSON.stringify(manifest,null,2)+'\n',{mode:0o600,flag:'wx'})
  process.stdout.write('Created private owned served-admission manifest; no acceptance journey executed.\n')
 }finally{await db.query('ROLLBACK');await db.end()}
}
main().catch(error=>{process.stderr.write((error instanceof assert.AssertionError?'Owned fixture admission refused':'Manifest preparation failed')+'; no browser qualification was executed.\n');process.exitCode=1})
