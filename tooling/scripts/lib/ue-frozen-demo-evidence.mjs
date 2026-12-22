/** Lossless private UX05 evidence, using the already reviewed Entra envelope.
 * This is custody and an exact executed-source join, never founder acceptance,
 * external attestation, independent decrypt readback or a substitute for native proof. */
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'
import {closeSync,constants,fstatSync,fsyncSync,lstatSync,mkdirSync,openSync,readFileSync,readdirSync,realpathSync,writeFileSync} from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import envelope from './ue-private-evidence-envelope.cjs'
import privatePolicy from './ue-private-qualification-environment.cjs'
import contract from './ue-frozen-demo-contract.cjs'

export const {SUPPLEMENT_PHASE,SUPPLEMENT_MANIFEST,MATRIX_PHASES,VIEWPORTS}=contract
export const FROZEN_SCRIPT_SHA256='f8eca8dfb6f79143b3367ac194facaab02ab80bfcddef97f5fdf6ced26c9cb5e'
export const MATRIX_FIELDS=Object.freeze(['candidateSha','buildEnvironment','actorCapacity','expected','actual','httpOrDbReceipt'])
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
const object=value=>!!value&&typeof value==='object'&&!Array.isArray(value)
const sha=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value)
const nonempty=value=>object(value)&&Object.keys(value).length>0
const requireTrue=(value,code)=>assert.ok(value,code)
const SOURCE_ROWS=Object.freeze({
 'Demo-01':['member','bilingual mobile login, request assistance, receive safe acknowledgment; deny another member case.'],
 'Demo-02':['steward','triage, valid mandate assignment, group consent, attach classified synthetic evidence; deny unrelated case.'],
 'Demo-03':['branch executive','approve authorized transmittal, local aggregate, member transfer; deny other branch.'],
 'Demo-04':['national labour-relations officer','accept scoped referral, complete timeline, exact policy/calendar trace and approved evidence export; deny unrelated privileged material.'],
 'Demo-05':['national executive','22-branch aggregate, workload and policy oversight without bulk case access.'],
 'Demo-06':['membership administrator','import and reconcile synthetic external identities, ambiguous match quarantined, transfer/eligibility history.'],
 'Demo-07':['implementation administrator','upload approved synthetic batch, preview mapping, reject invalid row, commit through authorized writer, reconcile counts/digests, replay without duplicate; show only qualified persistence.'],
 'Demo-08':['governance officer','committee appointment, result certification and succession; demonstrate draft or external result workflow only as qualified.'],
 'Demo-09':['negative live gates','revoked authority, tenant swap, absent finance mandate, restricted voting and counsel activation fail closed.'],
 'Demo-10':['operations','service status, auditable evidence receipts, restore/rollback evidence and support handoff; no claim based on mock.'],
})
const CONTRACTS=Object.freeze([
 ['e2e/runtime/24-frozen-group-evidence-demo.spec.ts','Demo02-actual-triage-consent-classified-evidence.json','Demo-02'],
 ['e2e/runtime/17-packet-lifecycle-accessibility.spec.ts','exact-packet-http-readback.json','Demo-03'],
 ['e2e/runtime/20-frozen-referral-demo.spec.ts','Demo04-supported-referral-http-receipts.json','Demo-04'],
 ['e2e/runtime/23-frozen-national-reporting-demo.spec.ts','Demo05-actual-critical-two-22-branch-publication-readback.json','Demo-05'],
 ['e2e/runtime/19-frozen-import-demos.spec.ts','Demo06-actual-identity-and-history-receipts.json','Demo-06'],
 ['e2e/runtime/19-frozen-import-demos.spec.ts','Demo07-actual-http-postgresql-receipts.json','Demo-07'],
 ['e2e/runtime/21-frozen-governance-demo.spec.ts','Demo08-draft-and-committee-http-postgresql-receipts.json','Demo-08'],
 ['e2e/runtime/18-frozen-negative-demo.spec.ts','Demo09-http-refusal-receipts.json','Demo-09'],
 ['e2e/runtime/22-frozen-operations-demo.spec.ts','Demo10-actual-operations-and-recovery.json','Demo-10'],
])
function sourceLocale(identity){
 const title=identity.titlePath?.at(-1)
 return identity.file==='e2e/runtime/22-frozen-operations-demo.spec.ts'?title?.match(/^Demo10 actual operations, audited support consent and executed restore evidence \((en-CA|fr-CA)\)$/)?.[1]:title?.match(/ · (en-CA|fr-CA)$/)?.[1]
}
export function frozenDemoAttachmentContract(identity,name){
 const matched=CONTRACTS.find(([file,attachment,demo])=>identity?.file===file&&name===attachment&&identity.titlePath?.at(-1)?.startsWith(demo.replace('-','')+' '))
 if(matched)return{demoId:matched[2],kind:matched[2]==='Demo-08'?'DRAFT_SUPPORT':matched[2]==='Demo-09'?'LEGACY_NEGATIVE_SUPPORT':'MATRIX',name:matched[1]}
 if(identity?.file==='e2e/frozen-demo-rehearsal/qualified-joins.spec.ts'&&name==='ux05-rehearsal-cell.json'){
  const demo=identity.titlePath?.at(-1)?.match(/^Demo(01|08|09) qualified /)
  if(demo)return{demoId:'Demo-'+demo[1],kind:'MATRIX',name}
 }
 return null
}
export function frozenDemoBrowserObservationContract(identity,name){
 return name==='ux05-browser-observation.json'&&CONTRACTS.some(([file])=>file===identity?.file)&&identity.file!=='e2e/runtime/18-frozen-negative-demo.spec.ts'
}
export const phaseRequiresDemoEvidence=contract.phaseRequiresDemoEvidence

