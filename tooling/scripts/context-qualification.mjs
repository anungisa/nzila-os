#!/usr/bin/env node
import {execFileSync, spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdtempSync, writeFileSync, readFileSync, mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve, dirname} from 'node:path'
import {pathToFileURL} from 'node:url'
import {REQUIRED_CHECKS, REPO_CHECKS, classifyCheck, summarizeQualification, reconcileGenerated} from './context-qualification-core.mjs'
const scripts='tooling/scripts/'
const suites=['inventory','plan','drift','contracts','assurance','retrieve','cache','structure','knowledge','handoff','qualification']
const digest=b=>createHash('sha256').update(b).digest('hex')
const git=(cwd,args)=>execFileSync('git',args,{cwd,encoding:'utf8',maxBuffer:128*1024*1024})
const head=cwd=>git(cwd,['rev-parse','--verify','HEAD^{commit}']).trim()
const status=cwd=>git(cwd,['status','--porcelain=v1','-z','--untracked-files=all'])
const clean=cwd=>status(cwd).length===0
const changedPaths=cwd=>status(cwd).split('\0').filter(Boolean).map(entry=>entry.slice(3)).sort()
// Every changed path with its identity at the candidate and in the worktree (null when absent).
export function worktreeChanges(cwd,candidate){
  return status(cwd).split('\0').filter(Boolean).map(entry=>{
    const path=entry.slice(3),tracked=!entry.startsWith('??')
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
export function runBounded(command,args,cwd,timeout){
  return new Promise(resolve=>{
    const out=[],err=[];let timedOut=false,settled=false
    const child=spawn(command,args,{cwd,detached:true,stdio:['ignore','pipe','pipe']})
    child.stdout.on('data',chunk=>out.push(chunk));child.stderr.on('data',chunk=>err.push(chunk))
    const timer=setTimeout(()=>{timedOut=true;try{process.kill(-child.pid,'SIGKILL')}catch{}},timeout)
    const finish=(status,signal,error)=>{if(settled)return;settled=true;clearTimeout(timer)
      resolve({status,signal,error:timedOut?{code:'ETIMEDOUT'}:error,stdout:Buffer.concat(out),stderr:Buffer.concat(err)})}
    child.on('error',error=>finish(null,null,error))
    child.on('close',(status,signal)=>finish(status,signal,null))
  })
}
export async function qualify(cwd,{repoChecks=false,env=process.env,packageManager=['pnpm']}={}) {
  const root=git(cwd,['rev-parse','--show-toplevel']).trim()
  if(resolve(cwd)!==resolve(root))throw Error('Run from repository root')
  const candidate=head(root), initialClean=clean(root)
  if(!initialClean)throw Error('Clean candidate checkout required; preserve existing changes')
  const evidenceDir=mkdtempSync(join(tmpdir(),'nzila-icm-qualification-'))
  const node=process.execPath
  const timeout=checkTimeoutMs(repoChecks,env)
  const commands=[
    ['skills',node,[scripts+'check-agent-skills.mjs']],
    ['regression',node,['--test',...suites.map(s=>scripts+'context-'+s+'.test.mjs')]],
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
    if(head(root)!==candidate||!clean(root)){checks.push({id,status:'NOT_RUN',outcome:'NOT_RUN',reason:'CANDIDATE_OR_WORKTREE_CHANGED'});continue}
    const start=Date.now(),result=await runBounded(command,args,root,timeout)
    const stdout=result.stdout,stderr=result.stderr
    writeFileSync(join(evidenceDir,id+'.stdout'),stdout,{mode:0o600})
    writeFileSync(join(evidenceDir,id+'.stderr'),stderr,{mode:0o600})
    let bound=true
    if(json&&result.status===0){try{const p=JSON.parse(stdout.toString('utf8'));bound=p.commit===candidate&&p.qualification==='NOT_PROVEN'&&p.authority==='discovery-only'}catch{bound=false}}
    const sameHead=head(root)===candidate,changes=sameHead?worktreeChanges(root,candidate):[],changed=changes.map(c=>c.path)
    const {generated,unexpected,rerunnable}=reconcileGenerated(id,changes)
    const outcome=sameHead?classifyCheck({exitCode:result.status,errorCode:result.error?.code??null,signal:result.signal??null,bound,changedPaths:changed,unexpectedPaths:unexpected.map(c=>c.path)}):'COMMAND_FAILED'
    let reconciliation=null
    // Declared generated outputs only: keep the regenerated copies as private evidence, test a cheap generator for a fixed point,
    // then restore the candidate's copies so the independent checks after it still run on the exact clean candidate. The check
    // keeps its GENERATED_ARTIFACTS outcome: the candidate's committed outputs are stale and need regeneration and revalidation.
    if(outcome==='GENERATED_ARTIFACTS'&&!unexpected.length){
      for(const change of generated){const target=join(evidenceDir,'generated',change.path);mkdirSync(dirname(target),{recursive:true,mode:0o700});writeFileSync(target,readFileSync(join(root,change.path)),{mode:0o600})}
      let fixedPoint='NOT_EVALUATED'
      if(rerunnable){
        const again=await runBounded(command,args,root,timeout),repeat=new Map(worktreeChanges(root,candidate).map(c=>[c.path,c.after]))
        fixedPoint=again.status===0&&generated.every(c=>repeat.get(c.path)===c.after)&&repeat.size===generated.length?'STABLE':'UNSTABLE'
      }
      git(root,['checkout',candidate,'--',...generated.map(c=>c.path)])
      reconciliation={generated:generated.map(({path,before,after,generator})=>({path,before,after,generator})),fixedPoint,restored:clean(root),
        effect:'Candidate committed outputs differ from their generator; regenerate, commit and revalidate the new candidate.'}
    }
    checks.push({id,candidate,command,args,exitCode:result.status,signal:result.signal??null,errorCode:result.error?.code??null,timeoutMs:timeout,durationMs:Date.now()-start,
      stdoutSha256:digest(stdout),stderrSha256:digest(stderr),bound,changedPaths:changed,unexpectedChanges:unexpected,reconciliation,outcome,status:outcome==='PASSED'?'PASS':'FAIL'})
  }
  const report={schemaVersion:1,...summarizeQualification({candidate,finalHead:head(root),initialClean,finalClean:clean(root),checks,repoChecks}),checks}
  writeFileSync(join(evidenceDir,'report.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600})
  return {report,evidenceDir}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const args=process.argv.slice(2)
    if(args.length>1||(args.length===1&&args[0]!=='--repo-checks'))throw Error('Usage: node tooling/scripts/context-qualification.mjs [--repo-checks]')
    const {report,evidenceDir}=await qualify(process.cwd(),{repoChecks:args.includes('--repo-checks')})
    console.log(JSON.stringify({candidate:report.candidate,localExecution:report.localExecution,qualification:report.qualification,missing:report.missing,failed:report.failed,reasons:report.reasons,outcomes:report.outcomes,privateEvidenceDirectory:evidenceDir},null,2))
    if(report.localExecution!=='PASS')process.exitCode=2
  }catch(error){console.error('Qualification execution failed: '+error.message);process.exitCode=1}
}
