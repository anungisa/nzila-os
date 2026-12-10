#!/usr/bin/env node
import {execFileSync, spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync, realpathSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve, dirname, basename} from 'node:path'
import {randomUUID} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {REQUIRED_CHECKS, REPO_CHECKS, TEST_DENOMINATORS, classifyCheck, summarizeQualification, reconcileGenerated, parseTapSummary, denominatorProven} from './context-qualification-core.mjs'
const scripts='tooling/scripts/'
const suites=['inventory','plan','drift','contracts','assurance','retrieve','cache','structure','knowledge','handoff','qualification']
const digest=b=>createHash('sha256').update(b).digest('hex')
const git=(cwd,args)=>execFileSync('git',args,{cwd,encoding:'utf8',maxBuffer:128*1024*1024})
const head=cwd=>git(cwd,['rev-parse','--verify','HEAD^{commit}']).trim()
const status=cwd=>git(cwd,['status','--porcelain=v1','-z','--untracked-files=all'])
const clean=cwd=>status(cwd).length===0
// `git status -z` records are "XY path"; a rename or copy carries its origin as the next NUL-separated field, never as a record.
export function parsePorcelainZ(output){
  const fields=output.split('\0'),records=[]
  for(let i=0;i<fields.length;i++){
    const entry=fields[i];if(!entry)continue
    if(entry.length<4||entry[2]!==' ')throw Error('Unparseable git status record')
    const xy=entry.slice(0,2),record={xy,path:entry.slice(3),origin:null}
    if(/[RC]/.test(xy)){record.origin=fields[++i]??'';if(!record.origin)throw Error('Rename or copy record without origin')}
    records.push(record)
  }
  return records
}
// A rename's origin disappeared from the worktree, so it is reported as its own change rather than silently dropped.
const changedRecords=cwd=>{const out=[];for(const r of parsePorcelainZ(status(cwd))){out.push({path:r.path,tracked:r.xy!=='??'});if(r.origin&&r.xy.includes('R'))out.push({path:r.origin,tracked:true})}
  return [...new Map(out.map(r=>[r.path,r])).values()]}