export function validateSupplementManifest(manifest){
 return contract.validateSupplementManifest(manifest)
}
export function validateEvidenceContext(context){
 requireTrue(context?.schema==='UE_UX05_TRUSTED_RUNTIME/1'&&/^[a-f0-9]{40}$/.test(context.candidateSha??'')&&sha(context.databaseFingerprint)&&sha(context.runtimeBindingSha256)&&sha(context.artifactIdentitySha256)&&uuid(context.phaseExecutionRunId)&&typeof context.phaseId==='string'&&phaseRequiresDemoEvidence(context.phaseId),'UX05_TRUSTED_RUNTIME_REQUIRED')
 return context
}
export function validateBrowserObservation(body,{locale,project}){
 const expected=VIEWPORTS[project]??(project==='tablet'?{width:768,height:1024}:null)
 requireTrue(expected&&body?.schema==='UE_UX05_BROWSER_OBSERVATION/1'&&body.project===project&&body.locale===locale&&same(body.viewport,expected)&&uuid(body.pageObservationId)&&Number.isSafeInteger(body.sequence)&&body.sequence>=0&&body.observedAfterAssertions===true&&body.source==='attachFrozenDemoBrowserObservation','UX05_ACTUAL_BROWSER_OBSERVATION_REQUIRED')
 const measured=body.measured,checks=body.checks
 requireTrue(measured?.language?.slice(0,2)===locale.slice(0,2)&&measured.innerWidth===expected.width&&measured.innerHeight===expected.height&&Number.isSafeInteger(measured.clientWidth)&&measured.clientWidth>0&&Number.isSafeInteger(measured.clientHeight)&&measured.clientHeight>0&&Number.isSafeInteger(measured.scrollWidth)&&measured.scrollWidth<=measured.clientWidth+1&&checks?.axeBlockingViolations===0&&Number.isSafeInteger(checks.keyboardStops)&&checks.keyboardStops>0&&checks.keyboardTrap===false&&checks.missingVisibleFocus===0&&checks.overflow===false,'UX05_MEASURED_BROWSER_CONTROL_REFUSED')
 return body
}
function assertCounterparts(body,context){
 for(const [key,expected]of [['candidateSha',context.candidateSha],['sourceFingerprint',context.databaseFingerprint],['fingerprint',context.databaseFingerprint],['databaseFingerprint',context.databaseFingerprint],['phaseExecutionRunId',context.phaseExecutionRunId],['buildEnvironment','owned_local_canonical']])
  if(Object.hasOwn(body,key))requireTrue(body[key]===expected,'UX05_PRODUCER_CONTEXT_MISMATCH')
 if(body.servedBuild){requireTrue(body.servedBuild.app==='union-eyes'&&body.servedBuild.gitSha===context.candidateSha&&hash(JSON.stringify(body.servedBuild.artifactId))===context.artifactIdentitySha256,'UX05_PRODUCER_BUILD_MISMATCH')}
}
/** Return raw semantics inside the private/encrypted payload only. All labels
 * come from the frozen source, not caller-supplied expected/actor strings. */
