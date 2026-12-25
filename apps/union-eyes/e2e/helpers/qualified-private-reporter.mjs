/** Closed public results preserve the frozen assertion matrix and failure truth.
 * Arbitrary errors, call logs, URLs, steps, stdio and attachment bodies stay private. */
import assert from 'node:assert/strict'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {readFileSync,openSync,closeSync,constants,fstatSync,writeFileSync} from 'node:fs'
import {C01_ROOT,hash,qualifiedPhase,readPrivateQualifiedRun,requirePrivateC01Reporter,writePrivateRunFile} from '../../../../tooling/scripts/lib/ue-c01-private-run.mjs'
import {frozenDemoAttachmentContract,frozenDemoBrowserObservationContract} from '../../../../tooling/scripts/lib/ue-frozen-demo-evidence.mjs'
const statuses=new Set(['passed','failed','timedOut','skipped','interrupted']),number=value=>Number.isFinite(value)&&value>=0?value:0
const withheld={message:'PRIVATE_QUALIFIED_DIAGNOSTICS_WITHHELD'}
export const OWN_FRAME=/^e2e\/[A-Za-z0-9._/-]+\.(?:ts|mjs):[1-9]\d{0,5}$/
/** A failing gate must be locatable: up to four frames of this application's own test source (file and line), and whether time ran out.
 * Nothing of the error's text, values, addresses or other paths. */