// Ignored source is invisible to `git status`: a broad rule (`parts/` once hid a committed-intent API route) lets every local gate
// pass on a tree the candidate does not contain. Collapsed ignored directories are expanded unless they are known build or tool output.
const ARTIFACT_DIRS=new Set(['node_modules','.turbo','.next','dist','build','out','coverage','test-results','playwright-report','.pnpm-store','__pycache__','.venv','venv','.pytest_cache','.mypy_cache','.ruff_cache','.cache','storybook-static','.vercel','.ue-runtime'])
// Fail closed: every ignored file outside known tool output counts, whatever its extension (JSON, YAML, SQL, workflow and
// configuration files steer checks as much as code does). Only local-only state that is never candidate input is exempt.
const LOCAL_ONLY_DIRS=new Set(['.idea','.vscode','.DS_Store'])
const LOCAL_ONLY_FILES=[/^\.env(\..*)?$/,/^\.DS_Store$/,/\.log$/,/\.tsbuildinfo$/,/^\.eslintcache$/,/^next-env\.d\.ts$/,/^nzila-icm-qualification\.lock$/]
export function isIgnoredSourcePath(path){
  const segments=path.split('/').filter(Boolean)
  if(segments.some(s=>ARTIFACT_DIRS.has(s)||LOCAL_ONLY_DIRS.has(s)))return false
  return !LOCAL_ONLY_FILES.some(rule=>rule.test(basename(path)))
}
export function ignoredSourceFiles(cwd){
  const list=args=>git(cwd,['ls-files','-z','--others','--ignored','--exclude-standard',...args]).split('\0').filter(Boolean)
  const found=[]
  for(const entry of list(['--directory'])){
    if(!entry.endsWith('/')){if(isIgnoredSourcePath(entry))found.push(entry);continue}
    if(entry.split('/').filter(Boolean).some(s=>ARTIFACT_DIRS.has(s)||LOCAL_ONLY_DIRS.has(s)))continue
    found.push(...list(['--',entry]).filter(isIgnoredSourcePath))
  }
  return [...new Set(found)].sort()
}
const changedPaths=cwd=>changedRecords(cwd).map(r=>r.path).sort()
// Every changed path with its identity at the candidate and in the worktree (null when absent).
export function worktreeChanges(cwd,candidate){
  return changedRecords(cwd).map(({path,tracked})=>{
    let before=null,after=null
    try{before=git(cwd,['rev-parse','--verify','--quiet',candidate+':'+path]).trim()||null}catch{}
    try{after=git(cwd,['hash-object','--',path]).trim()}catch{}
    return {path,tracked,before,after}
  }).sort((a,b)=>a.path.localeCompare(b.path))
}
// A repository check may legitimately take longer than the default on a whole monorepo; the bound is recorded, never silently raised.
export function checkTimeoutMs(repoChecks,env=process.env){
  const fallback=repoChecks?600000:180000,raw=env.NZILA_ICM_CHECK_TIMEOUT_MS
  if(raw===undefined||raw==='')return fallback
  const value=Number(raw)
  if(!Number.isSafeInteger(value)||value<60000||value>7200000)throw Error('NZILA_ICM_CHECK_TIMEOUT_MS must be 60000 to 7200000')
  return value
}
// Runs one command in its own process group, so a timeout ends the whole tree (package-manager wrappers, task runners, compilers),
// not only the direct child.
export function runBounded(command,args,cwd,timeout,env=process.env){
  return new Promise(resolve=>{
    const out=[],err=[];let timedOut=false,settled=false
    const child=spawn(command,args,{cwd,env,detached:true,stdio:['ignore','pipe','pipe']})
    child.stdout.on('data',chunk=>out.push(chunk));child.stderr.on('data',chunk=>err.push(chunk))
    const timer=setTimeout(()=>{timedOut=true;try{process.kill(-child.pid,'SIGKILL')}catch{}},timeout)
    const finish=(status,signal,error)=>{if(settled)return;settled=true;clearTimeout(timer)
      resolve({status,signal,error:timedOut?{code:'ETIMEDOUT'}:error,stdout:Buffer.concat(out),stderr:Buffer.concat(err)})}
    child.on('error',error=>finish(null,null,error))
    child.on('close',(status,signal)=>finish(status,signal,null))
  })
}
export async function qualify(cwd,{repoChecks=false,env=process.env,packageManager=['pnpm'],isolation=null,dependencies=null,denominators=TEST_DENOMINATORS}={}) {
  const root=git(cwd,['rev-parse','--show-toplevel']).trim()
  if(resolve(cwd)!==resolve(root))throw Error('Run from repository root')
  const candidate=head(root), initialClean=clean(root)
  if(!initialClean)throw Error('Clean candidate checkout required; preserve existing changes')
  const hiddenSource=ignoredSourceFiles(root)
  if(hiddenSource.length)throw Error('Ignored source files present; the candidate may not contain what local checks run on: '+hiddenSource.slice(0,20).join(', '))
  // One qualification owns the worktree at a time; restoration additionally re-verifies each path so a concurrent edit is never overwritten.
  const lock=join(git(root,['rev-parse','--absolute-git-dir']).trim(),'nzila-icm-qualification.lock'),owner=randomUUID()
  try{writeFileSync(lock,JSON.stringify({owner,pid:process.pid,candidate})+'\n',{flag:'wx',mode:0o600})}
  catch(error){if(error.code==='EEXIST')throw Error('Worktree is owned by another qualification ('+lock+')');throw error}
  try{return await qualifyOwned(root,candidate,initialClean,{repoChecks,env,packageManager,isolation,dependencies,denominators})}
  finally{try{if(JSON.parse(readFileSync(lock,'utf8')).owner===owner)rmSync(lock)}catch{}}
}
async function qualifyOwned(root,candidate,initialClean,{repoChecks,env,packageManager,isolation,dependencies,denominators}){
  const admittedIgnored=new Set(ignoredSourceFiles(root))
  // A runner started under node:test would make a nested `node --test` stream its results to that parent instead of printing
  // the TAP summary the denominator is read from.
  env={...env};delete env.NODE_TEST_CONTEXT
  const evidenceDir=mkdtempSync(join(tmpdir(),'nzila-icm-qualification-'))
  const node=process.execPath
  const timeout=checkTimeoutMs(repoChecks,env)
  const commands=[
    ['skills',node,[scripts+'check-agent-skills.mjs']],
    ['regression',node,['--test','--test-reporter=tap',...suites.map(s=>scripts+'context-'+s+'.test.mjs')]],
    ['assurance',node,[scripts+'context-assurance.mjs',candidate],true],
    ['structure',node,[scripts+'context-structure.mjs',candidate],true],
    ['knowledge',node,[scripts+'context-knowledge.mjs',candidate],true]
  ]
  const repoScripts={lint:'lint',typecheck:'typecheck','test-fast':'test:fast','governance-audit':'governance:audit','validate-docs':'validate:docs'}
  if(!Array.isArray(packageManager)||!packageManager.length||packageManager.some(p=>typeof p!=='string'||!p))throw Error('Invalid package manager command')
  if(repoChecks)commands.push(...REPO_CHECKS.map(id=>[id,packageManager[0],[...packageManager.slice(1),repoScripts[id]]]))
  if(commands.map(c=>c[0]).join(',')!==[...REQUIRED_CHECKS,...(repoChecks?REPO_CHECKS:[])].join(','))throw Error('Check registry mismatch')
  const checks=[]
  for(const [id,command,args,json] of commands){
    if(dependencies&&!dependencies.verified&&REPO_CHECKS.includes(id)){checks.push({id,status:'NOT_RUN',outcome:'NOT_RUN',reason:'DEPENDENCIES_NOT_VERIFIED'});continue}
    const ignoredNow=ignoredSourceFiles(root).some(p=>!admittedIgnored.has(p))
    if(head(root)!==candidate||!clean(root)||ignoredNow){checks.push({id,status:'NOT_RUN',outcome:'NOT_RUN',reason:'CANDIDATE_OR_WORKTREE_CHANGED'});continue}
    const start=Date.now(),result=await runBounded(command,args,root,timeout,env)
    const stdout=result.stdout,stderr=result.stderr
    writeFileSync(join(evidenceDir,id+'.stdout'),stdout,{mode:0o600})
    writeFileSync(join(evidenceDir,id+'.stderr'),stderr,{mode:0o600})
    let bound=true
    if(json&&result.status===0){try{const p=JSON.parse(stdout.toString('utf8'));bound=p.commit===candidate&&p.qualification==='NOT_PROVEN'&&p.authority==='discovery-only'}catch{bound=false}}
    const sameHead=head(root)===candidate,changes=sameHead?worktreeChanges(root,candidate):[]
    // Ignored files are invisible to git status: a check that introduces ignored source is rescanned here, not only at admission.
    const introducedIgnored=ignoredSourceFiles(root).filter(p=>!admittedIgnored.has(p)).map(path=>({path,tracked:false,ignored:true,before:null,after:null}))
    const {generated,unexpected:unexpectedTracked,rerunnable}=reconcileGenerated(id,changes)
    const unexpected=[...unexpectedTracked,...introducedIgnored],changed=[...changes,...introducedIgnored].map(c=>c.path)
    const denominator=denominators[id],counts=denominator?parseTapSummary(stdout.toString('utf8')):null
    const counted=!denominator||denominatorProven(counts,denominator.minimum)
    const outcome=sameHead?classifyCheck({exitCode:result.status,errorCode:result.error?.code??null,signal:result.signal??null,bound,changedPaths:changed,unexpectedPaths:unexpected.map(c=>c.path),counted}):'COMMAND_FAILED'
    let reconciliation=null
    // Declared generated outputs only: keep the regenerated copies as private evidence, test a cheap generator for a fixed point,
    // then restore the candidate's copies so the independent checks after it still run on the exact clean candidate. The check
    // keeps its GENERATED_ARTIFACTS outcome: the candidate's committed outputs are stale and need regeneration and revalidation.
    if(outcome==='GENERATED_ARTIFACTS'&&!unexpected.length){
      for(const change of generated){const target=join(evidenceDir,'generated',change.path);mkdirSync(dirname(target),{recursive:true,mode:0o700});writeFileSync(target,readFileSync(join(root,change.path)),{mode:0o600})}
      let fixedPoint='NOT_EVALUATED',expected=new Map(generated.map(c=>[c.path,c.after]))
      if(rerunnable){
        const again=await runBounded(command,args,root,timeout,env),repeat=new Map(worktreeChanges(root,candidate).map(c=>[c.path,c.after]))
        fixedPoint=again.status===0&&generated.every(c=>repeat.get(c.path)===c.after)&&repeat.size===generated.length?'STABLE':'UNSTABLE'
        expected=repeat
      }
      // Compare-and-restore: only the exact declared outputs last observed are restored; anything else changed means another writer.
      const current=new Map(worktreeChanges(root,candidate).map(c=>[c.path,c.after])),declared=new Set(generated.map(c=>c.path))
      const unchanged=head(root)===candidate&&current.size===expected.size&&[...current].every(([path,after])=>declared.has(path)&&expected.get(path)===after)
      if(unchanged)git(root,['checkout',candidate,'--',...generated.map(c=>c.path)])
      reconciliation={generated:generated.map(({path,before,after,generator})=>({path,before,after,generator})),fixedPoint,restored:unchanged&&clean(root),
        restoreRefused:unchanged?null:'WORKTREE_CHANGED_OUTSIDE_CHECK',
        effect:'Candidate committed outputs differ from their generator; regenerate, commit and revalidate the new candidate.'}
    }
    checks.push({id,candidate,command,args,exitCode:result.status,signal:result.signal??null,errorCode:result.error?.code??null,timeoutMs:timeout,durationMs:Date.now()-start,
      stdoutSha256:digest(stdout),stderrSha256:digest(stderr),bound,
      testDenominator:denominator?{format:denominator.format,minimum:denominator.minimum,counts,proven:counted}:null,changedPaths:changed,unexpectedChanges:unexpected,reconciliation,outcome,status:outcome==='PASSED'?'PASS':'FAIL'})
  }
  const summary=summarizeQualification({candidate,finalHead:head(root),initialClean,finalClean:clean(root),checks,repoChecks})
  // A run in a shared worktree is protected only by the cooperative lock; it can never report a local pass.
  if(!isolation&&summary.localExecution==='PASS'){summary.localExecution='INCOMPLETE';summary.reasons.push('NOT_ISOLATED')}
  const report={schemaVersion:2,...summary,isolation:isolation??{mode:'IN_PLACE_COOPERATIVE_LOCK'},dependencies,checks}
  writeFileSync(join(evidenceDir,'report.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600})
  return {report,evidenceDir}
}
/**
 * CR-16: qualification in a disposable, independently owned checkout. The candidate commit is cloned into a fresh private
 * directory no agent, editor or ordinary git command is working in; its HEAD and tree are verified against the source
 * repository's candidate before anything runs; dependencies for repository checks are installed from the committed lockfile
 * inside it; and it is removed afterwards. The source worktree may be dirty: only the committed candidate is qualified.
 */
export async function qualifyIsolated(cwd,{candidate:requested=null,repoChecks=false,env=process.env,packageManager=['pnpm'],install=null,keepCheckout=false,denominators=TEST_DENOMINATORS}={}){
  const source=git(cwd,['rev-parse','--show-toplevel']).trim()
  const candidate=git(source,['rev-parse','--verify',(requested??'HEAD')+'^{commit}']).trim()
  const tree=git(source,['rev-parse','--verify',candidate+'^{tree}']).trim()
  const base=realpathSync(mkdtempSync(join(tmpdir(),'nzila-icm-checkout-'))),checkout=join(base,'candidate')
  try{
    // --shared reads immutable, content-addressed objects from the source; refs, index and worktree are private to this run.
    git(base,['clone','--quiet','--shared','--no-checkout','--',source,checkout])
    git(checkout,['checkout','--quiet','--detach',candidate])
    const provenance={mode:'DISPOSABLE_CHECKOUT',sourceRepository:source,candidate,tree,
      checkoutHead:head(checkout),checkoutTree:git(checkout,['rev-parse','HEAD^{tree}']).trim(),sourceWorktreeClean:clean(source)}
    if(provenance.checkoutHead!==candidate||provenance.checkoutTree!==tree)throw Error('Disposable checkout does not match the candidate')
    let dependencies=null
    if(repoChecks){
      const lockfile=join(checkout,'pnpm-lock.yaml')
      let lockfileSha256=null;try{lockfileSha256=digest(readFileSync(lockfile))}catch{}
      const [cmd,...args]=install??[...packageManager,'install','--frozen-lockfile','--prefer-offline']
      const result=await runBounded(cmd,args,checkout,checkTimeoutMs(true,env),env)
      dependencies={command:[cmd,...args],lockfileSha256,exitCode:result.status,errorCode:result.error?.code??null,
        stderrSha256:digest(result.stderr),verified:result.status===0&&!result.error&&clean(checkout)}
    }
    const out=await qualify(checkout,{repoChecks,env,packageManager,isolation:provenance,dependencies,denominators})
    return {...out,checkout:keepCheckout?checkout:null}
  }finally{if(!keepCheckout)rmSync(base,{recursive:true,force:true})}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const usage='Usage: node tooling/scripts/context-qualification.mjs [--repo-checks] [--candidate <sha>] [--keep-checkout] | [--repo-checks] --in-place'
    const argv=process.argv.slice(2),flags=new Set(),options={}
    for(let i=0;i<argv.length;i++){
      const a=argv[i]
      if(a==='--candidate'){if(!/^[0-9a-f]{7,40}$/.test(argv[i+1]??'')||'candidate' in options)throw Error(usage);options.candidate=argv[++i];continue}
      if(!['--repo-checks','--in-place','--keep-checkout'].includes(a)||flags.has(a))throw Error(usage);flags.add(a)
    }
    if(flags.has('--in-place')&&(flags.has('--keep-checkout')||'candidate' in options))throw Error(usage)
    options.repoChecks=flags.has('--repo-checks');options.keepCheckout=flags.has('--keep-checkout')
    const {report,evidenceDir}=flags.has('--in-place')?await qualify(process.cwd(),{repoChecks:options.repoChecks}):await qualifyIsolated(process.cwd(),options)
    console.log(JSON.stringify({candidate:report.candidate,isolation:report.isolation.mode,localExecution:report.localExecution,qualification:report.qualification,missing:report.missing,failed:report.failed,reasons:report.reasons,outcomes:report.outcomes,privateEvidenceDirectory:evidenceDir},null,2))
    if(report.localExecution!=='PASS')process.exitCode=2
  }catch(error){console.error('Qualification execution failed: '+error.message);process.exitCode=1}
}