export function validateFrozenDemoProof(proof,context){
 validateEvidenceContext(context)
 const contract=frozenDemoAttachmentContract(proof?.identity,proof?.name)
 requireTrue(contract&&Buffer.isBuffer(proof.bytes)&&proof.bytes.length>0&&proof.bytes.length<=1024*1024,'UX05_SOURCE_ATTACHMENT_REQUIRED')
 let body;try{body=JSON.parse(proof.bytes)}catch{throw Error('UX05_RECEIPT_JSON_INVALID')}
 requireTrue(nonempty(body),'UX05_ACTUAL_RECEIPT_REQUIRED');assertCounterparts(body,context)
 const locale=sourceLocale(proof.identity)
 for(const provided of [body.locale,body.actual?.locale])if(provided!==undefined)requireTrue(provided===locale,'UX05_PRODUCER_LOCALE_MISMATCH')
 const project=proof.identity.project
 requireTrue(['desktop','tablet','mobile'].includes(project),'UX05_SOURCE_PROJECT_REQUIRED')
 if(body.project!==undefined)requireTrue(body.project===project,'UX05_PRODUCER_PROJECT_MISMATCH')
 const scenarioRunId=body.scenarioRunId??body.runId??body.actual?.runId??null
 // The existing04 producer retains exact packet/case identities, but does not
 // serialize its helper's separate UUID. Never invent that missing run ID.
 requireTrue(uuid(scenarioRunId)||contract.demoId==='Demo-04'&&scenarioRunId===null,'UX05_ACTUAL_SCENARIO_RUN_REQUIRED')
 const actual=body.actual??body
 if(contract.kind!=='LEGACY_NEGATIVE_SUPPORT')requireTrue(['en-CA','fr-CA'].includes(locale),'UX05_SOURCE_LOCALE_REQUIRED')
 if(body.viewport&&VIEWPORTS[project])requireTrue(same(body.viewport,VIEWPORTS[project]),'UX05_ACTUAL_VIEWPORT_MISMATCH')
 requireTrue(nonempty(actual),'UX05_ACTUAL_SEMANTICS_REQUIRED')
 const has=(...keys)=>keys.every(key=>actual[key]!==undefined&&actual[key]!==null)
 if(proof.name==='ux05-rehearsal-cell.json'){
  requireTrue(body.schema==='UE_UX05_REHEARSAL_CELL/1'&&body.disposition==='EXECUTED'&&body.demoId===contract.demoId&&body.cellId===`${contract.demoId}/${locale}/${project}`&&same(body.viewport,VIEWPORTS[project])&&body.httpOrDbReceipt===true,'UX05_SUPPLEMENT_SEMANTIC_RECEIPT_REQUIRED')
  for(const field of MATRIX_FIELDS)requireTrue(Object.hasOwn(body,field),'UX05_SIX_MATRIX_FIELDS_REQUIRED')
  // Exact semantic validators are produced beside the supplemental source;
  // no steps/status/count/hash-only attachment can satisfy the contract.
  requireTrue(nonempty(body.actual)&&Object.keys(body.actual).some(key=>!['steps','status','counts','proofRef','sha256'].includes(key)),'UX05_ACTUAL_SEMANTICS_REQUIRED')
  const observation=body.browserObservation
  requireTrue(nonempty(observation)&&same(observation.viewport,VIEWPORTS[project])&&observation.domLanguage?.slice(0,2)===locale.slice(0,2)&&observation.measuredViewport?.width===VIEWPORTS[project].width&&observation.measuredViewport?.height===VIEWPORTS[project].height&&Array.isArray(observation.accessibility?.axe?.blockingViolations)&&observation.accessibility.axe.blockingViolations.length===0&&observation.accessibility?.keyboard?.trap===null&&Array.isArray(observation.accessibility?.keyboard?.missingVisibleFocus)&&observation.accessibility.keyboard.missingVisibleFocus.length===0&&Number.isSafeInteger(observation.accessibility?.keyboard?.tabStopCount)&&observation.accessibility.keyboard.tabStopCount>0,'UX05_SUPPLEMENT_BROWSER_OBSERVATION_REQUIRED')
  if(contract.demoId==='Demo-01')requireTrue(actual.actorUserId===`ue-qa-frozen01-${locale==='en-CA'?'en':'fr'}-${project}`&&actual.initialOwnOpenCaseCount===0&&Array.isArray(actual.initialState?.openClaims)&&actual.initialState.openClaims.length===0&&actual.authentication?.loginStatus===200&&actual.authentication?.mfaStatus===200&&actual.authentication?.confirmedUserId===actual.actorUserId&&uuid(actual.caseId)&&nonempty(actual.filing)&&nonempty(actual.proof)&&nonempty(actual.persisted)&&nonempty(actual.safeAcknowledgement)&&actual.boundary?.actorUserId===actual.actorUserId&&actual.boundary?.targetOwnerUserId!==actual.actorUserId&&actual.boundary?.targetCaseId!==actual.caseId&&actual.boundary?.read?.status===404&&actual.boundary?.list?.status===200&&actual.boundary?.attach?.status===404&&nonempty(actual.boundary.before)&&same(actual.boundary.before,actual.boundary.after),'UX05_DEMO01_SEMANTICS_REQUIRED')
  if(contract.demoId==='Demo-08')requireTrue(nonempty(actual.appointment)&&nonempty(actual.incoming)&&nonempty(actual.outgoing)&&nonempty(actual.succession)&&Array.isArray(actual.observed)&&actual.observed.length===2&&Array.isArray(actual.successionAudits)&&actual.successionAudits.length===3&&nonempty(actual.revokedDelegation)&&actual.result?.resultsWithheld===true&&actual.result?.certification==='NOT_CERTIFIED'&&actual.externalCertification==='NOT_CREATED','UX05_DEMO08_SUCCESSION_SEMANTICS_REQUIRED')
  if(contract.demoId==='Demo-09')requireTrue(nonempty(body.prerequisites?.packet17)&&nonempty(actual.packetRow)&&actual.grant?.status==='revoked'&&same(actual.before,actual.after)&&nonempty(actual.before)&&actual.gates?.revokedRouting?.status===403&&actual.gates?.tenantSubstitution?.status===404&&actual.gates?.absentFinance?.status===501&&actual.gates?.restrictedVoting?.status===403&&actual.gates?.unqualifiedVotingEngine?.status===501&&actual.gates?.unactivatedCounsel?.status===403,'UX05_DEMO09_FIVE_GATES_REQUIRED')
 }else if(contract.demoId==='Demo-02')requireTrue(has('caseId','triage','mandateId','assignment','document','ocr','consentReceipts','participants','audits','negativeStatus')&&actual.ocr.realRasterRecognition===true&&actual.ocr.authoritative===false&&actual.ocr.reviewRequired===true&&Array.isArray(actual.consentReceipts)&&actual.consentReceipts.length===2&&Array.isArray(actual.audits)&&actual.audits.length>0,'UX05_DEMO02_SEMANTICS_REQUIRED')
 else if(contract.demoId==='Demo-03')requireTrue(has('packet','signedView','readback','transfer','archiveSha256')&&sha(actual.archiveSha256)&&uuid(actual.packet.packetId)&&uuid(actual.packet.caseId),'UX05_DEMO03_SEMANTICS_REQUIRED')
 else if(contract.demoId==='Demo-04')requireTrue(has('packet','timeline','calculation','policyReadback','archiveSha256','readback','foreignRead','foreignExport')&&sha(actual.archiveSha256)&&[403,404].includes(actual.foreignRead)&&[403,404].includes(actual.foreignExport),'UX05_DEMO04_SEMANTICS_REQUIRED')
 else if(contract.demoId==='Demo-05')requireTrue(has('ceremony','persisted','independentReadback','nationalReport','browserReport','negativeStatus','bulkCaseCount','caseReadStatus')&&Array.isArray(actual.ceremony)&&actual.ceremony.length===22&&actual.bulkCaseCount===0&&[403,404].includes(actual.caseReadStatus),'UX05_DEMO05_SEMANTICS_REQUIRED')
 else if(contract.demoId==='Demo-06')requireTrue(has('manifest','imported','linked','items','selfReviewStatus','eligibility','request','cancelled','history','eligibilityHistory')&&actual.selfReviewStatus===403,'UX05_DEMO06_SEMANTICS_REQUIRED')
 else if(contract.demoId==='Demo-07')requireTrue(has('manifest','preview','invalid','foreignStatus','committed','detail','seals','replay','stored')&&actual.foreignStatus===403&&actual.preview.dryRun===true&&actual.preview.succeeded===0&&actual.invalid.succeeded===0&&actual.committed.succeeded===1&&Array.isArray(actual.stored)&&actual.stored.length===1&&Array.isArray(actual.seals)&&actual.seals.length===1,'UX05_DEMO07_SEMANTICS_REQUIRED')
 else if(contract.demoId==='Demo-08')requireTrue(has('committee','appointment','session','results','titleOnlyStatus','forgedSuccessionStatus','persisted')&&actual.externalCertification==='NOT_CREATED','UX05_DEMO08_DRAFT_SEMANTICS_REQUIRED')
 else if(contract.demoId==='Demo-09')requireTrue(nonempty(actual.statuses)&&actual.storedStatePreserved===true&&['revoked','tenantSwap','absentFinance','restrictedVoting','counselGateway'].every(key=>[401,403,404,501].includes(actual.statuses[key])),'UX05_DEMO09_SEMANTICS_REQUIRED')
 else if(contract.demoId==='Demo-10')requireTrue(has('restore','alert','execution','incident','support','audit')&&nonempty(actual.restore)&&actual.externalDelivery==='NOT_TESTED','UX05_DEMO10_SEMANTICS_REQUIRED')
 return{contract,body,row:{cellId:VIEWPORTS[project]&&locale?`${contract.demoId}/${locale}/${project}`:null,demoId:contract.demoId,locale:locale??null,project,viewport:VIEWPORTS[project]??null,scenarioRunId,
  candidateSha:context.candidateSha,buildEnvironment:'owned_local_canonical',actorCapacity:SOURCE_ROWS[contract.demoId][0],expected:SOURCE_ROWS[contract.demoId][1],actual,httpOrDbReceipt:body,phaseExecutionRunId:context.phaseExecutionRunId,databaseFingerprint:context.databaseFingerprint,sourceIdentity:proof.identity,kind:contract.kind}}
}
function ownedDirectory(directory){
 requireTrue(process.platform==='linux'&&path.isAbsolute(directory)&&realpathSync(directory)===directory,'UX05_OWNED_LINUX_DIRECTORY_REQUIRED')
 const stat=lstatSync(directory)
 requireTrue(stat.isDirectory()&&!stat.isSymbolicLink()&&!(stat.mode&0o077)&&stat.uid===process.getuid?.(),'UX05_PRIVATE_DIRECTORY_REQUIRED')
 return stat
}
/** Anchor writes to the opened directory, then refuse any renamed/replaced
 * namespace. Unknown paths and originals are preserved; never clean them up. */
