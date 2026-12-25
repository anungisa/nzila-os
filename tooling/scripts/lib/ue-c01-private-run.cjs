/* eslint-disable @typescript-eslint/no-require-imports -- Playwright loads configs synchronously as CommonJS before build.external exists. */
/** One private diagnostic boundary for every frozen qualified served phase.
 * No raw child output, error, step, attachment body or browser trace is public. */
const assert=require('node:assert/strict')
const {spawn}=require('node:child_process')
const {createHash,randomBytes,randomUUID}=require('node:crypto')
const {closeSync,constants,fstatSync,fsyncSync,lstatSync,mkdirSync,openSync,readFileSync,readdirSync,realpathSync,writeFileSync}=require('node:fs')
const path=require('node:path')
const {SUPPLEMENT_PHASE,SUPPLEMENT_MANIFEST,validateSupplementManifest,phaseRequiresDemoEvidence}=require('./ue-frozen-demo-contract.cjs')
const {readReviewedEvidenceRecipient}=require('./ue-private-evidence-envelope.cjs')
const servedPhaseSelection=phase=>['test','--config='+phase.config,...phase.files,...phase.projects.map(p=>'--project='+p),'--repeat-each='+phase.repeatEach,'--retries=0',...(phase.grep?['--grep',phase.grep]:[])]
const C01_ROOT=path.resolve(__dirname,'../../..')
const C01_REPORTER=path.join(C01_ROOT,'apps/union-eyes/e2e/helpers/qualified-private-reporter.mjs')
const C01_TITLE='configured invitation: independent exact inbox, current private bearer, single-use MFA and first sealed case'
const app=path.join(C01_ROOT,'apps/union-eyes')
const manifestPath='apps/union-eyes/e2e/helpers/served-phase-manifest.json'
const commonPaths=['tooling/scripts/qualify-ue-c01-private.mjs','tooling/scripts/lib/ue-c01-private-run.mjs','tooling/scripts/lib/ue-c01-private-run.cjs','tooling/scripts/lib/ue-c01-private-run.d.mts','tooling/scripts/lib/ue-c01-private-run.d.cts','tooling/scripts/lib/ue-private-qualification-environment.cjs','tooling/scripts/lib/ue-private-qualification-environment.d.cts','tooling/scripts/lib/ue-private-qualification-preload.cjs',
 'apps/union-eyes/e2e/helpers/qualified-private-reporter.mjs','apps/union-eyes/e2e/helpers/run-served-phase.ts','apps/union-eyes/e2e/helpers/served-phase-admission.mjs',
 'tooling/scripts/lib/ue-private-evidence-envelope.cjs','tooling/scripts/lib/ue-frozen-demo-contract.cjs','tooling/scripts/lib/ue-frozen-demo-evidence.mjs',manifestPath]
const C01_SOURCE_PATHS=[...commonPaths,'apps/union-eyes/e2e/message-class-c01/private-reporter.mjs','apps/union-eyes/playwright.message-class-c01.config.ts',
 'apps/union-eyes/e2e/message-class-c01/qualified-invitation.spec.ts','apps/union-eyes/e2e/message-class-c01/private-state.ts']
