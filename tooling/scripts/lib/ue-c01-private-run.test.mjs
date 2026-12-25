/** Real local child custody and synthetic reporter refusal cases; never runtime qualification. */
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {mkdtempSync,readFileSync,realpathSync,statSync,rmSync,existsSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {createRequire} from 'node:module'
import Reporter,{failureLocation,qualifiedEntriesPassed} from '../../../apps/union-eyes/e2e/helpers/qualified-private-reporter.mjs'
import {C01_REPORTER,C01_ROOT,hash,assertPrivateQualifiedCleanup,capturePrivateC01Child,createPrivateQualifiedRun,qualifiedPhase,requirePrivateC01Environment,requirePrivateQualifiedHook,writePrivateRunFile} from './ue-c01-private-run.mjs'
const require=createRequire(import.meta.url),candidate='a'.repeat(40),canary='opaque-live-bearer-ICM01-never-public'
const temporary=()=>realpathSync(mkdtempSync(path.join(tmpdir(),'ue-qualified-private-contract-')))
const environment={PATH:process.env.PATH}
test('actual stdout/stderr bytes remain in bounded private600 diagnostics and never in returned evidence',async()=>{
 const directory=temporary()
 try{const result=await capturePrivateC01Child({command:process.execPath,args:['-e',`process.stdout.write(${JSON.stringify(canary)});process.stderr.write(${JSON.stringify(canary)})`],cwd:C01_ROOT,env:environment,directory})
  assert.equal(result.code,0);assert.equal(result.reaped,true);assert.equal(result.bytes,Buffer.byteLength(canary)*2)
  assert.equal(statSync(path.join(directory,'diagnostics.log')).mode&0o077,0)
  assert.equal(readFileSync(path.join(directory,'diagnostics.log'),'utf8'),canary+canary)
  assert.ok(!JSON.stringify(result).includes(canary))
 }finally{rmSync(directory,{recursive:true,force:true})}
})
test('actual overflow and timeout kill/reap the private child and cannot become success',async()=>{
 for(const timeout of [false,true]){const directory=temporary();try{
  const result=await capturePrivateC01Child({command:process.execPath,args:['-e',timeout?'setInterval(()=>{},1000)':'process.stdout.write("x".repeat(10000));setInterval(()=>{},1000)'],cwd:C01_ROOT,env:environment,directory,maxBytes:100,timeoutMs:timeout?100:5000})
  assert.equal(result.reaped,true);assert.ok(result.bounded||result.timedOut);assert.notEqual(result.code,0);assert.ok(result.bytes<=100)
 }finally{rmSync(directory,{recursive:true,force:true})}}
})
test('a failure names only lines of our own test source, never its text, values or other paths',()=>{
 const own=file=>path.join(C01_ROOT,'apps/union-eyes',file)
 const located=failureLocation([{message:'Timeout 5000ms exceeded for '+canary,stack:['Error: '+canary,`    at secret (${own('e2e/helpers/a.ts')}:12:3)`,`    at ${own('e2e/runtime/b.spec.ts')}:40:9`,
  `    at ${own('lib/private.ts')}:1:1`,`    at /home/${canary}/e2e/runtime/c.spec.ts:7:1`,`    at (${own('e2e/'+canary+' x.ts')}:7:1)`,`    at again (${own('e2e/helpers/a.ts')}:12:9)`].join('\n')}])
 assert.deepEqual(located,{at:['e2e/helpers/a.ts:12','e2e/runtime/b.spec.ts:40'],timedOut:true})
 assert.deepEqual(failureLocation([{message:'Expected 1, received 2'}]),{at:[],timedOut:false});assert.deepEqual(failureLocation(undefined),{at:[],timedOut:false})
})
test('rejects raw diagnostic/reporting/runtime hook injection before starting a child',()=>{
 for(const env of [{NODE_DEBUG:'child_process'},{NODE_DEBUG_NATIVE:'*'},{PW_TEST_REPORTER:'list'},{PLAYWRIGHT_JSON_OUTPUT_FILE:'/tmp/public.json'},{PWDEBUG:'1'},{NODE_OPTIONS:'--require /tmp/hook.js'},{PLAYWRIGHT_TEST_AUTH:'true'}])assert.throws(()=>requirePrivateC01Environment(env))
})
for(const override of ['--reporter=list','--trace=on','--grep='+canary])test('actual Playwright config refuses CLI override '+override.split('=')[0]+' before test effects',async()=>{
 const state=temporary(),owned=createPrivateQualifiedRun(state,candidate,'authority-session','COLLECT')
 try{const result=await capturePrivateC01Child({command:process.execPath,args:[require.resolve('@playwright/test/cli'),...owned.record.args,override],cwd:path.join(C01_ROOT,'apps/union-eyes'),
  env:{...environment,UE_RUNTIME_STATE_DIR:state,UE_RUNTIME_CANDIDATE_SHA:candidate,UE_QUALIFIED_PHASE_RUN_FILE:owned.file,UE_QUALIFIED_PHASE_RUN_NONCE:owned.nonce},directory:owned.record.directory,
  onSpawn:pid=>writePrivateRunFile(path.join(owned.record.directory,'runner-process.json'),JSON.stringify({pid,launcherPid:process.pid,runId:owned.record.runId}))})
  assert.notEqual(result.code,0);assert.equal(result.reaped,true);assert.ok(!JSON.stringify(result).includes(canary))
  assert.match(readFileSync(path.join(owned.record.directory,'diagnostics.log'),'utf8'),/PRIVATE_PHASE_CLI_OVERRIDE_REFUSED/)
 }finally{rmSync(state,{recursive:true,force:true})}
})
function reporterFixture(operation,mode='EXECUTE'){
 const state=temporary(),owned=createPrivateQualifiedRun(state,candidate,'authority-session',mode),previous={...process.env}
 Object.assign(process.env,{UE_RUNTIME_STATE_DIR:state,UE_RUNTIME_CANDIDATE_SHA:candidate,UE_QUALIFIED_PHASE_RUN_FILE:owned.file,UE_QUALIFIED_PHASE_RUN_NONCE:owned.nonce})
 try{
  const identity=qualifiedPhase('authority-session').assertions[0],project={name:identity.project},fileParent={type:'file',parent:null,project:()=>project}
  let parent=fileParent;for(const title of identity.titlePath.slice(0,-1))parent={type:'describe',title,parent,project:()=>project}
  const t={id:'private-id-'+canary,title:identity.titlePath.at(-1),location:{file:path.join(C01_ROOT,'apps/union-eyes',identity.file)},parent,expectedStatus:'passed',repeatEachIndex:0,outcome:()=> 'unexpected'}
  const reporter=new Reporter();operation({reporter,t,owned,config:{reporter:[[C01_REPORTER]],projects:[{use:{trace:'off',screenshot:'off',video:'off'}}]}})
  const text=readFileSync(path.join(owned.record.directory,'report.json'),'utf8');assert.ok(!text.includes(canary));return JSON.parse(text)
 }finally{for(const key of Object.keys(process.env))if(!(key in previous))delete process.env[key];Object.assign(process.env,previous);rmSync(state,{recursive:true,force:true})}
}
test('a bearer-bearing failed assertion preserves exact frozen identity and failure truth without any body/stack/calllog/stdio/attachment text',()=>{
 const report=reporterFixture(({reporter,t,config})=>{reporter.onBegin(config,{allTests:()=>[t]});reporter.onStdOut(canary);reporter.onStdErr(canary)
  reporter.onTestEnd(t,{status:'failed',duration:1,retry:0,workerIndex:0,parallelIndex:0,errors:[{message:canary,stack:canary,snippet:canary}],attachments:[{name:canary,body:Buffer.from(canary)}],stdout:[canary],stderr:[canary]});reporter.onEnd({status:'failed'})})
 assert.equal(report.status,'failed');assert.equal(report.stats.unexpected,1);assert.ok(report.errors.length>0)
 const findSpec=suites=>{for(const suite of suites){if(suite.specs?.length)return suite.specs[0];const nested=findSpec(suite.suites??[]);if(nested)return nested}};const entry=findSpec(report.suites);assert.equal(entry.title,qualifiedPhase('authority-session').assertions[0].titlePath.at(-1))
 assert.equal(entry.tests[0].results[0].status,'failed');assert.ok(entry.tests[0].results[0].errors.length>0);assert.deepEqual(entry.tests[0].results[0].attachments,[])
})
test('a self-skipped screen size counts only beside the same assertion passed on desktop',()=>{
 const entry=(project,status,title='journey')=>({identity:{project,file:'e2e/runtime/example.spec.ts',titlePath:[title]},expectedStatus:status,outcome:status==='passed'?'expected':'skipped',repeatEachIndex:0,results:[{status,retry:0}]})
 const phase={expectedInstances:3,allowDeclaredSkips:true},once=[entry('desktop','passed'),entry('tablet','skipped'),entry('mobile','skipped')]
 assert.equal(qualifiedEntriesPassed(once,phase),true)
 assert.equal(qualifiedEntriesPassed(once,{expectedInstances:3}),false)
 assert.equal(qualifiedEntriesPassed([entry('desktop','skipped'),entry('tablet','passed'),entry('mobile','passed')],phase),false)
 assert.equal(qualifiedEntriesPassed([entry('desktop','passed','another'),entry('tablet','skipped'),entry('mobile','passed')],phase),false)
 assert.equal(qualifiedEntriesPassed([entry('desktop','passed'),{...entry('tablet','skipped'),expectedStatus:'passed'},entry('mobile','passed')],phase),false)
 assert.equal(qualifiedEntriesPassed(once.slice(0,2),phase),false)
})
test('the reporter learns a self-skip when the test ends, not at collection',()=>{
 const report=reporterFixture(({reporter,t,config})=>{reporter.onBegin(config,{allTests:()=>[t]});t.expectedStatus='skipped';t.outcome=()=>'skipped'
  reporter.onTestEnd(t,{status:'skipped',duration:0,retry:0,workerIndex:0,parallelIndex:0,errors:[],attachments:[]});reporter.onEnd({status:'passed'})})
 assert.equal(JSON.stringify(report.suites).includes('"expectedStatus":"skipped"'),true);assert.equal(report.status,'failed')
})
test('zero collection and global setup errors cannot turn into a passing closed report',()=>{
 const report=reporterFixture(({reporter,config})=>{assert.throws(()=>reporter.onBegin(config,{allTests:()=>[]}));reporter.onEnd({status:'passed'})},'COLLECT')
 assert.equal(report.status,'failed');assert.equal(report.suites.length,0);assert.ok(report.errors.length>0);assert.equal(report.stats.expected,0)
})


test('an exited runner with inherited descendant pipes reaches a bounded unverified failure without stale group signaling',async()=>{
 const directory=temporary(),started=Date.now()
 try{const result=await capturePrivateC01Child({command:process.execPath,args:['-e',`require('node:child_process').spawn(process.execPath,['-e','setTimeout(()=>{},1500)'],{stdio:'inherit'});process.exit(0)`],cwd:C01_ROOT,env:environment,directory,timeoutMs:500})
  assert.ok(Date.now()-started<1400);assert.equal(result.timedOut,true);assert.equal(result.cleanupUnverified,true);assert.equal(result.reaped,false)
 }finally{rmSync(directory,{recursive:true,force:true})}
})


test('capture refuses a diagnostic-enabled actual parent even when supplied child environment is clean',async()=>{
 const directory=temporary(),previous=process.env.NODE_DEBUG
 try{process.env.NODE_DEBUG='child_process';await assert.rejects(capturePrivateC01Child({command:process.execPath,args:['-e','process.exit(0)'],cwd:C01_ROOT,env:environment,directory}),/PRIVATE_PHASE_DIAGNOSTIC_OVERRIDE_REFUSED/)}
 finally{if(previous===undefined)delete process.env.NODE_DEBUG;else process.env.NODE_DEBUG=previous;rmSync(directory,{recursive:true,force:true})}
})
test('an unfinished private execution preserves its namespace and refuses database teardown authority',()=>{
 const state=temporary(),owned=createPrivateQualifiedRun(state,candidate,'authority-session')
 try{assert.throws(()=>assertPrivateQualifiedCleanup(state));assert.ok(statSync(owned.file).isFile())}
 finally{rmSync(state,{recursive:true,force:true})}
})
test('matrix execution refuses stale/unadopted recipient before creating a run or starting effects; collection remains source-only',()=>{
 const state=temporary()
 try{assert.throws(()=>createPrivateQualifiedRun(state,'0'.repeat(40),'demo-07','EXECUTE'),/PRIVATE_EVIDENCE_REVIEWED_RECIPIENT_NOT_ADMITTED/);assert.equal(existsSync(path.join(state,'evidence')),false)
  const collected=createPrivateQualifiedRun(state,candidate,'demo-07','COLLECT');assert.equal(collected.record.mode,'COLLECT');assert.equal(qualifiedPhase('demo-07').expectedInstances,6)
 }finally{rmSync(state,{recursive:true,force:true})}
})
test('setup-hook guard refuses unsupported/default context before a caller can authenticate or write',()=>{
 let effect=false
 assert.throws(()=>{requirePrivateQualifiedHook({file:path.join(C01_ROOT,'apps/union-eyes/e2e/runtime/17-packet-lifecycle-accessibility.spec.ts'),project:{name:'desktop'},config:{configFile:'playwright.config.ts'}},{});effect=true})
 assert.equal(effect,false)
})
function matrixReporterFixture(tamper=false){
 const state=temporary(),owned=createPrivateQualifiedRun(state,candidate,'demo-07','COLLECT'),previous={...process.env}
 Object.assign(process.env,{UE_RUNTIME_STATE_DIR:state,UE_RUNTIME_CANDIDATE_SHA:candidate,UE_QUALIFIED_PHASE_RUN_FILE:owned.file,UE_QUALIFIED_PHASE_RUN_NONCE:owned.nonce})
 try{
  const tests=qualifiedPhase('demo-07').assertions.map((identity,index)=>{const project={name:identity.project},fileParent={type:'file',parent:null,project:()=>project};let parent=fileParent;for(const title of identity.titlePath.slice(0,-1))parent={type:'describe',title,parent,project:()=>project};return{id:String(index),title:identity.titlePath.at(-1),location:{file:path.join(C01_ROOT,'apps/union-eyes',identity.file)},parent,expectedStatus:'passed',repeatEachIndex:0,outcome:()=> 'expected'}})
  const reporter=new Reporter(),config={reporter:[[C01_REPORTER]],projects:[{use:{trace:'off',screenshot:'off',video:'off'}}]}
  reporter.onBegin(config,{allTests:()=>tests})
  for(const t of tests)reporter.onTestEnd(t,{status:'passed',duration:1,retry:0,workerIndex:0,parallelIndex:0,errors:[],attachments:[{name:'Demo07-actual-http-postgresql-receipts.json',contentType:'application/json',body:Buffer.from(JSON.stringify({syntheticSourceUnit:canary}))}]})
  if(tamper)writeFileSync(path.join(owned.record.directory,'runner-events.jsonl'),'substituted-source-unit-event')
  reporter.onEnd({status:'passed'})
  const text=readFileSync(path.join(owned.record.directory,'report.json'),'utf8'),report=JSON.parse(text);assert.ok(!text.includes(canary));assert.equal(report.mode,'COLLECT')
  assert.equal(report.proofAttachments.length,6);assert.equal(readFileSync(path.join(owned.record.directory,report.proofAttachments[0].privateReference),'utf8'),JSON.stringify({syntheticSourceUnit:canary}))
  if(!tamper)assert.equal(report.privateEvents.sha256,hash(readFileSync(path.join(owned.record.directory,'runner-events.jsonl'))))
  return report
 }finally{for(const key of Object.keys(process.env))if(!(key in previous))delete process.env[key];Object.assign(process.env,previous);rmSync(state,{recursive:true,force:true})}
}
test('reporter retains exact matrix bodies only in private files and commits its actual event byte stream',()=>{const report=matrixReporterFixture();assert.equal(report.status,'passed');assert.equal(report.proofAttachments[0].category,'UX05_PRIVATE_MATRIX');assert.ok(report.privateEvents.bytes>0)})
test('reporter rejects an altered actual diagnostic stream even alongside passed source collection',()=>{const report=matrixReporterFixture(true);assert.equal(report.status,'failed');assert.ok(report.errors.length>0)})