export function openEvidencePublisher(directory){
 const initial=ownedDirectory(directory),fd=openSync(directory,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW)
 const check=()=>{const live=ownedDirectory(directory),opened=fstatSync(fd);requireTrue(live.dev===initial.dev&&live.ino===initial.ino&&opened.dev===initial.dev&&opened.ino===initial.ino,'UX05_EVIDENCE_DIRECTORY_CHANGED')}
 let closed=false
 return{write(name,bytes){requireTrue(!closed&&/^[a-z0-9][a-z0-9.-]{0,127}$/.test(name)&&Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=24*1024*1024,'UX05_CIPHERTEXT_BOUND_REQUIRED');check()
   let used=0
   for(const entry of readdirSync(`/proc/self/fd/${fd}`,{withFileTypes:true})){
    requireTrue(entry.isFile()&&/^[a-z0-9][a-z0-9.-]{0,127}$/.test(entry.name),'UX05_UNKNOWN_EVIDENCE_NAMESPACE_PRESERVED')
    const existing=openSync(`/proc/self/fd/${fd}/${entry.name}`,constants.O_RDONLY|constants.O_NOFOLLOW)
    try{const stat=fstatSync(existing);requireTrue(stat.isFile()&&stat.nlink===1&&!(stat.mode&0o077)&&stat.uid===process.getuid?.(),'UX05_UNKNOWN_EVIDENCE_NAMESPACE_PRESERVED');used+=stat.size}finally{closeSync(existing)}
   }
   requireTrue(used+bytes.length<=128*1024*1024,'UX05_ENCRYPTED_PROGRAMME_BOUND_EXCEEDED')
   const target=openSync(`/proc/self/fd/${fd}/${name}`,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600)
   try{writeFileSync(target,bytes);fsyncSync(target);const stat=fstatSync(target);requireTrue(stat.isFile()&&stat.nlink===1&&!(stat.mode&0o077)&&stat.uid===process.getuid?.(),'UX05_EXCLUSIVE_CIPHERTEXT_REQUIRED')}finally{closeSync(target)}check();return{file:name,sha256:hash(bytes),bytes:bytes.length}},
  close(){if(!closed){closed=true;closeSync(fd)}}}
}
function privateBytes(file,maximum,allowEmpty=false){
 requireTrue(path.isAbsolute(file)&&realpathSync(file)===file,'UX05_PRIVATE_FILE_CANONICAL_REQUIRED')
 const fd=openSync(file,constants.O_RDONLY|constants.O_NOFOLLOW)
 try{const stat=fstatSync(fd);requireTrue(stat.isFile()&&stat.nlink===1&&(allowEmpty||stat.size>0)&&stat.size<=maximum&&!(stat.mode&0o077)&&stat.uid===process.getuid?.(),'UX05_PRIVATE_FILE_BOUND_REQUIRED');return readFileSync(fd)}finally{closeSync(fd)}
}
function childSucceeded(result){return result?.code===0&&!result.signal&&result.reaped===true&&result.cleanupUnverified!==true&&!result.bounded&&!result.timedOut&&!result.ioFailed&&!result.spawnFailed}
function safeContext(context){return{schema:context.schema,candidateSha:context.candidateSha,databaseFingerprint:context.databaseFingerprint,runtimeBindingSha256:context.runtimeBindingSha256,artifactIdentitySha256:context.artifactIdentitySha256,phaseExecutionRunId:context.phaseExecutionRunId,phaseId:context.phaseId}}
export function sealFrozenDemoPhase({state,recipient,context,privateRun,phase,report,driver,runtimeRevalidated,sourceStable}){
 validateEvidenceContext(context);ownedDirectory(state);ownedDirectory(privateRun)
 requireTrue(path.dirname(privateRun)===path.join(state,'evidence'),'UX05_PRIVATE_RUN_PARENT_REQUIRED')
 const directory=path.join(state,'ux05-encrypted');try{mkdirSync(directory,{mode:0o700})}catch(error){if(error.code!=='EEXIST')throw error}ownedDirectory(directory)
 const publisher=openEvidencePublisher(directory),rawAttachments=[],proofs=[],observations=[],failures=[],rows=[];let matrixBytes=0
 try{
  for(const proof of report?.proofAttachments??[]){
   if(!['UX05_PRIVATE_MATRIX','UX05_PRIVATE_BROWSER_OBSERVATION'].includes(proof.category))continue
   try{requireTrue(/^proof-[0-9]+\.json$/.test(proof.privateReference),'UX05_PRIVATE_PROOF_REFERENCE_REQUIRED')
    const bytes=privateBytes(path.join(privateRun,proof.privateReference),1024*1024);matrixBytes+=bytes.length
    rawAttachments.push({descriptor:proof,bytes:bytes.toString('base64')})
    requireTrue(matrixBytes<=16*1024*1024&&hash(bytes)===proof.sha256&&bytes.length===proof.bytes,'UX05_PRIVATE_PROOF_BYTES_CHANGED')
    const observed={name:proof.name,identity:proof.identity,bytes}
    if(proof.category==='UX05_PRIVATE_BROWSER_OBSERVATION'){
     requireTrue(frozenDemoBrowserObservationContract(proof.identity,proof.name),'UX05_SOURCE_BROWSER_ATTACHMENT_REQUIRED')
     const body=JSON.parse(bytes);validateBrowserObservation(body,{locale:sourceLocale(proof.identity),project:proof.identity.project})
     observations.push({...observed,bytes:bytes.toString('base64'),body})
    }else{proofs.push({...observed,bytes:bytes.toString('base64')})
     try{rows.push(validateFrozenDemoProof(observed,context).row)}catch{failures.push('SEMANTIC_RECEIPT_REFUSED')}
    }
   }catch{failures.push('PRIVATE_ATTACHMENT_CUSTODY_FAILED')}
  }
  const expected=phase.assertions.filter(identity=>CONTRACTS.some(([file])=>identity.file===file)||identity.file==='e2e/frozen-demo-rehearsal/qualified-joins.spec.ts')
  for(const identity of expected)if(proofs.filter(proof=>same(proof.identity,identity)).length!==1)failures.push('EXACT_SOURCE_ATTACHMENT_POPULATION_REQUIRED')
  for(const row of rows){
   if(row.sourceIdentity.file==='e2e/frozen-demo-rehearsal/qualified-joins.spec.ts'||row.kind==='LEGACY_NEGATIVE_SUPPORT')continue
   const actual=observations.filter(observation=>same(observation.identity,row.sourceIdentity)),required=row.demoId==='Demo-03'?4:row.demoId==='Demo-04'?2:1
   const seen=new Set(actual.map(observation=>observation.body.pageObservationId+':'+observation.body.sequence))
   if(actual.length!==required||seen.size!==required)failures.push('EXACT_MEASURED_BROWSER_POPULATION_REQUIRED')
   row.browserObservations=actual.map(observation=>observation.body)
  }
  const auxiliary=[]
  // Preserve complete producer state needed for the exact03->09 handoff.
  if(context.phaseId==='packet')for(const project of phase.projects){
   try{const bytes=privateBytes(path.join(state,`packet-accessibility-${project}.json`),4*1024*1024);const packet=JSON.parse(bytes)
    requireTrue(packet.schema==='ue.runtime-packet-accessibility.v1'&&packet.candidateSha===context.candidateSha&&packet.fingerprint===context.databaseFingerprint&&packet.complete===true&&packet.authorityClosed===true,'UX05_PACKET_FINAL_STATE_REQUIRED')
    auxiliary.push({kind:'COMPLETED_PACKET_PRODUCER',project,sha256:hash(bytes),bytes:bytes.toString('base64')})
   }catch{failures.push('COMPLETED_PACKET_PRODUCER_MISSING')}
  }
  const diagnosticSources=[]
  for(const name of ['runner-events.jsonl','diagnostics.log']){
   try{
    const bytes=privateBytes(path.join(privateRun,name),name==='runner-events.jsonl'?16*1024*1024:32*1024*1024,true)
    diagnosticSources.push({name,bytes})
    if(name==='diagnostics.log')requireTrue(Number.isSafeInteger(driver?.bytes)&&driver.bytes===bytes.length&&driver.logSha256===(bytes.length?hash(bytes):null),'UX05_ACTUAL_CHILD_DIAGNOSTICS_CHANGED')
    else requireTrue(report?.privateEvents?.schema==='UE_QUALIFIED_PRIVATE_EVENTS/1'&&Number.isSafeInteger(report.privateEvents.bytes)&&report.privateEvents.bytes===bytes.length&&bytes.length>0&&report.privateEvents.sha256===hash(bytes),'UX05_ACTUAL_REPORTER_EVENTS_CHANGED')
   }catch{failures.push('PRIVATE_DIAGNOSTIC_CUSTODY_FAILED')}
  }
  const successful=childSucceeded(driver)&&runtimeRevalidated===true&&sourceStable===true&&report?.status==='passed'&&report?.runId===context.phaseExecutionRunId&&failures.length===0
  const payload=Buffer.from(JSON.stringify({schema:'UE_UX05_PRIVATE_PHASE/1',context:safeContext(context),report,driver,sourceStable,runtimeRevalidated,rows,rawAttachments,proofs,observations,auxiliary,failures:[...new Set(failures)],successful,acceptance:'NOT_ASSERTED',independentDecryptReadback:'UNVERIFIED'}))
  const files=[],seal=(kind,bytes,part=0,parts=1,contentSha256=hash(bytes))=>{
   const aad=Buffer.from(JSON.stringify({...safeContext(context),schema:'UE_UX05_ENVELOPE_CONTEXT/1',kind,part,parts,contentSha256,recipientSpkiSha256:recipient.spkiSha256}))
   const sealed=Buffer.from(JSON.stringify(envelope.sealPrivateEvidenceBytes(bytes,recipient,aad))+'\n')
   const name=`${context.phaseId}-${context.phaseExecutionRunId}-${kind.toLowerCase()}-${part}.json`
   files.push({...publisher.write(name,sealed),kind,part,parts,contentSha256,plaintextSha256:hash(bytes),plaintextBytes:bytes.length})
  }
  requireTrue(payload.length<=96*1024*1024,'UX05_PHASE_MATRIX_PAYLOAD_BOUND_REQUIRED')
  const matrixParts=Math.ceil(payload.length/(8*1024*1024)),matrixDigest=hash(payload)
  for(let part=0;part<matrixParts;part++)seal('MATRIX',payload.subarray(part*8*1024*1024,(part+1)*8*1024*1024),part,matrixParts,matrixDigest)
  for(const {name,bytes}of diagnosticSources){
   const parts=Math.ceil(bytes.length/(8*1024*1024))
    for(let index=0;index<parts;index++)seal(name==='runner-events.jsonl'?'EVENTS':'DIAGNOSTICS',bytes.subarray(index*8*1024*1024,(index+1)*8*1024*1024),index,parts,hash(bytes))
  }
  const used=readdirSync(directory).filter(name=>name.endsWith('.json')).reduce((total,name)=>total+lstatSync(path.join(directory,name)).size,0)
  requireTrue(used<=128*1024*1024,'UX05_ENCRYPTED_PROGRAMME_BOUND_EXCEEDED')
  // This lossless private join state is never in an upload glob. The later
  // same-runtime join binds its hash and reseals actual semantics for review.
  const joinBytes=Buffer.from(JSON.stringify({schema:'UE_UX05_PRIVATE_JOIN_STATE/1',context:safeContext(context),rows,auxiliary,successful,reportSha256:hash(JSON.stringify(report)),files})+'\n')
  requireTrue(joinBytes.length<=96*1024*1024,'UX05_PRIVATE_JOIN_BOUND_REQUIRED')
  const joinFd=openSync(path.join(privateRun,'ux05-join.json'),constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600)
  try{writeFileSync(joinFd,joinBytes);fsyncSync(joinFd)}finally{closeSync(joinFd)}
  const summary={schema:'UE_UX05_ENCRYPTED_PHASE/1',context:safeContext(context),recipient:{spkiSha256:recipient.spkiSha256,keyId:recipient.keyId,recordSha256:recipient.recordSha256,provenanceSha256:recipient.provenanceSha256},files,privateJoinSha256:hash(joinBytes),
   status:successful&&failures.length===0?'CAPTURED_EXECUTED_SOURCE_RECEIPTS':'CAPTURED_FAILED_OR_PARTIAL',failureCodes:[...new Set(failures)],cells:rows.filter(row=>row.kind==='MATRIX'&&row.cellId).map(row=>({cellId:row.cellId,kind:row.kind,proofSha256:hash(JSON.stringify(row.httpOrDbReceipt))})),
   sourceAssertionCount:expected.length,capturedAttachmentCount:proofs.length,rawPublished:false,acceptance:'NOT_ASSERTED',independentDecryptReadback:'UNVERIFIED',managedForwardRollback:'SEPARATE_CURRENT_RECEIPT_REQUIRED'}
  publisher.write(`${context.phaseId}-${context.phaseExecutionRunId}-index.json`,Buffer.from(JSON.stringify(summary)+'\n'))
  return summary
 }finally{publisher.close()}
}
export function readFrozenDemoJoinState(privateRun,custody,report){
 ownedDirectory(privateRun)
 const bytes=privateBytes(path.join(privateRun,'ux05-join.json'),96*1024*1024),join=JSON.parse(bytes)
 requireTrue(hash(bytes)===custody.privateJoinSha256&&join.successful===true&&same(join.context,custody.context)&&join.context.phaseExecutionRunId===report.runId&&join.reportSha256===hash(JSON.stringify(report)),'UX05_PRIVATE_JOIN_BINDING_REQUIRED')
 return join
}
export function validateCurrentPhaseCustody(custody,current,recipient){
 requireTrue(custody?.status==='CAPTURED_EXECUTED_SOURCE_RECEIPTS'&&custody.context?.candidateSha===current.candidateSha&&custody.context.databaseFingerprint===current.databaseFingerprint&&custody.context.artifactIdentitySha256===current.artifactIdentitySha256&&custody.context.runtimeBindingSha256===current.runtimeBindingSha256&&custody.recipient?.spkiSha256===recipient.spkiSha256&&custody.recipient.recordSha256===recipient.recordSha256,'UX05_SAME_RUNTIME_SOURCE_PHASE_REQUIRED')
 return custody
}
export function joinFrozenDemoMatrixRows(joined,{candidateSha,databaseFingerprint}){
 const cells=[],failures=[]
 for(const demoId of Object.keys(SOURCE_ROWS))for(const locale of ['en-CA','fr-CA'])for(const project of Object.keys(VIEWPORTS)){
  const cellId=`${demoId}/${locale}/${project}`,actual=joined.filter(row=>row.cellId===cellId&&row.kind==='MATRIX')
  if(actual.length!==1||actual[0].candidateSha!==candidateSha||actual[0].databaseFingerprint!==databaseFingerprint){failures.push('EXACT_FORTY_DISTINCT_CELLS_REQUIRED');continue}
  const row=structuredClone(actual[0])
  if(demoId==='Demo-08'){
   const support=joined.filter(item=>item.cellId===cellId&&item.kind==='DRAFT_SUPPORT'&&item.candidateSha===candidateSha&&item.databaseFingerprint===databaseFingerprint)
   if(support.length!==1){failures.push('SAME_CELL_COMMITTEE_AND_DRAFT_SUPPORT_REQUIRED');continue}
   row.committeeAndDraftSupport=support[0]
  }
  if(demoId==='Demo-09'){
   const packet=joined.filter(item=>item.cellId===`Demo-03/${locale}/${project}`&&item.kind==='MATRIX'&&item.candidateSha===candidateSha&&item.databaseFingerprint===databaseFingerprint)
   const prerequisite=row.httpOrDbReceipt.prerequisites?.packet17,observed=packet[0]?.httpOrDbReceipt
   if(packet.length!==1||prerequisite?.candidateSha!==candidateSha||prerequisite?.fingerprint!==databaseFingerprint||prerequisite?.packetScenarioRunId!==packet[0].scenarioRunId||prerequisite?.packetLocale!==locale||prerequisite?.packetProject!==project||prerequisite?.packetId!==observed?.packet?.packetId||prerequisite?.caseId!==observed?.packet?.caseId||prerequisite?.complete!==true||prerequisite?.authorityClosed!==true||row.actual?.packetRow?.packet_sha256!==observed?.packet?.packetSha256){failures.push('EXACT_PACKET17_TO_DEMO09_JOIN_REQUIRED');continue}
   row.packetProducerCellId=packet[0].cellId
  }
  cells.push(row)
 }
 return{cells,failures:[...new Set(failures)]}
}
export async function finalizeFrozenDemoProgramme({root,state,candidateSha,databaseFingerprint,artifactIdentitySha256,runtimeBindingSha256}){
 requireTrue(sha(runtimeBindingSha256),'UX05_CURRENT_RUNTIME_BINDING_REQUIRED')
 const recipient=envelope.readReviewedEvidenceRecipient(root,candidateSha),failures=[],joined=[],phaseReferences=[]
 const {evaluateServedPhaseAdmission}=await import('../../../apps/union-eyes/e2e/helpers/served-phase-admission.mjs')
 const manifestText=readFileSync(path.join(root,'apps/union-eyes/e2e/helpers/served-phase-manifest.json'),'utf8')
 const supplementText=readFileSync(path.join(root,SUPPLEMENT_MANIFEST),'utf8')
 const evidence=path.join(state,'evidence');ownedDirectory(state);ownedDirectory(evidence)
 for(const phaseId of MATRIX_PHASES){
  try{
   const receipt=JSON.parse(privateBytes(path.join(state,`served-phase-${phaseId}.receipt.json`),4*1024*1024)),reportBytes=privateBytes(path.join(state,`served-phase-${phaseId}.json`),8*1024*1024),report=JSON.parse(reportBytes)
   const text=phaseId===SUPPLEMENT_PHASE?supplementText:manifestText
   requireTrue(evaluateServedPhaseAdmission({receipt,sourceSha:candidateSha,manifestText:text,manifestSha256:hash(text),phaseId,resultsSha256:hash(reportBytes),report}).problems.length===0,'UX05_SOURCE_PHASE_NOT_ADMITTED')
   const custody=receipt.demoEvidenceCustody
   validateCurrentPhaseCustody(custody,{candidateSha,databaseFingerprint,artifactIdentitySha256,runtimeBindingSha256},recipient)
   const matches=[]
   for(const entry of readdirSync(evidence,{withFileTypes:true}))if(entry.isDirectory()&&/^qualified-private-[a-f0-9-]{36}$/.test(entry.name)){
    const directory=path.join(evidence,entry.name);ownedDirectory(directory)
    const run=JSON.parse(privateBytes(path.join(directory,'run.json'),65536))
    if(run.runId===report.runId&&run.phaseId===phaseId&&run.candidate===candidateSha)matches.push(directory)
   }
   requireTrue(matches.length===1,'UX05_EXACT_PRIVATE_PHASE_NAMESPACE_REQUIRED')
   const join=readFrozenDemoJoinState(matches[0],custody,report)
   for(const file of custody.files){const actual=privateBytes(path.join(state,'ux05-encrypted',file.file),24*1024*1024);requireTrue(hash(actual)===file.sha256&&actual.length===file.bytes,'UX05_ACTUAL_CIPHERTEXT_REQUIRED')}
   phaseReferences.push({phaseId,phaseExecutionRunId:report.runId,receiptSha256:hash(privateBytes(path.join(state,`served-phase-${phaseId}.receipt.json`),4*1024*1024)),reportSha256:hash(reportBytes),custody})
   joined.push(...join.rows)
  }catch{failures.push('MANDATORY_SOURCE_PHASE_OR_CUSTODY_NOT_ADMITTED')}
 }
 const matrix=joinFrozenDemoMatrixRows(joined,{candidateSha,databaseFingerprint}),cells=matrix.cells
 failures.push(...matrix.failures)
 // A current genuine managed-forward/rollback result is an independent native
 // workflow join. This served capsule makes its absence explicit; a historical
 // or source-construction result cannot silently satisfy it.
 const programmeRunId=randomUUID(),context={schema:'UE_UX05_FINAL_ENVELOPE_CONTEXT/1',candidateSha,databaseFingerprint,artifactIdentitySha256,runtimeBindingSha256,programmeRunId,recipientSpkiSha256:recipient.spkiSha256,frozenScriptSha256:FROZEN_SCRIPT_SHA256}
 const payload=Buffer.from(JSON.stringify({schema:'UE_UX05_PRIVATE_MATRIX_JOIN/1',context,matrixFields:MATRIX_FIELDS,cells,phaseReferences,failures:[...new Set(failures)],managedForwardRollback:'SEPARATE_CURRENT_NATIVE_RECEIPT_JOIN_REQUIRED',independentDecryptReadback:'UNVERIFIED',acceptance:'NOT_ASSERTED'}))
 const directory=path.join(state,'ux05-encrypted');try{mkdirSync(directory,{mode:0o700})}catch(error){if(error.code!=='EEXIST')throw error}const publisher=openEvidencePublisher(directory)
 try{
  requireTrue(payload.length<=96*1024*1024,'UX05_FINAL_MATRIX_PAYLOAD_BOUND_REQUIRED')
  const parts=Math.ceil(payload.length/(8*1024*1024)),contentSha256=hash(payload),files=[]
  for(let part=0;part<parts;part++){
   const bytes=payload.subarray(part*8*1024*1024,(part+1)*8*1024*1024),aad={...context,part,parts,contentSha256}
   const ciphertext=Buffer.from(JSON.stringify(envelope.sealPrivateEvidenceBytes(bytes,recipient,Buffer.from(JSON.stringify(aad))))+'\n')
   files.push({...publisher.write(`matrix-${programmeRunId}-${part}.json`,ciphertext),part,parts,plaintextSha256:hash(bytes),contentSha256})
  }
  const summary={schema:'UE_UX05_ENCRYPTED_MATRIX_JOIN/1',context,status:cells.length===40&&failures.length===0?'FORTY_EXECUTED_SOURCE_CELLS_CAPTURED_REVIEW_REQUIRED':'INCOMPLETE_OR_FAILED',cellIds:cells.map(cell=>cell.cellId),ciphertext:{files,contentSha256},failureCodes:[...new Set(failures)],rawPublished:false,acceptance:'NOT_ASSERTED',independentDecryptReadback:'UNVERIFIED',managedForwardRollback:'SEPARATE_CURRENT_NATIVE_RECEIPT_JOIN_REQUIRED'}
  publisher.write('matrix-index.json',Buffer.from(JSON.stringify(summary)+'\n'));return summary
 }finally{publisher.close()}
}
export {readReviewedEvidenceRecipient} from './ue-private-evidence-envelope.cjs'
export {SOURCE_ROWS as FROZEN_DEMO_EXPECTATIONS}

// Read-only preflight has one exact source-owned invocation; no supplied key,
// root, recipient identity or context can create a new runtime admission.
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  privatePolicy.requirePrivateQualificationEnvironment(process.env)
  requireTrue(same(process.argv.slice(2),['--admit-reviewed-recipient']),'UX05_FIXED_PREFLIGHT_ARGUMENTS_REQUIRED')
  const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..'),candidate=execFileSync('git',['--no-optional-locks','rev-parse','HEAD'],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()
  const recipient=envelope.readReviewedEvidenceRecipient(root,candidate)
  process.stdout.write(JSON.stringify({schema:'UE_UX05_RECIPIENT_PREFLIGHT/1',status:'REVIEWED_SOURCE_RECIPIENT_ADMITTED_FOR_ENCRYPTION_ONLY',candidateSha:candidate,spkiSha256:recipient.spkiSha256,recordSha256:recipient.recordSha256,independentDecryptReadback:'UNVERIFIED'})+'\n')
 }catch{process.stderr.write('UX05_REVIEWED_RECIPIENT_PREFLIGHT_REFUSED\n');process.exitCode=1}
}
