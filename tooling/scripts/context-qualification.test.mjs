import test from 'node:test'
import assert from 'node:assert/strict'
import {REQUIRED_CHECKS, REPO_CHECKS, classifyCheck, summarizeQualification} from './context-qualification-core.mjs'
const FIXTURE_FLOOR={regression:{format:'tap',minimum:11}}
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
  assert.equal(classifyCheck({exitCode:0,changedPaths:['reports/doc-consistency.md'],unexpectedPaths:[]}),'GENERATED_ARTIFACTS')
  // Without a reconciliation, every change is unexplained.
  assert.equal(classifyCheck({exitCode:0,changedPaths:['reports/doc-consistency.md']}),'UNEXPECTED_MUTATION')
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
test('qualify runs every check end to end in a synthetic repository and classifies a check that rewrites tracked files',async()=>{
  const {mkdtempSync,mkdirSync,writeFileSync,rmSync,realpathSync}=await import('node:fs')
  const {tmpdir}=await import('node:os')
  const {join}=await import('node:path')
  const {execFileSync}=await import('node:child_process')
  const {qualifyIsolated:qualify}=await import('./context-qualification.mjs')
  const root=realpathSync(mkdtempSync(join(tmpdir(),'nzila-qualify-')))
  try{
    const g=(...a)=>execFileSync('git',a,{cwd:root,encoding:'utf8'})
    g('init','-q');g('config','user.email','qualify@example.test');g('config','user.name','Qualify Fixture')
    mkdirSync(join(root,'tooling/scripts'),{recursive:true})
    const bound='const c=process.argv[2];console.log(JSON.stringify({commit:c,qualification:"NOT_PROVEN",authority:"discovery-only"}))'
    writeFileSync(join(root,'tooling/scripts/check-agent-skills.mjs'),'process.exit(0)\n')
    for(const s of ['inventory','plan','drift','contracts','assurance','retrieve','cache','structure','knowledge','handoff','qualification'])
      writeFileSync(join(root,`tooling/scripts/context-${s}.test.mjs`),"import test from 'node:test';test('ok',()=>{})\n")
    writeFileSync(join(root,'tooling/scripts/context-assurance.mjs'),bound+'\n')
    writeFileSync(join(root,'tooling/scripts/context-structure.mjs'),bound+'\n')
    writeFileSync(join(root,'tooling/scripts/context-knowledge.mjs'),bound+'\n')
    writeFileSync(join(root,'report.md'),'original\n')
    g('add','-A');g('commit','-qm','fixture')
    const passed=await qualify(root,{denominators:FIXTURE_FLOOR})
    assert.equal(passed.report.localExecution,'PASS');assert.equal(passed.report.isolation.mode,'DISPOSABLE_CHECKOUT')
    assert.deepEqual(passed.report.checks.map(c=>c.outcome),['PASSED','PASSED','PASSED','PASSED','PASSED'])
    assert.deepEqual(passed.report.checks.find(c=>c.id==='regression').testDenominator.counts,{tests:11,pass:11,fail:0,cancelled:0,skipped:0,todo:0})
    // The last discovery check rewrites a tracked report it does not declare: an unexplained mutation, never a pass.
    writeFileSync(join(root,'tooling/scripts/context-knowledge.mjs'),"import {writeFileSync} from 'node:fs';writeFileSync('report.md','rewritten\\n');"+bound+'\n')
    g('commit','-qam','rewrite')
    const generated=await qualify(root,{denominators:FIXTURE_FLOOR})
    const knowledge=generated.report.checks.find(c=>c.id==='knowledge')
    assert.equal(knowledge.outcome,'UNEXPECTED_MUTATION')
    assert.deepEqual(knowledge.changedPaths,['report.md'])
    assert.deepEqual(knowledge.unexpectedChanges.map(c=>c.path),['report.md'])
    assert.equal(knowledge.reconciliation,null)
    assert.ok(generated.report.reasons.includes('UNEXPECTED_WORKTREE_MUTATION'))
    assert.equal(generated.report.qualification,'NOT_PROVEN')
    rmSync(generated.evidenceDir,{recursive:true,force:true});rmSync(passed.evidenceDir,{recursive:true,force:true})
  }finally{rmSync(root,{recursive:true,force:true})}
})