const hash=value=>createHash('sha256').update(value).digest('hex')
function privateRunBytes(file,maximum=64*1024*1024){
 assert.ok(path.isAbsolute(file)&&realpathSync(file)===path.resolve(file),'PRIVATE_PHASE_CANONICAL_FILE_REQUIRED')
 const fd=openSync(file,constants.O_RDONLY|constants.O_NOFOLLOW)
 try{const stat=fstatSync(fd);assert.ok(stat.isFile()&&stat.size>0&&stat.size<=maximum&&!(stat.mode&0o077)&&stat.uid===process.getuid?.(),'PRIVATE_PHASE_BOUNDED_FILE_REQUIRED');return readFileSync(fd)}finally{closeSync(fd)}
}
function writePrivateRunFile(file,bytes){const fd=openSync(file,'wx',0o600);try{writeFileSync(fd,bytes);fsyncSync(fd)}finally{closeSync(fd)}}
function privateDirectory(directory){
 assert.ok(path.isAbsolute(directory)&&realpathSync(directory)===directory,'PRIVATE_PHASE_CANONICAL_DIRECTORY_REQUIRED')
 const stat=lstatSync(directory);assert.ok(stat.isDirectory()&&!stat.isSymbolicLink()&&!(stat.mode&0o077)&&stat.uid===process.getuid?.(),'PRIVATE_PHASE_DIRECTORY_REQUIRED')
}
const {requirePrivateQualificationEnvironment:requirePrivateC01Environment}=require('./ue-private-qualification-environment.cjs')
function qualifiedPhase(phaseId){
 if(phaseId==='message-class-c01')return{config:'playwright.message-class-c01.config.ts',files:['e2e/message-class-c01/qualified-invitation.spec.ts'],projects:['qualified-invitation-chromium'],expectedInstances:1,repeatEach:1,assertions:[{project:'qualified-invitation-chromium',file:'e2e/message-class-c01/qualified-invitation.spec.ts',titlePath:[C01_TITLE]}]}
 if(phaseId===SUPPLEMENT_PHASE)return validateSupplementManifest(JSON.parse(readFileSync(path.join(C01_ROOT,SUPPLEMENT_MANIFEST))))
 const manifest=JSON.parse(readFileSync(path.join(C01_ROOT,manifestPath)))
 assert.equal(manifest.schema,'ue.served-phase-manifest.v1')
 if(phaseId==='legacy-runtime-main'){
  const assertions=new Map()
  // The institution journeys speak HTTP only, so a second screen size proves nothing more: their own phase runs each once, with no skip allowed.
  const own=new Set(manifest.phases['institution-journeys'].files)
  for(const phase of Object.values(manifest.phases))for(const item of phase.assertions){
   if(!item.file.startsWith('e2e/runtime/')||/^e2e\/runtime\/(02|14|15)-/.test(item.file)||own.has(item.file))continue
   for(const project of ['desktop','tablet','mobile']){const entry={...item,project};assertions.set(JSON.stringify(entry),entry)}
  }
  return{config:'playwright.runtime.config.ts',files:[...new Set([...assertions.values()].map(item=>item.file))],projects:['desktop','tablet','mobile'],expectedInstances:assertions.size,repeatEach:1,assertions:[...assertions.values()],allowDeclaredSkips:true}
 }
 const phase=manifest.phases[phaseId];assert.ok(phase,'FROZEN_QUALIFIED_PHASE_REQUIRED');return phase
}
function sourcePins(phaseId){const phase=qualifiedPhase(phaseId),files=phaseId==='message-class-c01'?C01_SOURCE_PATHS:[...commonPaths,...(phaseId===SUPPLEMENT_PHASE?[SUPPLEMENT_MANIFEST,'apps/union-eyes/e2e/helpers/frozen-demo-rehearsal.ts']:[]),'apps/union-eyes/'+phase.config,...phase.files.map(file=>'apps/union-eyes/'+file)]
 return Object.fromEntries([...new Set(files)].sort().map(source=>[source,hash(readFileSync(path.join(C01_ROOT,source)))]))}
