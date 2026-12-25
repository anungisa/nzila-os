/** Read-only owned-host manifest preparation. Creates one private manifest with
 * exclusive-create semantics; never seeds history or grants application authority.
 */
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync} from 'node:fs'
import path from 'node:path'
import {ownedRuntimeOperatorClient} from '../../scripts/runtime/owned-fixture-client'
import {z} from 'zod'
import {ownedRuntimeOperatorUrl,readRuntimeFixtureAuth} from '../../scripts/runtime/fixture-auth'
import {assertCurrentSourceCommitments} from '../../scripts/bootstrap-v2/source'
import {manifestShape,ORG,assertOwnedContainer,assertEnabledOrigin} from './contract'
import {requireViewportProfile} from './viewport-profile'
import {assertGenuineProducerLineage,readOriginalProducer} from './producer-lineage-contract'
import {assertPrivateProducerDirectory,assertPrivateProducerFile,readPrivateProducerEvidence} from './producer-lineage-host'
import {assertCurrentProducerHost} from './producer-host-observation'
import {loadServedSettlementQualification,readPrivateSettlementWitness,assertServedPlatformTransport} from './settlement-witness'

const input=z.strictObject({decisionId:z.guid(),producerAuditId:z.guid(),producerEvidencePath:z.string().min(1)})
const shape=z.strictObject({en:input,fr:input,revoked:input,foreign:input})
const hash=(bytes:string|Buffer)=>createHash('sha256').update(bytes).digest('hex')
async function main(){
 assert.equal(process.env.UE_PROOF_RECOVERY_SERVED_ACCEPTANCE,'owned-enabled-v1')
 const profile=requireViewportProfile(process.env.UE_PROOF_RECOVERY_VIEWPORT_PROFILE)
 const [inputPath,outputPath]=process.argv.slice(2);assert.ok(inputPath&&outputPath&&path.isAbsolute(inputPath)&&path.isAbsolute(outputPath))
 assertPrivateProducerDirectory(path.dirname(outputPath))
 const inputs=shape.parse(readPrivateProducerEvidence(inputPath).value)
 const operator=ownedRuntimeOperatorUrl(),auth=readRuntimeFixtureAuth(operator)
 assert.ok(auth)
 const containerId=process.env.UE_RUNTIME_POSTGRES_CONTAINER_ID??'';assert.match(containerId,/^[a-f0-9]{64}$/)
 const tokenPath=process.env.UE_RUNTIME_OWNER_TOKEN_FILE??'';assert.ok(path.isAbsolute(tokenPath));assertPrivateProducerFile(tokenPath)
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
 const db=ownedRuntimeOperatorClient();await db.connect()
 try{
  await db.query('BEGIN READ ONLY')
  const number=Number((await db.query('SHOW server_version_num')).rows[0].server_version_num);assert.ok(number>=160000&&number<170000)
  const origins:{databaseFingerprint:string;containerId:string}[]=[]
  const entries=await Promise.all(Object.entries(inputs).map(async([key,p])=>{
   const document=readPrivateProducerEvidence(p.producerEvidencePath)
   const row=await readOriginalProducer(db,p.decisionId,p.producerAuditId)
   assert.equal(row.organizationId,ORG)
   const original=assertGenuineProducerLineage(document.value,{candidate:gitSha,viewportProfile:profile,
    slot:key as 'en'|'fr'|'revoked'|'foreign',sourceHash:relative=>hash(readFileSync(path.join(repo,relative))),row})
   origins.push({databaseFingerprint:original.databaseFingerprint,containerId:original.containerId})
   return[key,{...p,claimId:row.claimId,envelopeDigest:row.digest,producerEvidenceSha256:document.sha256}]
  }))
  for(const origin of origins)assert.deepEqual(origin,origins[0],'ONE_ORIGINAL_PRODUCER_HOST_REQUIRED')
  const clonePath=process.env.UE_PROOF_RECOVERY_CLONE_CUSTODY_FILE
  const cloneCustody=clonePath?{path:clonePath,sha256:readPrivateProducerEvidence(clonePath).sha256}:undefined
  await assertCurrentProducerHost(db,origins[0],{candidate:gitSha,sourcePlanSha256:hash(plan),
   databaseFingerprint:auth.databaseFingerprint,containerId,producerFileSha256:hash(readFileSync(path.join(app,'e2e/proof-recovery-enabled/materialize-producers.mts'))),cloneCustody})
  const settlementMode=process.env.UE_PROOF_RECOVERY_SERVED_SETTLEMENT
  assert.ok(settlementMode===undefined||settlementMode==='qualified-provider-v1','EXPLICIT_QUALIFIED_SETTLEMENT_SCOPE_REQUIRED')
  const ownerPlanPath=process.env.UE_PROOF_RECOVERY_SETTLEMENT_OWNER_PLAN
  assert.equal(Boolean(ownerPlanPath),settlementMode==='qualified-provider-v1','OWNER_PLAN_AND_SETTLEMENT_SCOPE_MUST_AGREE')
  const manifest=manifestShape.parse({schema:'ue.proof-recovery-served-fixture.v1',viewportProfile:profile,gitSha,
   buildId:readFileSync(path.join(app,'.next/BUILD_ID'),'utf8').trim(),artifactId:identity.artifactId,
   sourcePlanSha256:hash(plan),databaseFingerprint:auth.databaseFingerprint,containerId,ownerTokenPath:tokenPath,...(cloneCustody?{cloneCustody}:{}),
   producerFixtures:Object.fromEntries(entries),...(ownerPlanPath?{settlement:{ownerPlanPath,ownerPlanSha256:readPrivateSettlementWitness(ownerPlanPath).sha256}}:{})})
  if(manifest.settlement){const owner=loadServedSettlementQualification(manifest.settlement,manifest);assertServedPlatformTransport(process.env.PLATFORM_DATABASE_URL??'',owner,operator)}
  writeFileSync(outputPath,JSON.stringify(manifest,null,2)+'\n',{mode:0o600,flag:'wx'})
  process.stdout.write('Created private owned served-admission manifest; no acceptance journey executed.\n')
 }finally{await db.query('ROLLBACK');await db.end()}
}
main().catch(error=>{process.stderr.write((error instanceof assert.AssertionError?'Owned fixture admission refused':'Manifest preparation failed')+'; no browser qualification was executed.\n');process.exitCode=1})