test('a check\'s own declared outputs are reconciled; any other worktree change is an unexpected mutation that stops the run',async()=>{
  const {reconcileGenerated,GENERATED_ARTIFACTS}=await import('./context-qualification-core.mjs')
  const change=(path,extra={})=>({path,tracked:true,before:'1'.repeat(40),after:'2'.repeat(40),...extra})
  const fast=reconcileGenerated('test-fast',[change('artifacts/ue-v2-local-vault-accepted.json'),change('artifacts/ue-v2-production-key-authority-absent.json')])
  assert.equal(fast.generated.length,2);assert.deepEqual(fast.unexpected,[]);assert.equal(fast.rerunnable,false);assert.match(fast.generated[0].generator,/bootstrap-v2/)
  // Another check's outputs, untracked files, deletions and source edits are never explained away.
  for(const [check,c] of [['lint',change('artifacts/ue-v2-local-vault-accepted.json')],['test-fast',change('artifacts/other.json')],['test-fast',change('artifacts/ue-v2-new.json',{tracked:false})],
    ['test-fast',change('artifacts/ue-v2-local-vault-accepted.json',{after:null})],['validate-docs',change('apps/union-eyes/lib/reality/capability-registry.ts')],['governance-audit',change('reports/../package.json')]])
    assert.deepEqual(reconcileGenerated(check,[c]).generated,[],check+' '+c.path)
  assert.equal(reconcileGenerated('validate-docs',[change('reports/doc-consistency.md')]).rerunnable,true)
  assert.equal(reconcileGenerated('governance-audit',[change('docs/ops/release-governance/release-governance-audit.md'),change('reports/repo-excellence-audit.json')]).generated.length,2)
  assert.equal(classifyCheck({exitCode:0,changedPaths:['a.ts'],unexpectedPaths:['a.ts']}),'UNEXPECTED_MUTATION')
  assert.equal(classifyCheck({exitCode:1,changedPaths:['a.ts'],unexpectedPaths:['a.ts']}),'UNEXPECTED_MUTATION')
  assert.equal(classifyCheck({exitCode:0,changedPaths:['reports/doc-consistency.md'],unexpectedPaths:[]}),'GENERATED_ARTIFACTS')
  const f={...fixture(),repoChecks:true}
  f.checks.push(...REPO_CHECKS.map(id=>id==='test-fast'?{id,status:'FAIL',outcome:'UNEXPECTED_MUTATION',exitCode:0}:{id,status:'PASS',outcome:'PASSED',exitCode:0,candidate}))
  assert.deepEqual(summarizeQualification(f).reasons,['UNEXPECTED_WORKTREE_MUTATION']);assert.ok(GENERATED_ARTIFACTS.every(g=>REPO_CHECKS.includes(g.check)))
})

test('worktree changes carry the candidate and worktree identity of every path',async()=>{
  const {worktreeChanges}=await import('./context-qualification.mjs')
  const {mkdtempSync,writeFileSync,rmSync,mkdirSync}=await import('node:fs'),{tmpdir}=await import('node:os'),{join}=await import('node:path'),{execFileSync}=await import('node:child_process')
  const root=mkdtempSync(join(tmpdir(),'nzila-qual-'));const git=(...a)=>execFileSync('git',a,{cwd:root,encoding:'utf8'}).trim()
  try{
    git('init','-q');mkdirSync(join(root,'reports'));writeFileSync(join(root,'reports/doc-consistency.md'),'v1');git('add','.');git('-c','user.name=f','-c','user.email=f@example.invalid','commit','-qm','c')
    const candidate=git('rev-parse','HEAD'),before=git('rev-parse','HEAD:reports/doc-consistency.md')
    writeFileSync(join(root,'reports/doc-consistency.md'),'v2');writeFileSync(join(root,'new.txt'),'x')
    const changes=worktreeChanges(root,candidate)
    assert.deepEqual(changes.map(c=>[c.path,c.tracked,c.before===before]),[['new.txt',false,false],['reports/doc-consistency.md',true,true]])
    assert.equal(changes[1].after,git('hash-object','reports/doc-consistency.md'));assert.notEqual(changes[1].after,before)
  }finally{rmSync(root,{recursive:true,force:true})}
})