function lstatMaybe(file){try{return lstatSync(file)}catch(error){if(error.code==='ENOENT')return null;throw error}}
function createPrivateQualifiedRun(state,candidate,phaseId,mode='EXECUTE'){
 privateDirectory(state);assert.match(candidate,/^[a-f0-9]{40}$/);assert.ok(['EXECUTE','COLLECT'].includes(mode));const phase=qualifiedPhase(phaseId)
 // Collection remains source-only. Real matrix producers cannot authenticate,
 // write or start a browser before genuine reviewed-recipient admission.
 if(mode==='EXECUTE'&&phaseRequiresDemoEvidence(phaseId))readReviewedEvidenceRecipient(C01_ROOT,candidate)
 const evidence=path.join(state,'evidence');if(!lstatMaybe(evidence))mkdirSync(evidence,{mode:0o700});privateDirectory(evidence)
 const directory=path.join(evidence,'qualified-private-'+randomUUID());mkdirSync(directory,{mode:0o700})
 const nonce=randomBytes(32).toString('base64url'),file=path.join(directory,'run.json'),args=[...servedPhaseSelection(phase),...(mode==='COLLECT'?['--list']:[])]
 const record={schema:'UE_QUALIFIED_PRIVATE_RUN/1',runId:randomUUID(),candidate,state,directory,phaseId,mode,args,nonceSha256:hash(nonce),launcherPid:process.pid,sourcePins:sourcePins(phaseId)}
 writePrivateRunFile(file,JSON.stringify(record)+'\n');return{file,nonce,record}
}
const createPrivateC01Run=(state,candidate)=>createPrivateQualifiedRun(state,candidate,'message-class-c01')
function readPrivateQualifiedRun(env=process.env){
 requirePrivateC01Environment(env,true)
 const file=env.UE_QUALIFIED_PHASE_RUN_FILE,record=JSON.parse(privateRunBytes(file,65536).toString())
 assert.equal(record.schema,'UE_QUALIFIED_PRIVATE_RUN/1');assert.equal(record.candidate,env.UE_RUNTIME_CANDIDATE_SHA??env.GITHUB_SHA)
 assert.equal(record.state,env.UE_RUNTIME_STATE_DIR);privateDirectory(record.state);privateDirectory(record.directory)
 assert.equal(path.dirname(file),record.directory);assert.equal(path.dirname(record.directory),path.join(record.state,'evidence'))
 assert.equal(hash(env.UE_QUALIFIED_PHASE_RUN_NONCE??''),record.nonceSha256,'PRIVATE_PHASE_RUNNER_REQUIRED')
 assert.ok(Number.isSafeInteger(record.launcherPid)&&record.launcherPid>1);process.kill(record.launcherPid,0)
 assert.deepEqual(record.sourcePins,sourcePins(record.phaseId),'PRIVATE_PHASE_SOURCE_CHANGED')
 assert.deepEqual(record.args,[...servedPhaseSelection(qualifiedPhase(record.phaseId)),...(record.mode==='COLLECT'?['--list']:[])])
 return record
}
function readPrivateC01Run(env=process.env){const run=readPrivateQualifiedRun(env);assert.equal(run.phaseId,'message-class-c01');return run}
/** Config evaluation occurs before test collection or fixture/provider effects.
 * The initial CLI has an exact argv; workers must descend from its private PID.
 * CLI --reporter/--trace/--config/--grep and loader/debug overrides cannot bypass this. */
function requireQualifiedPhaseConfig(configFile,env=process.env,argv=process.argv){
 const run=readPrivateQualifiedRun(env),phase=qualifiedPhase(run.phaseId)
 assert.equal(configFile,phase.config,'PRIVATE_PHASE_CONFIG_MISMATCH')
 const runner=JSON.parse(privateRunBytes(path.join(run.directory,'runner-process.json'),1024))
 assert.equal(runner.launcherPid,run.launcherPid);assert.equal(runner.runId,run.runId)
 if(process.pid===runner.pid){assert.equal(process.ppid,run.launcherPid);assert.equal(realpathSync(argv[1]),realpathSync(require.resolve('@playwright/test/cli')));assert.deepEqual(argv.slice(2),run.args,'PRIVATE_PHASE_CLI_OVERRIDE_REFUSED')}
 else{assert.equal(process.ppid,runner.pid,'PRIVATE_PHASE_WORKER_PARENT_REQUIRED');assert.match(env.TEST_WORKER_INDEX??'',/^\d+$/)}
 return{reporter:[[C01_REPORTER]],outputDir:path.join(run.directory,'artifacts'),use:{trace:'off',screenshot:'off',video:'off'}}
}
function requirePrivateC01Reporter(config,env=process.env){
 const run=readPrivateQualifiedRun(env)
 assert.ok(Array.isArray(config.reporter)&&config.reporter.length===1&&Array.isArray(config.reporter[0])&&config.reporter[0].length<=2&&
  path.resolve(config.reporter[0][0])===C01_REPORTER&&Object.keys(config.reporter[0][1]??{}).length===0,'PRIVATE_PHASE_REPORTER_OVERRIDE_REFUSED')
 for(const project of config.projects??[])for(const key of ['trace','screenshot','video'])assert.equal(project.use?.[key],'off','PRIVATE_PHASE_BROWSER_ARTIFACT_REFUSED')
 return run
}
/** First test statement, before any credential/provider operation. Effective
 * config and exact frozen identity remain mandatory under alternate configs. */