export function failureLocation(errors){
 const root=path.join(C01_ROOT,'apps/union-eyes')+path.sep,at=[]
 for(const line of String(errors?.[0]?.stack??'').split('\n')){
  const frame=/^\s+at (?:.*\()?(\/[^()\s]+):(\d+):\d+\)?$/.exec(line);if(!frame||!frame[1].startsWith(root))continue
  const own=frame[1].slice(root.length)+':'+frame[2];if(OWN_FRAME.test(own)&&!at.includes(own)&&at.length<4)at.push(own)
 }
 return{at,timedOut:(errors??[]).some(error=>/\bTimeout\b.*\bexceeded\b|\btimed out\b/i.test(String(error?.message??'')))}
}
/** A skip counts only where the phase allows it, off desktop, and beside the same assertion passed on desktop. */
export function qualifiedEntriesPassed(entries,phase){
 const once=e=>e.results.length===1&&e.results[0].retry===0&&e.repeatEachIndex===0
 const passed=e=>once(e)&&e.expectedStatus==='passed'&&e.outcome==='expected'&&e.results[0].status==='passed'
 const key=e=>JSON.stringify([e.identity.file,e.identity.titlePath])
 const desktop=new Set(entries.filter(e=>e.identity.project==='desktop'&&passed(e)).map(key))
 return entries.length===phase.expectedInstances&&entries.some(passed)&&entries.every(e=>passed(e)||
  phase.allowDeclaredSkips===true&&once(e)&&e.expectedStatus==='skipped'&&e.outcome==='skipped'&&e.results[0].status==='skipped'&&e.identity.project!=='desktop'&&desktop.has(key(e)))
}
export default class QualifiedPrivateReporter{
 constructor(){this.entries=new Map();this.proofs=[];this.globalErrors=0;this.globalError=false;this.beginValidated=false;this.privateDiagnosticBytes=0;this.privateDiagnosticHash=createHash('sha256');this.privateDiagnosticIdentity=null}
 printsToStdio(){return true}
 onBegin(config,suite){
  try{
  this.run=requirePrivateC01Reporter(config);this.phase=qualifiedPhase(this.run.phaseId)
  assert.equal(suite.allTests().length,this.phase.expectedInstances,'EXACT_FROZEN_QUALIFIED_COLLECTION_REQUIRED')
  const seen=new Set()
  for(const test of suite.allTests()){
   const titles=[];for(let p=test.parent;p;p=p.parent)if(p.type==='describe')titles.unshift(p.title)
   const identity={project:test.parent.project().name,file:path.relative(path.join(C01_ROOT,'apps/union-eyes'),test.location.file).replaceAll('\\','/'),titlePath:[...titles,test.title]}
   const match=this.phase.assertions.find(item=>JSON.stringify(item)===JSON.stringify(identity))
   assert.ok(match,'UNDECLARED_QUALIFIED_ASSERTION_REFUSED');assert.ok(!seen.has(JSON.stringify(match)),'DUPLICATE_QUALIFIED_ASSERTION_REFUSED');seen.add(JSON.stringify(match))
   this.entries.set(test.id,{identity:match,expectedStatus:['passed','failed','skipped'].includes(test.expectedStatus)?test.expectedStatus:'failed',repeatEachIndex:number(test.repeatEachIndex),results:[],outcome:'skipped'})
  }
  this.beginValidated=true
  }catch{this.globalError=true;this.globalErrors++;throw Error('PRIVATE_QUALIFIED_COLLECTION_INVALID')}
 }
 recordDiagnostic(kind,value){
  try{
   this.run??=readPrivateQualifiedRun()
   const bytes=Buffer.from(JSON.stringify({kind,value})+'\n')
   if(this.privateDiagnosticBytes+bytes.length>16*1024*1024)throw Error('PRIVATE_DIAGNOSTICS_BOUND_EXCEEDED')
   const fd=openSync(path.join(this.run.directory,'runner-events.jsonl'),constants.O_WRONLY|constants.O_CREAT|constants.O_APPEND|constants.O_NOFOLLOW,0o600)
   try{const stat=fstatSync(fd);assert.ok(stat.isFile()&&stat.nlink===1&&!(stat.mode&0o077)&&stat.uid===process.getuid?.()&&stat.size===this.privateDiagnosticBytes)
    if(this.privateDiagnosticIdentity)assert.ok(stat.dev===this.privateDiagnosticIdentity.dev&&stat.ino===this.privateDiagnosticIdentity.ino);else this.privateDiagnosticIdentity={dev:stat.dev,ino:stat.ino}
    writeFileSync(fd,bytes);this.privateDiagnosticHash.update(bytes);this.privateDiagnosticBytes+=bytes.length}finally{closeSync(fd)}
  }catch{this.globalError=true;this.globalErrors++}
 }
 onStdOut(chunk){this.recordDiagnostic('STDOUT',Buffer.isBuffer(chunk)?chunk.toString():String(chunk))}
 onStdErr(chunk){this.recordDiagnostic('STDERR',Buffer.isBuffer(chunk)?chunk.toString():String(chunk))}
 onError(error){this.globalError=true;this.globalErrors++;this.recordDiagnostic('GLOBAL_ERROR',error)}
 onTestEnd(test,result){
  this.recordDiagnostic('TEST_ERRORS',{errors:result.errors??[]})
  const entry=this.entries.get(test.id);if(!entry){this.globalError=true;return}
  const status=statuses.has(result.status)?result.status:'failed'
  // test.skip() inside a running test is known only now; at collection every such test still expects to pass.
  if(status==='skipped'&&test.expectedStatus==='skipped')entry.expectedStatus='skipped'
  entry.results.push({status,duration:number(result.duration),workerIndex:number(result.workerIndex),parallelIndex:number(result.parallelIndex),retry:number(result.retry),
   errors:status==='passed'?[]:[{...withheld,...failureLocation(result.errors)}],attachments:[],stdout:[],stderr:[]})
  entry.outcome=['expected','unexpected','flaky','skipped'].includes(test.outcome())?test.outcome():'unexpected'
  if(this.run.phaseId==='message-class-c01')for(const attachment of result.attachments??[]){
   try{assert.equal(attachment.name,'qualified-invitation-redacted.json');assert.equal(attachment.contentType,'application/json')
    let bytes=attachment.body
    if(!bytes){assert.ok(attachment.path&&path.resolve(attachment.path).startsWith(this.run.directory+path.sep));bytes=readFileSync(attachment.path)}
    assert.ok(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=1024*1024)
    const file='proof-'+this.proofs.length+'.json';writePrivateRunFile(path.join(this.run.directory,file),bytes)
    this.proofs.push({name:'qualified-invitation-redacted.json',privateReference:file,sha256:hash(bytes),bytes:bytes.length})
   }catch{this.globalError=true}}
  if(this.run.phaseId!=='message-class-c01')for(const attachment of result.attachments??[]){
   const contract=frozenDemoAttachmentContract(entry.identity,attachment.name),browser=frozenDemoBrowserObservationContract(entry.identity,attachment.name)
   if(!contract&&!browser)continue
   try{assert.equal(attachment.contentType,'application/json');assert.ok(Buffer.isBuffer(attachment.body)&&attachment.body.length>0&&attachment.body.length<=1024*1024,'UX05_BOUNDED_BODY_ATTACHMENT_REQUIRED')
    const bytes=attachment.body,file='proof-'+this.proofs.length+'.json'
    writePrivateRunFile(path.join(this.run.directory,file),bytes)
    this.proofs.push({category:browser?'UX05_PRIVATE_BROWSER_OBSERVATION':'UX05_PRIVATE_MATRIX',name:browser?'ux05-browser-observation.json':contract.name,identity:entry.identity,privateReference:file,sha256:hash(bytes),bytes:bytes.length})
   }catch{this.globalError=true;this.globalErrors++}
  }
 }
 onEnd(result){
  const run=this.run??readPrivateQualifiedRun(),phase=this.phase??qualifiedPhase(run.phaseId),entries=[...this.entries.values()],collection=run.mode==='COLLECT'
  const privateEvents={schema:'UE_QUALIFIED_PRIVATE_EVENTS/1',bytes:this.privateDiagnosticBytes,sha256:this.privateDiagnosticBytes?this.privateDiagnosticHash.digest('hex'):null}
  if(!collection||this.privateDiagnosticBytes>0){try{
   const fd=openSync(path.join(run.directory,'runner-events.jsonl'),constants.O_RDONLY|constants.O_NOFOLLOW)
   try{const stat=fstatSync(fd);assert.ok(stat.isFile()&&stat.nlink===1&&!(stat.mode&0o077)&&stat.uid===process.getuid?.()&&stat.size===privateEvents.bytes&&stat.dev===this.privateDiagnosticIdentity?.dev&&stat.ino===this.privateDiagnosticIdentity?.ino&&privateEvents.bytes>0&&hash(readFileSync(fd))===privateEvents.sha256)}finally{closeSync(fd)}
  }catch{this.globalError=true;this.globalErrors++}}
  const expected=entries.filter(e=>e.outcome==='expected').length,unexpected=entries.filter(e=>e.outcome==='unexpected').length,flaky=entries.filter(e=>e.outcome==='flaky').length,skipped=entries.filter(e=>e.outcome==='skipped').length
  const actualPassed=qualifiedEntriesPassed(entries,phase)
  const passed=this.beginValidated&&!this.globalError&&result.status==='passed'&&(collection||actualPassed)&&(run.phaseId!=='message-class-c01'||collection||this.proofs.length===1)
  const suites=entries.map(entry=>{
   const spec={file:entry.identity.file,title:entry.identity.titlePath.at(-1),ok:entry.outcome==='expected',tests:[{projectName:entry.identity.project,expectedStatus:entry.expectedStatus,repeatEachIndex:entry.repeatEachIndex,status:entry.outcome,results:entry.results}]}
   let suite={title:entry.identity.file,file:entry.identity.file,specs:[spec]}
   for(const title of entry.identity.titlePath.slice(0,-1).reverse())suite={title,suites:[suite]}
   // File suite is always first, so existing exact-matrix consumers keep their
   // original titlePath semantics regardless of source describe nesting.
   if(entry.identity.titlePath.length>1){let nested={title:entry.identity.titlePath.at(-2),specs:[spec]};for(const title of entry.identity.titlePath.slice(0,-2).reverse())nested={title,suites:[nested]};suite={title:entry.identity.file,file:entry.identity.file,suites:[nested]}}
   return suite
  })
  const report={schema:'UE_QUALIFIED_PRIVATE_PLAYWRIGHT/1',runId:run.runId,candidate:run.candidate,phaseId:run.phaseId,mode:run.mode,status:passed?'passed':'failed',sourcePins:run.sourcePins,
   config:{configFile:path.join(C01_ROOT,'apps/union-eyes',phase.config),retries:0},suites,
   errors:!passed&&(this.globalError||result.status!=='passed'||entries.length!==phase.expectedInstances)?[{...withheld,count:this.globalErrors||1}]:[],stats:{expected,unexpected,flaky,skipped},proofAttachments:this.proofs,privateEvents,rawDiagnosticsPrivate:true}
  writePrivateRunFile(path.join(run.directory,'report.json'),JSON.stringify(report)+'\n')
  return{status:passed?'passed':'failed'}
 }
}