test('declared generated outputs are kept as evidence, tested for a fixed point and restored, so later checks run on the exact candidate',async()=>{
  const {mkdtempSync,mkdirSync,writeFileSync,rmSync,realpathSync,readFileSync,existsSync}=await import('node:fs'),{tmpdir}=await import('node:os'),{join}=await import('node:path'),{execFileSync}=await import('node:child_process')
  const {qualify}=await import('./context-qualification.mjs')
  const root=realpathSync(mkdtempSync(join(tmpdir(),'nzila-reconcile-')))
  try{
    const g=(...a)=>execFileSync('git',a,{cwd:root,encoding:'utf8'})
    g('init','-q');g('config','user.email','qualify@example.test');g('config','user.name','Qualify Fixture')
    mkdirSync(join(root,'tooling/scripts'),{recursive:true});mkdirSync(join(root,'artifacts'));mkdirSync(join(root,'reports'))
    const bound='const c=process.argv[2];console.log(JSON.stringify({commit:c,qualification:"NOT_PROVEN",authority:"discovery-only"}))'
    writeFileSync(join(root,'tooling/scripts/check-agent-skills.mjs'),'process.exit(0)\n')
    for(const s of ['inventory','plan','drift','contracts','assurance','retrieve','cache','structure','knowledge','handoff','qualification'])writeFileSync(join(root,`tooling/scripts/context-${s}.test.mjs`),"import test from 'node:test';test('ok',()=>{})\n")
    for(const s of ['assurance','structure','knowledge'])writeFileSync(join(root,`tooling/scripts/context-${s}.mjs`),bound+'\n')
    writeFileSync(join(root,'artifacts/ue-v2-local-vault-accepted.json'),'{"stale":true}\n');writeFileSync(join(root,'reports/doc-consistency.md'),'old\n')
    const write=(path,text)=>`node -e "require('fs').writeFileSync('${path}','${text}')"`
    writeFileSync(join(root,'package.json'),JSON.stringify({name:'fixture',private:true,scripts:{lint:'node -e 0',typecheck:'node -e 0','test:fast':write('artifacts/ue-v2-local-vault-accepted.json','{}'),'governance:audit':'node -e 0','validate:docs':write('reports/doc-consistency.md','current')}}))
    g('add','-A');g('commit','-qm','fixture');const candidate=g('rev-parse','HEAD').trim()
    // A package-manager stand-in outside the repository that runs the named package.json script, so no host tool is assumed.
    const shim=join(mkdtempSync(join(tmpdir(),'nzila-pm-')),'pm.mjs')
    writeFileSync(shim,"import {execSync} from 'node:child_process';import {readFileSync} from 'node:fs';execSync(JSON.parse(readFileSync('package.json','utf8')).scripts[process.argv[2]],{stdio:'inherit'})\n")
    const {report,evidenceDir}=await qualify(root,{denominators:FIXTURE_FLOOR,repoChecks:true,packageManager:[process.execPath,shim]})
    const byId=Object.fromEntries(report.checks.map(c=>[c.id,c]))
    assert.equal(byId['test-fast'].outcome,'GENERATED_ARTIFACTS');assert.equal(byId['test-fast'].reconciliation.fixedPoint,'NOT_EVALUATED');assert.equal(byId['test-fast'].reconciliation.restored,true)
    assert.equal(byId['test-fast'].reconciliation.generated[0].before,g('rev-parse',candidate+':artifacts/ue-v2-local-vault-accepted.json').trim())
    // The checks after the generator still ran, on the restored exact candidate.
    assert.equal(byId['governance-audit'].outcome,'PASSED');assert.equal(byId['validate-docs'].outcome,'GENERATED_ARTIFACTS');assert.equal(byId['validate-docs'].reconciliation.fixedPoint,'STABLE')
    assert.ok(existsSync(join(evidenceDir,'generated/artifacts/ue-v2-local-vault-accepted.json')));assert.equal(readFileSync(join(root,'artifacts/ue-v2-local-vault-accepted.json'),'utf8'),'{"stale":true}\n')
    assert.deepEqual(report.reasons,['GENERATED_ARTIFACTS_CHANGED']);assert.equal(report.localExecution,'FAIL');assert.equal(report.finalClean,true);assert.equal(g('status','--porcelain'),'')
    rmSync(evidenceDir,{recursive:true,force:true})
  }finally{rmSync(root,{recursive:true,force:true})}
})