function requirePrivateQualifiedTest(info,env=process.env){
 const run=readPrivateQualifiedRun(env),phase=qualifiedPhase(run.phaseId)
 assert.equal(run.mode,'EXECUTE','PRIVATE_PHASE_EXECUTION_REQUIRED')
 requireQualifiedPhaseConfig(phase.config,env);requirePrivateC01Reporter(info.config,env)
 assert.equal(path.resolve(info.config.configFile),path.join(app,phase.config),'PRIVATE_PHASE_ACTUAL_CONFIG_REQUIRED')
 const file=path.relative(app,info.file).replaceAll('\\','/')
 assert.ok(phase.assertions.some(item=>item.file===file&&item.project===info.project.name&&JSON.stringify(info.titlePath.slice(-item.titlePath.length))===JSON.stringify(item.titlePath)),'PRIVATE_PHASE_ACTUAL_TEST_REQUIRED')
 return run
}
/** Setup hooks have exact file/project/config coordinates, not a test title.
 * The reporter independently requires the complete source-owned collection. */
function requirePrivateQualifiedHook(info,env=process.env){
 const run=readPrivateQualifiedRun(env),phase=qualifiedPhase(run.phaseId)
 assert.equal(run.mode,'EXECUTE','PRIVATE_PHASE_EXECUTION_REQUIRED')
 requireQualifiedPhaseConfig(phase.config,env);requirePrivateC01Reporter(info.config,env)
 assert.equal(path.resolve(info.config.configFile),path.join(app,phase.config),'PRIVATE_PHASE_ACTUAL_CONFIG_REQUIRED')
 const file=path.relative(app,info.file).replaceAll('\\','/')
 assert.ok(phase.assertions.some(item=>item.file===file&&item.project===info.project.name),'PRIVATE_PHASE_ACTUAL_SETUP_REQUIRED')
 return run
}
/** Raw diagnostics are justified only in a bounded owner-only file. Never tee.
 * Child.close is the final lifecycle boundary; no remembered PGID is signaled later. */
