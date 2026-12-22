/** Executable recipes for the remaining frozen demo source gaps. No rehearsal/certification status is changed.
 * Default discovery executes no test, hook, server, Docker, SQL or provider operation.
 * Run via: node --import tsx e2e/helpers/frozen-demo-source-recipes.ts --run-owned <scenario>
 * The operator supplies the already admitted owned canonical runtime and fresh private state directory. */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {servedPhaseSelection} from './served-phase-admission.mjs'
const app=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),repo=path.resolve(app,'../..')
const manifest=JSON.parse(readFileSync(path.join(app,'e2e/helpers/served-phase-manifest.json'),'utf8'))
type Step={kind:'served'|'component'|'native';files:string[];grep?:string;phaseId?:string}
export const FROZEN_DEMO_SOURCE_RECIPES:Record<'Demo-02'|'Demo-03'|'Demo-04'|'Demo-05'|'Demo-06'|'Demo-07'|'Demo-08'|'Demo-09'|'Demo-10',{purpose:string;requires:string;steps:Step[]}>= {
 'Demo-02':{purpose:'Actual metadata-only group triage, accepted independently approved exact-case routing mandate and primary steward assignment, two synthetic documentary consents, real ClamAV-scanned classified evidence and exact-byte readback, unrelated case/document refusal',requires:'Fresh owned canonical runtime with actual isolated Azurite and real pinned ClamAV. The ordinary synthetic UUID steward begins with no case authority. Synthetic documentary consent is not a real person’s consent, signature or institutional attestation; immutable external custody remains separate evidence',steps:[
  {kind:'served',phaseId:'demo-02',files:['e2e/runtime/24-frozen-group-evidence-demo.spec.ts']},
 ]},
 'Demo-03':{purpose:'Actual authorized exact transmittal, independent receipt, side-specific sourced documentary member transfer after real invitation/MFA onboarding, local authorized-case aggregate and other-branch refusal',requires:'Fresh owned runtime state; no fixture manipulation or prior packet rows. Invitation bearer custody stays private and attests no external delivery. Documentary allocation preserves originating cases and never changes account authority; genuine institutional transfer attestation remains separate',steps:[
  {kind:'served',phaseId:'packet',files:['e2e/runtime/17-packet-lifecycle-accessibility.spec.ts']},
  {kind:'native',files:['db/__tests__/member-lifecycle-facts.postgres.test.ts','db/__tests__/dashboard-reads.postgres.test.ts','db/__tests__/tenant-isolation-remediation.postgres.test.ts']},
 ]},
 'Demo-04':{purpose:'Actual internally scoped professional referral, independently reviewed/adopted synthetic policy and calendar, complete day trace, exact approved archive and independent recipient readback',requires:'Fresh owned runtime; external institutional/national referral attestation and privileged-content provider admission remain separate required evidence; no institutional adoption or delivery is asserted',steps:[
  {kind:'served',phaseId:'demo-04',files:['e2e/runtime/20-frozen-referral-demo.spec.ts']},
 ]},
 'Demo-06':{purpose:'Actual governed external identity import, ambiguous quarantine, independent-review refusal and retained documentary transfer/eligibility history',requires:'Fresh owned canonical production-build server; no imported identity confers account, case or office authority',steps:[
  {kind:'served',phaseId:'demo-06',files:['e2e/runtime/19-frozen-import-demos.spec.ts']},
 ]},
 'Demo-08':{purpose:'Actual confidential committee documentary appointment, draft result withheld as NOT_CERTIFIED, request-body grant refusal and no office conferred',requires:'Positive approved office succession uses the already retained authority-http A04/A05 source phase; genuine certified council-result/institutional authority remains separate required evidence. No verifiedBy row or external certification is fabricated',steps:[
  {kind:'served',phaseId:'demo-08',files:['e2e/runtime/21-frozen-governance-demo.spec.ts']},
 ]},
 'Demo-07':{purpose:'Actual tenant-bound declared batch, mapped read-only preview, invalid/foreign zero-write refusal, authorized persistence, sealed count/digest reconciliation and duplicate-free replay',requires:'Fresh owned canonical production-build server; synthetic zero-document batch makes no provider or migration acceptance claim',steps:[
  {kind:'served',phaseId:'demo-07',files:['e2e/runtime/19-frozen-import-demos.spec.ts']},
 ]},
 'Demo-05':{purpose:'Actual22-branch source publication under exact critical2 kernel policies, two independent current actors, immutable source-computed snapshots and national count bands; bulk case access refused',requires:'Owned canonical fixture seeds only declared synthetic organizations, memberships and primary intakes. Policies, independent votes and publications use actual supported HTTP; separate read-only PostgreSQL readback checks all22. No institutional attestation or cross-org table grant is created; actual rehearsal remains evidence-gated',steps:[
  {kind:'served',phaseId:'demo-05',files:['e2e/runtime/23-frozen-national-reporting-demo.spec.ts']},
 ]},
 'Demo-10':{purpose:'Actual live database/auth/catalog probes, audited controlled inbox receipt, low-severity incident lifecycle, independent purpose-specific support consent and revocation, and current-source signed executed owned restore evidence',requires:'Already executed guarded owned restore drill with independently trusted operator/key and current candidate/plan/producer bindings. Controlled inbox receipt does not attest external delivery or live monitor health; owned-local auth/application-query recovery does not attest managed production or served HTTP recovery. Genuine managed forward-upgrade/rollback receipts remain separate required evidence',steps:[
  {kind:'served',phaseId:'demo-10',files:['e2e/runtime/22-frozen-operations-demo.spec.ts']},
 ]},
 'Demo-09':{purpose:'One actual HTTP gate cohort plus current kernel revocation and unconfigured counsel verifier components',requires:'Successful Demo-03 served producer in the same fingerprint/candidate/state directory; authority closed by actual APIs',steps:[
  {kind:'served',phaseId:'negative-demo',files:['e2e/runtime/18-frozen-negative-demo.spec.ts']},
  {kind:'component',files:['db/__tests__/authority-kernel-revocation.pglite.test.ts']},
  {kind:'component',files:['db/__tests__/workaid-union-side.pglite.test.ts'],grep:'with no counsel verifier configured every counsel read fails closed'},
 ]},
}
export function frozenDemoSourceCommands(id:keyof typeof FROZEN_DEMO_SOURCE_RECIPES){
 return FROZEN_DEMO_SOURCE_RECIPES[id].steps.map(step=>step.kind==='served'
  ?{cwd:app,args:[path.join(repo,'node_modules/@playwright/test/cli.js'),...servedPhaseSelection(manifest.phases[step.phaseId??''])]}
  :step.kind==='native'?{cwd:app,args:[path.join(repo,'node_modules/vitest/vitest.mjs'),'run','--config','vitest.native.config.ts','--maxWorkers=1',...step.files]}
  :{cwd:app,args:[path.join(repo,'node_modules/vitest/vitest.mjs'),'run','--config','vitest.config.ts','--maxWorkers=1',...step.files,...(step.grep?['--testNamePattern',step.grep]:[])]})
}
async function main(){
 const[mode,id,...rest]=process.argv.slice(2)
 if(rest.length||!['--list','--run-owned'].includes(mode)||!(id in FROZEN_DEMO_SOURCE_RECIPES))throw Error('Use --list|--run-owned '+Object.keys(FROZEN_DEMO_SOURCE_RECIPES).join('|'))
 const scenario=id as keyof typeof FROZEN_DEMO_SOURCE_RECIPES,recipe=FROZEN_DEMO_SOURCE_RECIPES[scenario]
 for(const step of recipe.steps)for(const file of step.files)if(!existsSync(path.join(app,file)))throw Error('Existing source entrypoint missing: '+file)
 if(mode==='--list'){
  const environment:NodeJS.ProcessEnv={...process.env,NODE_OPTIONS:'--max-old-space-size=1536'}
  for(const name of Object.keys(environment))if(name.startsWith('PG')||name.startsWith('UE_NATIVE_')||['DATABASE_URL','SYSTEM_DATABASE_URL','AUTH_DATABASE_URL','AUTH_SYSTEM_DATABASE_URL','UE_AUTHORITY_COMBINED_URL','UE_CENSUS_URL','UE_AUTHORITY_PG_URL'].includes(name))delete environment[name]
  const discovery=frozenDemoSourceCommands(scenario).map((command,index)=>{
   const step=recipe.steps[index],args=step.kind==='served'?[...command.args,'--list']:[path.join(app,'e2e/helpers/frozen-demo-discovery.mjs'),JSON.stringify({config:step.kind==='native'?'vitest.native.config.ts':'vitest.config.ts',grep:step.grep,files:step.files})]
   const output=execFileSync(process.execPath,args,{cwd:command.cwd,env:environment,encoding:'utf8',maxBuffer:4*1024*1024})
   return{kind:step.kind,files:step.files,collected:step.kind==='served'?output:JSON.parse(output)}
  })
  process.stdout.write(JSON.stringify({scenario,...recipe,commands:frozenDemoSourceCommands(scenario),discovery,rehearsal:'NOT_REHEARSED',execution:'NOT_EXECUTED'},null,2)+'\n');return
 }
 if(process.env.QA_TEST_ENV!=='true'||process.env.UE_ENVIRONMENT!=='local'||process.env.UE_CANONICAL_BOOTSTRAP_V2!=='1'||!process.env.UE_RUNTIME_STATE_DIR||!path.isAbsolute(process.env.UE_RUNTIME_STATE_DIR))throw Error('Already admitted owned local canonical runtime and explicit private state directory required')
 const origin=new URL(process.env.PLAYWRIGHT_BASE_URL??'');if(origin.protocol!=='http:'||!['127.0.0.1','localhost'].includes(origin.hostname)||origin.username||origin.password)throw Error('Owned loopback HTTP runtime required')
 execFileSync('git',['diff','--exit-code','HEAD','--'],{cwd:repo,stdio:'pipe'})
 const candidate=execFileSync('git',['rev-parse','HEAD'],{cwd:repo,encoding:'utf8'}).trim()
 if(process.env.UE_RUNTIME_CANDIDATE_SHA&&process.env.UE_RUNTIME_CANDIDATE_SHA!==candidate)throw Error('Bound candidate differs from selected source')
 if(execFileSync('git',['ls-files','--others','--exclude-standard','--'],{cwd:repo,encoding:'utf8'}).trim())throw Error('Untracked source must be preserved in the selected candidate before rehearsal')
 if(recipe.steps.some(step=>step.kind==='native')){
  const template=process.env.UE_NATIVE_TEMPLATE_URL;if(!template)throw Error('Explicit already admitted UE_NATIVE_TEMPLATE_URL required')
  const selected=new URL(template);if(!['postgres:','postgresql:'].includes(selected.protocol)||!['127.0.0.1','localhost','[::1]'].includes(selected.hostname)||!selected.username||!selected.password||selected.search||selected.hash)throw Error('Owned canonical native template and per-file restricted credentials required')
 }
 for(const step of recipe.steps)for(const file of step.files)execFileSync('git',['ls-files','--error-unmatch','--','apps/union-eyes/'+file],{cwd:repo,stdio:'pipe'})
 let servedBuild:unknown=null
 if(recipe.steps.some(step=>step.kind==='served')){
  const response=await fetch(new URL('/api/version',origin),{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)})
  if(!response.ok)throw Error('Selected served build identity unavailable')
  const identity=await response.json() as Record<string,unknown>
  if(identity.app!=='union-eyes'||identity.gitSha!==candidate)throw Error('Served metadata does not name selected exact source candidate')
  servedBuild=identity
 }
 for(const[ordinal,command]of frozenDemoSourceCommands(scenario).entries()){
  const step=recipe.steps[ordinal],report=path.join(process.env.UE_RUNTIME_STATE_DIR,step.kind==='served'?`served-phase-${step.phaseId}.json`:`${scenario}-source-${ordinal}.json`)
  if(existsSync(report))throw Error('Preserve prior recipe evidence; select a fresh private evidence directory: '+report)
  const args=step.kind!=='served'?[...command.args,'--reporter=json','--outputFile='+report]:['--import','tsx',path.join(app,'e2e/helpers/run-served-phase.ts'),'--run-owned',step.phaseId??'']
  execFileSync(process.execPath,args,{cwd:command.cwd,stdio:'inherit',env:{...process.env,UE_RUNTIME_CANDIDATE_SHA:candidate,NODE_OPTIONS:'--max-old-space-size=1536',UE_RUNTIME_REPORT:report}})
  const receipt=JSON.parse(readFileSync(report,'utf8'))
  if(step.kind==='served')process.stdout.write(JSON.stringify({scenario,servedBuild,evidence:'source-owned named phase; checked build/runtime admission receipt required',report})+'\n')
  if(step.kind!=='served'&&(receipt.numFailedTests!==0||receipt.numPassedTests<1||(!step.grep&&receipt.numPendingTests!==0)))throw Error('Component recipe did not execute every selected obligation: '+report)
  if(step.kind==='served'&&(receipt.stats.unexpected!==0||receipt.stats.expected<1||receipt.stats.skipped!==0))throw Error('Served recipe did not execute every selected obligation: '+report)
 }

}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))void main().catch(error=>{process.stderr.write(String(error)+'\n');process.exitCode=1})