test('rename and copy records keep their origin field instead of becoming phantom paths',async()=>{
  const {parsePorcelainZ}=await import('./context-qualification.mjs')
  assert.deepEqual(parsePorcelainZ('R  new name.ts\0old name.ts\0 M a.ts\0C  copy.ts\0src.ts\0?? n.txt\0'),[
    {xy:'R ',path:'new name.ts',origin:'old name.ts'},{xy:' M',path:'a.ts',origin:null},{xy:'C ',path:'copy.ts',origin:'src.ts'},{xy:'??',path:'n.txt',origin:null}])
  assert.throws(()=>parsePorcelainZ('R  new.ts\0'),/origin/)
})

test('ignored source refuses admission, a held worktree refuses a second qualification, and the injected environment reaches every check',async()=>{
  const {mkdtempSync,mkdirSync,writeFileSync,rmSync,realpathSync,readFileSync}=await import('node:fs'),{tmpdir}=await import('node:os'),{join}=await import('node:path'),{execFileSync}=await import('node:child_process')
  const {qualify,ignoredSourceFiles,isIgnoredSourcePath}=await import('./context-qualification.mjs')
  const root=realpathSync(mkdtempSync(join(tmpdir(),'nzila-own-')))
  try{
    const g=(...a)=>execFileSync('git',a,{cwd:root,encoding:'utf8'})
    g('init','-q');g('config','user.email','qualify@example.test');g('config','user.name','Qualify Fixture')
    mkdirSync(join(root,'tooling/scripts'),{recursive:true})
    const bound='const c=process.argv[2];console.log(JSON.stringify({commit:c,qualification:"NOT_PROVEN",authority:"discovery-only"}))'
    writeFileSync(join(root,'tooling/scripts/check-agent-skills.mjs'),"require('fs').writeFileSync(process.env.NZILA_ENV_PROBE,'seen')\n".replace("require('fs')","(await import('node:fs'))"))
    for(const s of ['inventory','plan','drift','contracts','assurance','retrieve','cache','structure','knowledge','handoff','qualification'])writeFileSync(join(root,`tooling/scripts/context-${s}.test.mjs`),"import test from 'node:test';test('ok',()=>{})\n")
    for(const s of ['assurance','structure','knowledge'])writeFileSync(join(root,`tooling/scripts/context-${s}.mjs`),bound+'\n')
    writeFileSync(join(root,'.gitignore'),'parts/\nnode_modules/\n');g('add','-A');g('commit','-qm','fixture')
    mkdirSync(join(root,'node_modules/x'),{recursive:true});writeFileSync(join(root,'node_modules/x/index.js'),'')
    assert.deepEqual(ignoredSourceFiles(root),[])
    mkdirSync(join(root,'app/api/parts/[n]'),{recursive:true});writeFileSync(join(root,'app/api/parts/[n]/route.ts'),'export {}\n')
    assert.deepEqual(ignoredSourceFiles(root),['app/api/parts/[n]/route.ts']);assert.equal(isIgnoredSourcePath('apps/web/.next/x.js'),false)
    await assert.rejects(qualify(root),/Ignored source files present.*parts\/\[n\]\/route\.ts/)
    rmSync(join(root,'app'),{recursive:true})
    const lock=join(root,'.git/nzila-icm-qualification.lock');writeFileSync(lock,'{"owner":"other"}\n')
    await assert.rejects(qualify(root),/owned by another qualification/);assert.equal(readFileSync(lock,'utf8'),'{"owner":"other"}\n');rmSync(lock)
    const probe=join(mkdtempSync(join(tmpdir(),'nzila-env-')),'probe')
    const {report,evidenceDir}=await qualify(root,{denominators:FIXTURE_FLOOR,env:{...process.env,NZILA_ENV_PROBE:probe}})
    assert.equal(report.checks[0].outcome,'PASSED');assert.equal(readFileSync(probe,'utf8'),'seen')
    // The cooperative lock is a safeguard, not isolation: an in-place run can never report a local pass.
    assert.equal(report.localExecution,'INCOMPLETE');assert.ok(report.reasons.includes('NOT_ISOLATED'));assert.equal(report.isolation.mode,'IN_PLACE_COOPERATIVE_LOCK')
    assert.throws(()=>readFileSync(lock),/ENOENT/)
    rmSync(evidenceDir,{recursive:true,force:true})
  }finally{rmSync(root,{recursive:true,force:true})}
})

