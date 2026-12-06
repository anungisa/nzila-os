import test from 'node:test'
import assert from 'node:assert/strict'
import {REQUIRED_CHECKS, REPO_CHECKS, classifyCheck, summarizeQualification} from './context-qualification-core.mjs'
const candidate='a'.repeat(40), other='b'.repeat(40)
const fixture=()=>({candidate,finalHead:candidate,initialClean:true,finalClean:true,checks:REQUIRED_CHECKS.map(id=>({id,status:'PASS',exitCode:0,candidate}))})
test('all local checks pass but never qualify or grant execution',()=>{const r=summarizeQualification(fixture());assert.equal(r.localExecution,'PASS');assert.equal(r.qualification,'NOT_PROVEN');assert.equal(r.executionAllowed,false)})
test('missing or skipped checks remain incomplete',()=>{const f=fixture();f.checks.pop();assert.equal(summarizeQualification(f).localExecution,'INCOMPLETE');f.checks.push({id:'knowledge',status:'NOT_RUN'});assert.equal(summarizeQualification(f).localExecution,'INCOMPLETE')})
test('nonzero command fails qualification execution',()=>{const f=fixture();f.checks[0]={id:'skills',status:'FAIL',exitCode:1};assert.equal(summarizeQualification(f).localExecution,'FAIL')})
test('dirty and changed candidates fail even with passing checks',()=>{for(const x of [{initialClean:false},{finalClean:false},{finalHead:other}])assert.equal(summarizeQualification({...fixture(),...x}).localExecution,'FAIL')})
test('foreign, duplicate and stale passing checks rejected',()=>{const f=fixture();assert.throws(()=>summarizeQualification({...f,checks:[...f.checks,f.checks[0]]}));assert.throws(()=>summarizeQualification({...f,checks:[...f.checks,{id:'arbitrary',status:'PASS',candidate,exitCode:0}]}));f.checks[0].candidate=other;assert.throws(()=>summarizeQualification(f))})
test('passing status with nonzero exit is rejected',()=>{const f=fixture();f.checks[0].exitCode=1;assert.throws(()=>summarizeQualification(f))})
test('optional repository checks cannot be silently omitted',()=>{const f={...fixture(),repoChecks:true};assert.equal(summarizeQualification(f).localExecution,'INCOMPLETE');f.checks.push(...REPO_CHECKS.map(id=>({id,status:'PASS',exitCode:0,candidate})));assert.equal(summarizeQualification(f).localExecution,'PASS')})
test('timeouts, missing tools, generated artifacts and unbound output are classified apart from command failures',()=>{
  assert.equal(classifyCheck({exitCode:0}),'PASSED')
  assert.equal(classifyCheck({exitCode:2}),'COMMAND_FAILED')
  assert.equal(classifyCheck({exitCode:0,errorCode:'ETIMEDOUT'}),'TIMED_OUT')
  assert.equal(classifyCheck({exitCode:null,signal:'SIGKILL'}),'TIMED_OUT')
  assert.equal(classifyCheck({exitCode:null,errorCode:'ENOENT'}),'ENVIRONMENT_ERROR')
  assert.equal(classifyCheck({exitCode:0,changedPaths:['reports/doc-consistency.md']}),'GENERATED_ARTIFACTS')
  assert.equal(classifyCheck({exitCode:0,bound:false}),'UNBOUND_OUTPUT')
  const f={...fixture(),repoChecks:true}
  f.checks.push({id:'lint',status:'PASS',outcome:'PASSED',exitCode:0,candidate},{id:'typecheck',status:'FAIL',outcome:'TIMED_OUT',exitCode:null},
    {id:'test-fast',status:'FAIL',outcome:'ENVIRONMENT_ERROR',exitCode:null},{id:'governance-audit',status:'PASS',outcome:'PASSED',exitCode:0,candidate},
    {id:'validate-docs',status:'FAIL',outcome:'GENERATED_ARTIFACTS',exitCode:0})
  const r=summarizeQualification({...f,finalClean:false})
  assert.deepEqual(r.reasons,['WORKTREE_NOT_CLEAN','CHECK_TIMED_OUT','ENVIRONMENT_FAILURE','GENERATED_ARTIFACTS_CHANGED'])
  assert.deepEqual(r.outcomes.TIMED_OUT,['typecheck'])
  assert.equal(r.localExecution,'FAIL')
  assert.equal(r.qualification,'NOT_PROVEN')
})
test('a status that contradicts its outcome is rejected, and generated artifacts run last',()=>{
  const f={...fixture()};f.checks[0]={...f.checks[0],outcome:'TIMED_OUT'}
  assert.throws(()=>summarizeQualification(f),/contradicts/)
  assert.equal(REPO_CHECKS.at(-1),'validate-docs')
})
test('a timed-out check ends its whole process tree, not only the direct child',async()=>{
  const {runBounded}=await import('./context-qualification.mjs')
  const started=Date.now()
  const result=await runBounded('/bin/sh',['-c','sleep 30 & echo $! ; wait'],process.cwd(),500)
  assert.equal(result.error?.code,'ETIMEDOUT')
  assert.ok(Date.now()-started<10000)
  const grandchild=Number(result.stdout.toString().trim())
  assert.ok(Number.isInteger(grandchild)&&grandchild>0)
  await new Promise(resolve=>setTimeout(resolve,200))
  assert.throws(()=>process.kill(grandchild,0))
})
