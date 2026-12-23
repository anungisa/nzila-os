/** Executes a fixed, candidate-owned phase against an already admitted owned
 * canonical runtime. --list collects source only and emits no execution receipt. */
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {existsSync,readFileSync,writeFileSync,mkdtempSync,realpathSync,rmSync} from 'node:fs'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {runPrivateQualifiedPhase,requirePrivateC01Environment} from '../../../../tooling/scripts/lib/ue-c01-private-run.mjs'
import {fileURLToPath} from 'node:url'
import {ownedRuntimeOperatorUrl,readRuntimeFixtureAuth} from '../../scripts/runtime/fixture-auth'
import {evaluateServedPhaseAdmission,servedPhaseSelection,type ServedPhase} from './served-phase-admission.mjs'
import {readOwnedServedRuntimeAdmission,readOwnedServedRestart} from '../../../../tooling/scripts/lib/ue-served-runtime-admission.mjs'
import {SUPPLEMENT_PHASE,SUPPLEMENT_MANIFEST,validateSupplementManifest,phaseRequiresDemoEvidence,readReviewedEvidenceRecipient,sealFrozenDemoPhase,type DemoEvidenceCustody} from '../../../../tooling/scripts/lib/ue-frozen-demo-evidence.mjs'
const app=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),repo=path.resolve(app,'../..')
const defaultManifestPath='apps/union-eyes/e2e/helpers/served-phase-manifest.json'
const sha=(text:string|Buffer)=>createHash('sha256').update(text).digest('hex')
const git=(...args:string[])=>execFileSync('git',['--no-optional-locks','-c','core.checkStat=minimal','-c','core.trustctime=false','-c','core.fsmonitor=false',...args],{cwd:repo,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()
export async function runOwnedServedPhase(mode:string,phaseId:string){
 requirePrivateC01Environment(process.env)
 const selectedManifestPath=phaseId===SUPPLEMENT_PHASE?SUPPLEMENT_MANIFEST:defaultManifestPath,manifestText=readFileSync(path.join(repo,selectedManifestPath),'utf8')
 const manifest=JSON.parse(manifestText) as {schema:string;phases:Record<string,ServedPhase>}
 const phase=phaseId===SUPPLEMENT_PHASE?validateSupplementManifest(manifest):manifest.phases[phaseId]
 if(!['--list','--run-owned'].includes(mode)||!phase)throw Error('Use --list|--run-owned <source-owned phaseId>')
 const selection:string[]=servedPhaseSelection(phase),environment={...phase.env}
 if(mode==='--list'){
  const state=realpathSync(mkdtempSync(path.join(tmpdir(),'ue-qualified-source-collection-')))
  // Execution admits only the canonical runtime, and some titles depend on it, so collection declares the same one.
  const collectionEnvironment:NodeJS.ProcessEnv={...process.env,...environment,UE_CANONICAL_BOOTSTRAP_V2:'1'}
  for(const name of Object.keys(collectionEnvironment))if(name.startsWith('PG')||name.startsWith('UE_NATIVE_')||['DATABASE_URL','SYSTEM_DATABASE_URL','AUTH_DATABASE_URL','AUTH_SYSTEM_DATABASE_URL','UE_AUTHORITY_COMBINED_URL','UE_CENSUS_URL','UE_AUTHORITY_PG_URL'].includes(name))delete collectionEnvironment[name]
  try{const result=await runPrivateQualifiedPhase({state,candidate:git('rev-parse','HEAD'),phaseId,mode:'COLLECT',environment:collectionEnvironment})
   return {phaseId,mode:'SOURCE_COLLECTION_ONLY',status:result.valid?'COLLECTED':'FAILED',report:result.report}
  }finally{rmSync(state,{recursive:true,force:true})}
 }
 if(process.env.QA_TEST_ENV!=='true'||process.env.UE_ENVIRONMENT!=='local'||process.env.UE_CANONICAL_BOOTSTRAP_V2!=='1')throw Error('Admitted owned canonical local runtime required')
 const state=process.env.UE_RUNTIME_STATE_DIR;if(!state||!path.isAbsolute(state))throw Error('Explicit private owned runtime state directory required')
 if(git('status','--porcelain','--untracked-files=all'))throw Error('Preserve all source in the selected clean candidate before qualification')
 const sourceSha=git('rev-parse','HEAD');if(process.env.UE_RUNTIME_CANDIDATE_SHA!==sourceSha)throw Error('Explicit exact current candidate binding required')
 if(git('show',sourceSha+':'+selectedManifestPath)!==manifestText.trim())throw Error('Phase manifest differs from selected candidate')
 const evidenceRecipient=phaseRequiresDemoEvidence(phaseId)?readReviewedEvidenceRecipient(repo,sourceSha):null
 const operatorUrl=ownedRuntimeOperatorUrl(),fixture=readRuntimeFixtureAuth(operatorUrl);if(!fixture?.databaseFingerprint)throw Error('Private actual canonical database fixture provenance required')
 const origin=new URL(process.env.PLAYWRIGHT_BASE_URL??'');if(origin.protocol!=='http:'||!['127.0.0.1','localhost'].includes(origin.hostname)||origin.username||origin.password)throw Error('Owned loopback target required')
 const version=await fetch(new URL('/api/version',origin),{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)})
 const servedBuild=await version.json() as {app?:string;gitSha?:string;artifactId?:string};if(!version.ok||servedBuild.app!=='union-eyes'||servedBuild.gitSha!==sourceSha)throw Error('Actual served candidate differs')
 const runtime=await readOwnedServedRuntimeAdmission({stateDirectory:state,sourceSha,origin:origin.origin,operatorUrl})
 if(runtime.runtimeBinding.databaseFingerprint!==fixture.databaseFingerprint||runtime.runtimeBinding.runtimeProfile!==phase.runtimeProfile)throw Error('Measured runtime database/profile differs from this source-owned phase; no journey executed')
 const measuredIdentity=runtime.runtimeBinding.servedBuild
 if(!measuredIdentity||typeof measuredIdentity!=='object'||!('artifactId'in measuredIdentity)||servedBuild.artifactId!==measuredIdentity.artifactId)throw Error('Actual HTTP artifact identity differs from measured runtime; no journey executed')
 if(phaseId===SUPPLEMENT_PHASE){
  const packetManifest=readFileSync(path.join(repo,defaultManifestPath),'utf8'),packetReportBytes=readFileSync(path.join(state,'served-phase-packet.json')),packetReceipt=JSON.parse(readFileSync(path.join(state,'served-phase-packet.receipt.json'),'utf8'))
  const packet=evaluateServedPhaseAdmission({receipt:packetReceipt,sourceSha,manifestText:packetManifest,manifestSha256:sha(packetManifest),phaseId:'packet',resultsSha256:sha(packetReportBytes),report:JSON.parse(packetReportBytes.toString())})
  if(packet.problems.length||packetReceipt.runtimeBindingFile?.sha256!==runtime.bindingFile.sha256||packetReceipt.databaseFingerprint!==fixture.databaseFingerprint||packetReceipt.servedBuild?.artifactId!==servedBuild.artifactId)throw Error('Actual admitted same-runtime packet producer phase required before supplemental effects')
 }
 const restart=phase.requiresRestart?await readOwnedServedRestart({stateDirectory:state,sourceSha,origin:origin.origin,operatorUrl}):null
 const reportPath=path.join(state,`served-phase-${phaseId}.json`),receiptPath=path.join(state,`served-phase-${phaseId}.receipt.json`)
 if(existsSync(reportPath)||existsSync(receiptPath))throw Error('Preserve prior evidence; select a fresh phase/runtime namespace')
 const startedAt=new Date().toISOString()
 const result=await runPrivateQualifiedPhase({state,candidate:sourceSha,phaseId,environment:{...process.env,...environment},timeoutMs:45*60_000})
 if(result.report)writeFileSync(reportPath,JSON.stringify(result.report)+'\n',{flag:'wx',mode:0o600})
 const resultsText=existsSync(reportPath)?readFileSync(reportPath,'utf8'):null
 let runtimeBindingRevalidated=false
 let restartProofRevalidated=!phase.requiresRestart
 try{
  const after=await readOwnedServedRuntimeAdmission({stateDirectory:state,sourceSha,origin:origin.origin,operatorUrl})
  runtimeBindingRevalidated=JSON.stringify(after.runtimeArtifact)===JSON.stringify(runtime.runtimeArtifact)&&after.bindingFile.sha256===runtime.bindingFile.sha256
  if(restart){const observed=await readOwnedServedRestart({stateDirectory:state,sourceSha,origin:origin.origin,operatorUrl});restartProofRevalidated=observed.restartProofFile.sha256===restart.restartProofFile.sha256}
 }catch{/* Keep the actual execution report and a fixed refusal; no credentials from child errors are persisted. */}
 let demoEvidenceCustody:DemoEvidenceCustody|{schema:string;status:string;failureCodes:string[]}|undefined
 if(evidenceRecipient){try{
  const sourceStable=git('rev-parse','HEAD')===sourceSha&&!git('status','--porcelain','--untracked-files=all')
  const recipientAfter=readReviewedEvidenceRecipient(repo,sourceSha)
  if(recipientAfter.recordSha256!==evidenceRecipient.recordSha256||recipientAfter.provenanceSha256!==evidenceRecipient.provenanceSha256)throw Error('Recipient source changed')
  demoEvidenceCustody=sealFrozenDemoPhase({state,recipient:evidenceRecipient,context:{schema:'UE_UX05_TRUSTED_RUNTIME/1',candidateSha:sourceSha,databaseFingerprint:fixture.databaseFingerprint,runtimeBindingSha256:runtime.bindingFile.sha256,artifactIdentitySha256:sha(JSON.stringify(servedBuild.artifactId)),phaseExecutionRunId:result.runId,phaseId},privateRun:result.directory,phase,report:result.report,driver:result.result,runtimeRevalidated:runtimeBindingRevalidated,sourceStable})
 }catch{demoEvidenceCustody={schema:'UE_UX05_ENCRYPTED_PHASE/1',status:'CUSTODY_FAILED_PRIVATE_ORIGINALS_PRESERVED',failureCodes:['LOSSLESS_CUSTODY_FAILED']}}}
 const receipt={kind:'UE-SERVED-PHASE-EXECUTION-V1',phaseId,sourceSha,manifestSha256:sha(manifestText),selection,environment,startedAt,finishedAt:new Date().toISOString(),exitCode:result.valid?0:1,diagnosticCustody:{schema:'UE_QUALIFIED_PRIVATE_EXECUTION/1',runId:result.runId,reportSha256:result.reportSha256,reaped:result.result.reaped,rawDiagnosticsPrivate:true},...(demoEvidenceCustody?{demoEvidenceCustody}:{}),execution:'EXECUTED',qualification:'SERVED_SOURCE_COHORT_ONLY',servedBuild,databaseFingerprint:fixture.databaseFingerprint,resultsSha256:resultsText?sha(resultsText):null,runtimeArtifact:runtime.runtimeArtifact,runtimeBinding:runtime.runtimeBinding,runtimeBindingFile:runtime.bindingFile,runtimeBindingRevalidated,...(restart?{...restart,restartProofRevalidated}:{}),buildArtifactAttestation:'CHECKED_SAME_OWNED_RUNTIME_FULL_ENGINEERING_ARTIFACTS'}
 writeFileSync(receiptPath,JSON.stringify(receipt,null,2)+'\n',{mode:0o600})
 if(!resultsText)throw Error('Actual Playwright report missing; failed execution receipt preserved')
 if(!runtimeBindingRevalidated)throw Error('Measured owned runtime changed or could not be revalidated after execution; report preserved')
 if(!restartProofRevalidated)throw Error('Actual restart preparation/process lineage changed; persistence report preserved')
 const admission=evaluateServedPhaseAdmission({receipt,sourceSha,manifestText,manifestSha256:sha(manifestText),phaseId,resultsSha256:sha(resultsText),report:JSON.parse(resultsText)})
 if(admission.problems.length)throw Error('Phase evidence not admitted: '+admission.problems.join('; '))
 if(git('rev-parse','HEAD')!==sourceSha||git('status','--porcelain','--untracked-files=all'))throw Error('Candidate changed during execution')
 return {phaseId,sourceSha,reportPath,receiptPath,receiptSha256:sha(readFileSync(receiptPath)),qualification:'SERVED_SOURCE_COHORT_ONLY',acceptance:'NOT_ASSERTED'}
}
async function main(){
 const[mode,phaseId,...extra]=process.argv.slice(2)
 if(extra.length)throw Error('Unexpected phase arguments')
 const result=await runOwnedServedPhase(mode,phaseId)
 process.stdout.write(JSON.stringify(result)+'\n')
 if('status'in result&&result.status!=='COLLECTED')process.exitCode=1
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))void main().catch(()=>{process.stderr.write('QUALIFIED_SERVED_PHASE_REFUSED_OR_FAILED_PRIVATE_DIAGNOSTICS_RETAINED\n');process.exitCode=1})