test('declared outputs are not restored when anything else changed the worktree in the meantime',async()=>{
  const {mkdtempSync,mkdirSync,writeFileSync,rmSync,realpathSync,readFileSync}=await import('node:fs'),{tmpdir}=await import('node:os'),{join}=await import('node:path'),{execFileSync}=await import('node:child_process')
  const {qualify}=await import('./context-qualification.mjs')
  const root=realpathSync(mkdtempSync(join(tmpdir(),'nzila-cas-')))
  try{
    const g=(...a)=>execFileSync('git',a,{cwd:root,encoding:'utf8'})
    g('init','-q');g('config','user.email','qualify@example.test');g('config','user.name','Qualify Fixture')
    mkdirSync(join(root,'tooling/scripts'),{recursive:true});mkdirSync(join(root,'reports'))
    const bound='const c=process.argv[2];console.log(JSON.stringify({commit:c,qualification:"NOT_PROVEN",authority:"discovery-only"}))'
    writeFileSync(join(root,'tooling/scripts/check-agent-skills.mjs'),'process.exit(0)\n')
    for(const s of ['inventory','plan','drift','contracts','assurance','retrieve','cache','structure','knowledge','handoff','qualification'])writeFileSync(join(root,`tooling/scripts/context-${s}.test.mjs`),"import test from 'node:test';test('ok',()=>{})\n")
    for(const s of ['assurance','structure','knowledge'])writeFileSync(join(root,`tooling/scripts/context-${s}.mjs`),bound+'\n')
    // The second (fixed-point) run also writes an undeclared file: a stand-in for a concurrent writer.
    writeFileSync(join(root,'docs.mjs'),"import {writeFileSync,existsSync,mkdirSync} from 'node:fs';writeFileSync('reports/doc-consistency.md','current');if(existsSync('.cache/ran'))writeFileSync('stray.txt','concurrent');else{mkdirSync('.cache',{recursive:true});writeFileSync('.cache/ran','')}\n")
    writeFileSync(join(root,'.gitignore'),'.cache/\n');writeFileSync(join(root,'reports/doc-consistency.md'),'old\n')
    writeFileSync(join(root,'package.json'),JSON.stringify({scripts:{lint:'node -e 0',typecheck:'node -e 0','test:fast':'node -e 0','governance:audit':'node -e 0','validate:docs':'node docs.mjs'}}))
    g('add','-A');g('commit','-qm','fixture')
    const shim=join(mkdtempSync(join(tmpdir(),'nzila-pm-')),'pm.mjs')
    writeFileSync(shim,"import {execSync} from 'node:child_process';import {readFileSync} from 'node:fs';execSync(JSON.parse(readFileSync('package.json','utf8')).scripts[process.argv[2]],{stdio:'inherit'})\n")
    const {report,evidenceDir}=await qualify(root,{denominators:FIXTURE_FLOOR,repoChecks:true,packageManager:[process.execPath,shim]})
    const docs=report.checks.find(c=>c.id==='validate-docs')
    assert.equal(docs.reconciliation.restored,false);assert.equal(docs.reconciliation.restoreRefused,'WORKTREE_CHANGED_OUTSIDE_CHECK')
    assert.equal(readFileSync(join(root,'reports/doc-consistency.md'),'utf8'),'current');assert.equal(readFileSync(join(root,'stray.txt'),'utf8'),'concurrent')
    assert.notEqual(report.localExecution,'PASS')
    rmSync(evidenceDir,{recursive:true,force:true})
  }finally{rmSync(root,{recursive:true,force:true})}
})

