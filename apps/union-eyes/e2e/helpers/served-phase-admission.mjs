/** Source-owned served phase obligations. Pure and dependency-free so the closure
 * evaluator can load the selected candidate's validator without importing app code. */
import {createHash} from 'node:crypto'
import {SUPPLEMENT_PHASE,validateSupplementManifest,phaseRequiresDemoEvidence} from '../../../../tooling/scripts/lib/ue-frozen-demo-evidence.mjs'
const digest=text=>createHash('sha256').update(text).digest('hex')
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
export function servedPhaseSelection(phase){
 return ['test','--config='+phase.config,...phase.files,...phase.projects.map(p=>'--project='+p),'--repeat-each='+phase.repeatEach,'--retries=0',...(phase.grep?['--grep',phase.grep]:[])]
}
export function evaluateServedPhaseAdmission({receipt,sourceSha,manifestText,manifestSha256,phaseId,resultsSha256,report}){
 const problems=[]
 let manifest;try{manifest=JSON.parse(manifestText)}catch{problems.push('invalid source manifest');return{problems,phase:null}}
 let phase=null
 try{phase=manifest?.schema==='ue.served-phase-manifest.v1'?manifest.phases?.[phaseId]:phaseId===SUPPLEMENT_PHASE?validateSupplementManifest(manifest):null}catch{problems.push('invalid supplemental source manifest')}
 if(!phase){problems.push('unknown source-owned phase');return{problems,phase:null}}
 if(digest(manifestText)!==manifestSha256)problems.push('manifest bytes digest mismatch')
 if(!/^[0-9a-f]{40}$/.test(sourceSha??''))problems.push('invalid candidate')
 if(receipt?.kind!=='UE-SERVED-PHASE-EXECUTION-V1'||receipt.phaseId!==phaseId||receipt.sourceSha!==sourceSha)problems.push('execution receipt candidate or phase mismatch')
 if(receipt?.manifestSha256!==manifestSha256||receipt.resultsSha256!==resultsSha256)problems.push('execution artifact digest mismatch')
 if(!same(receipt?.selection,servedPhaseSelection(phase))||!same(receipt?.environment,phase.env??{}))problems.push('source-owned invocation selection mismatch')
 const configFile=String(report?.config?.configFile??'').replaceAll('\\','/')
 if(!configFile.endsWith('/'+phase.config))problems.push('reported configuration differs')
 if(receipt?.exitCode!==0||receipt?.servedBuild?.app!=='union-eyes'||receipt?.servedBuild?.gitSha!==sourceSha||typeof receipt?.databaseFingerprint!=='string'||!receipt.databaseFingerprint)problems.push('actual candidate runtime admission missing')
 if(receipt?.execution!=='EXECUTED'||receipt?.qualification!=='SERVED_SOURCE_COHORT_ONLY')problems.push('not an executed served source cohort')
 if(!['default-off','proof-recovery-enabled'].includes(phase.runtimeProfile)||receipt?.runtimeBinding?.runtimeProfile!==phase.runtimeProfile||receipt?.runtimeBindingRevalidated!==true)problems.push('measured server profile differs or was not revalidated')
 if(receipt?.runtimeBinding?.databaseFingerprint!==receipt?.databaseFingerprint)problems.push('phase authentication fixture differs from measured runtime database')
 if(phaseRequiresDemoEvidence(phaseId)){
  const custody=receipt?.demoEvidenceCustody,context=custody?.context
  if(custody?.schema!=='UE_UX05_ENCRYPTED_PHASE/1'||custody.status!=='CAPTURED_EXECUTED_SOURCE_RECEIPTS'||context?.candidateSha!==sourceSha||context?.phaseId!==phaseId||context?.phaseExecutionRunId!==report?.runId||context?.databaseFingerprint!==receipt.databaseFingerprint||context?.runtimeBindingSha256!==receipt.runtimeBindingFile?.sha256||context?.artifactIdentitySha256!==digest(JSON.stringify(receipt.servedBuild?.artifactId))||! /^[a-f0-9]{64}$/.test(custody.privateJoinSha256??'')||custody.failureCodes?.length||!Array.isArray(custody.files)||custody.files.length===0)problems.push('lossless encrypted demo evidence custody required')
 }
 if(typeof receipt?.servedBuild?.artifactId!=='string'||!receipt.servedBuild.artifactId||receipt.servedBuild.artifactId!==receipt?.runtimeBinding?.servedBuild?.artifactId)problems.push('phase served identity differs from measured build artifact')
 if(phase.requiresRestart){
  const restart=receipt?.restartProof
  if(restart?.schema!=='UE_OWNED_SERVED_RESTART/1'||restart?.sourceSha!==sourceSha||receipt?.restartProofRevalidated!==true||!same(restart?.runtimeArtifact,receipt?.runtimeArtifact)||restart?.afterRuntimeBindingFile?.sha256!==receipt?.runtimeBindingFile?.sha256||restart?.afterProcess?.pid!==receipt?.runtimeBinding?.process?.pid||restart?.beforeProcess?.pid===restart?.afterProcess?.pid||restart?.oldProcessExit?.pid!==restart?.beforeProcess?.pid||restart?.oldProcessExit?.observation!=='PROCESS_KILL_ZERO_ESRCH'||! /^[0-9a-f]{64}$/.test(receipt?.restartProofFile?.sha256??''))problems.push('measured restart lineage required; ordinary reread is insufficient')
 }
 if(report?.schema!=='UE_QUALIFIED_PRIVATE_PLAYWRIGHT/1'||report.mode!=='EXECUTE'||report.rawDiagnosticsPrivate!==true||report.status!=='passed'||report.candidate!==sourceSha||report.phaseId!==phaseId||receipt?.diagnosticCustody?.schema!=='UE_QUALIFIED_PRIVATE_EXECUTION/1'||receipt.diagnosticCustody.rawDiagnosticsPrivate!==true||receipt.diagnosticCustody.reaped!==true||receipt.diagnosticCustody.runId!==report.runId||receipt.diagnosticCustody.reportSha256!==resultsSha256)problems.push('closed private diagnostic custody required')
 const tests=[]
 function visit(suites,parents=[]){for(const suite of suites??[]){const titles=[...parents,suite.title];for(const spec of suite.specs??[])for(const test of spec.tests??[])tests.push({spec,test,titlePath:[...titles.slice(1),spec.title]});visit(suite.suites,titles)}}
 visit(report?.suites)
 if(tests.length!==phase.expectedInstances)problems.push('mandatory instance count mismatch')
 const actualProjects=[...new Set(tests.map(x=>x.test.projectName))].sort()
 if(!same(actualProjects,[...phase.projects].sort()))problems.push('mandatory project matrix mismatch')
 const keys=new Set(),actualAssertions=[]
 for(const{spec,test,titlePath}of tests){
  const file=String(spec.file??'').replaceAll('\\','/'),declared=phase.files.filter(f=>file===f||file.endsWith('/'+f)||file===f.replace(/^e2e\/[^/]+\//,'')||file===f.replace(/^e2e\//,'')||file.endsWith('/'+f.replace(/^e2e\//,'')))
  if(declared.length!==1)problems.push('unexpected test source file')
  const assertion={project:test.projectName,file:declared[0],titlePath},key=JSON.stringify(assertion)
  actualAssertions.push(key)
  if(keys.has(key))problems.push('duplicate reported instance');keys.add(key)
  if((test.repeatEachIndex??0)!==0||test.expectedStatus!=='passed'||test.status!=='expected'||test.results?.length!==1||test.results[0]?.status!=='passed'||(test.results[0]?.retry??0)!==0)problems.push('mandatory instance skipped, retried, failed or unexecuted')
 }
 if(!Array.isArray(phase.assertions)||phase.assertions.length!==phase.expectedInstances||!same(actualAssertions.sort(),phase.assertions.map(assertion=>JSON.stringify(assertion)).sort()))problems.push('mandatory named assertion matrix mismatch')
 if(report?.stats?.expected!==phase.expectedInstances||report.stats.unexpected!==0||report.stats.skipped!==0||report.stats.flaky!==0||report.errors?.length)problems.push('report does not satisfy exact zero-skip execution')
 if(report?.config?.retries!==undefined&&report.config.retries!==0)problems.push('report retry policy differs')
 return{problems:[...new Set(problems)],phase}
}