async function capturePrivateC01Child({command,args,cwd,env,directory,timeoutMs=360000,maxBytes=32*1024*1024,onSpawn}){
 privateDirectory(directory);assert.ok(['darwin','linux'].includes(process.platform));requirePrivateC01Environment(process.env);requirePrivateC01Environment(env)
 const log=path.join(directory,'diagnostics.log'),fd=openSync(log,'wx',0o600)
 let bytes=0,bounded=false,timedOut=false,ioFailed=false,spawnFailed=false,child,closed=false,exited=false,cleanupUnverified=false,hardDeadline,finish
 const stop=()=>{
  if(!child?.pid||closed)return
  hardDeadline??=setTimeout(()=>{if(!closed){cleanupUnverified=true;child.stdout.destroy();child.stderr.destroy();child.unref();finish?.({code:child.exitCode,signal:child.signalCode})}},250)
  if(exited||child.exitCode!==null||child.signalCode!==null){cleanupUnverified=true;child.stdout.destroy();child.stderr.destroy();return}
  try{process.kill(-child.pid,'SIGKILL')}catch{ioFailed=true}
 }

 try{
  child=spawn(command,args,{cwd,env,detached:true,stdio:['ignore','pipe','pipe']})
  child.once('exit',()=>{exited=true})
  const outcome=new Promise(resolve=>{finish=resolve;child.once('close',(code,signal)=>{closed=true;resolve({code,signal})})})
  const capture=chunk=>{try{if(bytes+chunk.length>maxBytes){bounded=true;stop();return}writeFileSync(fd,chunk);bytes+=chunk.length}catch{ioFailed=true;stop()}}
  child.stdout.on('data',capture);child.stderr.on('data',capture);child.on('error',()=>{spawnFailed=true;stop()})
  try{if(child.pid)onSpawn?.(child.pid)}catch{ioFailed=true;stop()}
  const timer=setTimeout(()=>{timedOut=true;stop()},timeoutMs),interrupt=()=>{timedOut=true;stop()}
  process.once('SIGINT',interrupt);process.once('SIGTERM',interrupt)
  const result=await outcome;clearTimeout(timer);clearTimeout(hardDeadline);process.removeListener('SIGINT',interrupt);process.removeListener('SIGTERM',interrupt);fsyncSync(fd)
  return{...result,bytes,bounded,timedOut,ioFailed,spawnFailed,reaped:closed&&exited&&!cleanupUnverified,cleanupUnverified,logSha256:bytes?hash(readFileSync(log)):null}
 }finally{stop();closeSync(fd)}
}
async function runPrivateQualifiedPhase({state,candidate,phaseId,mode='EXECUTE',environment=process.env,timeoutMs=360000}){
 requirePrivateC01Environment(environment);const owned=createPrivateQualifiedRun(state,candidate,phaseId,mode)
 const result=await capturePrivateC01Child({command:process.execPath,args:[require.resolve('@playwright/test/cli'),...owned.record.args],cwd:app,
  env:{...environment,UE_RUNTIME_STATE_DIR:state,UE_RUNTIME_CANDIDATE_SHA:candidate,UE_QUALIFIED_PHASE_RUN_FILE:owned.file,UE_QUALIFIED_PHASE_RUN_NONCE:owned.nonce},directory:owned.record.directory,timeoutMs,
  onSpawn:pid=>writePrivateRunFile(path.join(owned.record.directory,'runner-process.json'),JSON.stringify({runId:owned.record.runId,launcherPid:process.pid,pid})+'\n')})
 let report=null,reportSha256=null
 try{const bytes=privateRunBytes(path.join(owned.record.directory,'report.json'));report=JSON.parse(bytes.toString());reportSha256=hash(bytes)}catch{}
 let sourceStable=false;try{sourceStable=JSON.stringify(owned.record.sourcePins)===JSON.stringify(sourcePins(phaseId))}catch{/* Preserve actual failed execution and private diagnostics after source removal. */}
 const valid=sourceStable&&result.code===0&&!result.signal&&!result.bounded&&!result.timedOut&&!result.ioFailed&&!result.spawnFailed&&result.reaped&&report?.runId===owned.record.runId&&report?.status==='passed'
 writePrivateRunFile(path.join(owned.record.directory,'execution.json'),JSON.stringify({schema:'UE_QUALIFIED_PRIVATE_EXECUTION/1',runId:owned.record.runId,candidate,phaseId,mode,
  sourcePins:owned.record.sourcePins,sourceStable,result,reportSha256,status:valid?'passed':'failed',rawDiagnosticsPrivate:true})+'\n')
 return{valid,result,report,reportSha256,directory:owned.record.directory,runId:owned.record.runId}
}

/** Unknown surviving descendants forbid teardown of their database. The private
 * execution namespace remains the exact recovery handoff, never a public log. */
function assertPrivateQualifiedCleanup(state){
 const evidence=path.join(state,'evidence');if(!lstatMaybe(evidence))return
 privateDirectory(evidence)
 for(const entry of readdirSync(evidence,{withFileTypes:true})){
  if(!/^(qualified-private-|c01-private-)/.test(entry.name))continue
  const directory=path.join(evidence,entry.name);privateDirectory(directory)
  const execution=JSON.parse(privateRunBytes(path.join(directory,'execution.json'),1024*1024))
  assert.ok(execution.result?.reaped===true&&execution.result?.cleanupUnverified!==true,'PRIVATE_PHASE_CLEANUP_UNVERIFIED_DATABASE_PRESERVED')
 }
}

module.exports={assertPrivateQualifiedCleanup,requirePrivateQualifiedTest,requirePrivateQualifiedHook,C01_ROOT,C01_REPORTER,C01_TITLE,C01_SOURCE_PATHS,hash,privateRunBytes,writePrivateRunFile,requirePrivateC01Environment,qualifiedPhase,createPrivateQualifiedRun,createPrivateC01Run,readPrivateQualifiedRun,readPrivateC01Run,requireQualifiedPhaseConfig,requirePrivateC01Reporter,capturePrivateC01Child,runPrivateQualifiedPhase}