const fixtureRepo=async(prefix,extra=()=>{})=>{
  const {mkdtempSync,mkdirSync,writeFileSync,realpathSync}=await import('node:fs'),{tmpdir}=await import('node:os'),{join}=await import('node:path'),{execFileSync}=await import('node:child_process')
  const root=realpathSync(mkdtempSync(join(tmpdir(),prefix))),g=(...a)=>execFileSync('git',a,{cwd:root,encoding:'utf8'})
  g('init','-q');g('config','user.email','qualify@example.test');g('config','user.name','Qualify Fixture')
  mkdirSync(join(root,'tooling/scripts'),{recursive:true})
  const bound='const c=process.argv[2];console.log(JSON.stringify({commit:c,qualification:"NOT_PROVEN",authority:"discovery-only"}))'
  writeFileSync(join(root,'tooling/scripts/check-agent-skills.mjs'),'process.exit(0)\n')
  for(const s of ['inventory','plan','drift','contracts','assurance','retrieve','cache','structure','knowledge','handoff','qualification'])writeFileSync(join(root,`tooling/scripts/context-${s}.test.mjs`),"import test from 'node:test';test('ok',()=>{})\n")
  for(const s of ['assurance','structure','knowledge'])writeFileSync(join(root,`tooling/scripts/context-${s}.mjs`),bound+'\n')
  extra(root,join,writeFileSync,mkdirSync);g('add','-A');g('commit','-qm','fixture')
  return {root,g}
}
test('CR-16: the default run qualifies the committed candidate in a verified disposable checkout, untouched by the source worktree',async()=>{
  const {rmSync,writeFileSync,existsSync}=await import('node:fs'),{join}=await import('node:path')
  const {qualifyIsolated}=await import('./context-qualification.mjs')
  const {root,g}=await fixtureRepo('nzila-iso-')
  try{
    // Another agent's uncommitted edit in the source worktree would fail the suite; the disposable checkout never sees it.
    writeFileSync(join(root,'tooling/scripts/context-plan.test.mjs'),"import test from 'node:test';test('edited',()=>{throw Error('uncommitted')})\n")
    const {report,evidenceDir}=await qualifyIsolated(root,{denominators:FIXTURE_FLOOR,keepCheckout:false})
    assert.equal(report.localExecution,'PASS')
    assert.equal(report.isolation.candidate,g('rev-parse','HEAD').trim());assert.equal(report.isolation.checkoutTree,g('rev-parse','HEAD^{tree}').trim())
    assert.equal(report.isolation.sourceWorktreeClean,false);assert.equal(report.isolation.checkoutHead,report.candidate)
    assert.ok(!existsSync(join(evidenceDir,'..','candidate')))
    rmSync(evidenceDir,{recursive:true,force:true})
  }finally{rmSync(root,{recursive:true,force:true})}
})
test('CR-16: an ignored file of any type introduced during a check is caught by the per-check rescan',async()=>{
  const {rmSync}=await import('node:fs'),{qualifyIsolated,isIgnoredSourcePath}=await import('./context-qualification.mjs')
  for(const p of ['config/local.yaml','deploy/values.json','db/seed.sql','.github/workflows/x.yml','Dockerfile'])assert.equal(isIgnoredSourcePath(p),true,p)
  for(const p of ['.env.local','node_modules/a/b.json','.turbo/x.json','apps/a/.next/x.json','x/.vscode/settings.json','debug.log','tsconfig.tsbuildinfo'])assert.equal(isIgnoredSourcePath(p),false,p)
  const bound='const c=process.argv[2];console.log(JSON.stringify({commit:c,qualification:"NOT_PROVEN",authority:"discovery-only"}))'
  const {root}=await fixtureRepo('nzila-ign-',(r,join,write)=>{write(join(r,'.gitignore'),'config/\n')
    write(join(r,'tooling/scripts/context-structure.mjs'),"import {mkdirSync,writeFileSync} from 'node:fs';mkdirSync('config',{recursive:true});writeFileSync('config/override.json','{}');"+bound+'\n')})
  try{
    const {report,evidenceDir}=await qualifyIsolated(root,{denominators:FIXTURE_FLOOR})
    const structure=report.checks.find(c=>c.id==='structure')
    assert.equal(structure.outcome,'UNEXPECTED_MUTATION');assert.deepEqual(structure.unexpectedChanges.map(c=>[c.path,c.ignored]),[['config/override.json',true]])
    assert.equal(report.checks.find(c=>c.id==='knowledge').outcome,'NOT_RUN');assert.notEqual(report.localExecution,'PASS')
    rmSync(evidenceDir,{recursive:true,force:true})
  }finally{rmSync(root,{recursive:true,force:true})}
})
test('CR-16: a regression pass needs a complete executed-test denominator at or above its floor',async()=>{
  const {parseTapSummary,denominatorProven,classifyCheck}=await import('./context-qualification-core.mjs')
  const tap=(tests,pass,skipped=0)=>`# tests ${tests}\n# suites 0\n# pass ${pass}\n# fail 0\n# cancelled 0\n# skipped ${skipped}\n# todo 0\n`
  assert.equal(denominatorProven(parseTapSummary(tap(84,84)),84),true)
  assert.equal(denominatorProven(parseTapSummary(tap(83,83)),84),false,'a dropped suite lowers the count below the floor')
  assert.equal(denominatorProven(parseTapSummary(tap(85,84,1)),84),false,'a skipped test is not an executed pass')
  assert.equal(parseTapSummary('all good\n'),null);assert.equal(denominatorProven(null,1),false)
  assert.equal(classifyCheck({exitCode:0,counted:false}),'TEST_COUNT_UNPROVEN')
  const {rmSync}=await import('node:fs'),{qualifyIsolated}=await import('./context-qualification.mjs')
  const {root}=await fixtureRepo('nzila-den-')
  try{
    const {report,evidenceDir}=await qualifyIsolated(root,{denominators:{regression:{format:'tap',minimum:12}}})
    const regression=report.checks.find(c=>c.id==='regression')
    assert.equal(regression.outcome,'TEST_COUNT_UNPROVEN');assert.equal(regression.testDenominator.counts.tests,11)
    assert.ok(report.reasons.includes('TEST_DENOMINATOR_NOT_PROVEN'));assert.notEqual(report.localExecution,'PASS')
    rmSync(evidenceDir,{recursive:true,force:true})
  }finally{rmSync(root,{recursive:true,force:true})}
})
test('CR-16: repository checks do not run on unverified dependencies',async()=>{
  const {rmSync}=await import('node:fs'),{qualifyIsolated}=await import('./context-qualification.mjs')
  const {root}=await fixtureRepo('nzila-dep-',(r,join,write)=>write(join(r,'pnpm-lock.yaml'),'lockfileVersion: 9.0\n'))
  try{
    const {report,evidenceDir}=await qualifyIsolated(root,{denominators:FIXTURE_FLOOR,repoChecks:true,install:[process.execPath,'-e','process.exit(3)']})
    assert.equal(report.dependencies.verified,false);assert.equal(report.dependencies.exitCode,3);assert.match(report.dependencies.lockfileSha256,/^[a-f0-9]{64}$/)
    for(const id of REPO_CHECKS)assert.equal(report.checks.find(c=>c.id===id).reason,'DEPENDENCIES_NOT_VERIFIED')
    assert.equal(report.localExecution,'INCOMPLETE')
    rmSync(evidenceDir,{recursive:true,force:true})
  }finally{rmSync(root,{recursive:true,force:true})}
})
