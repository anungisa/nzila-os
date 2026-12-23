import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {describe,it,expect} from 'vitest'
import {STAKEHOLDER_ORDER} from '../../../e2e/helpers/role-fixtures'
import {stakeholderNavigationCase} from '../../../e2e/helpers/selected-runtime-contract'
import {evaluateServedPhaseAdmission,servedPhaseSelection} from '../../../e2e/helpers/served-phase-admission.mjs'
const manifestText=readFileSync(new URL('../../../e2e/helpers/served-phase-manifest.json',import.meta.url),'utf8')
const manifest=JSON.parse(manifestText),sourceSha='a'.repeat(40),resultsSha256='b'.repeat(64)
const manifestSha256=createHash('sha256').update(manifestText).digest('hex')
function fixture(phaseId='packet'){
 const phase=manifest.phases[phaseId]
 const receipt={kind:'UE-SERVED-PHASE-EXECUTION-V1',phaseId,sourceSha,manifestSha256,resultsSha256,selection:servedPhaseSelection(phase),environment:{},exitCode:0,execution:'EXECUTED',qualification:'SERVED_SOURCE_COHORT_ONLY',servedBuild:{app:'union-eyes',gitSha:sourceSha,artifactId:'measured-artifact'},databaseFingerprint:'actual-owned-fixture',runtimeBinding:{runtimeProfile:'default-off',databaseFingerprint:'actual-owned-fixture',servedBuild:{artifactId:'measured-artifact'}},runtimeBindingRevalidated:true,runtimeBindingFile:{sha256:'e'.repeat(64)},demoEvidenceCustody:{schema:'UE_UX05_ENCRYPTED_PHASE/1',status:'CAPTURED_EXECUTED_SOURCE_RECEIPTS',context:{candidateSha:sourceSha,phaseId,phaseExecutionRunId:'source-unit-run',databaseFingerprint:'actual-owned-fixture',runtimeBindingSha256:'e'.repeat(64),artifactIdentitySha256:createHash('sha256').update(JSON.stringify('measured-artifact')).digest('hex')},privateJoinSha256:'f'.repeat(64),failureCodes:[],files:['packet.enc']},diagnosticCustody:{schema:'UE_QUALIFIED_PRIVATE_EXECUTION/1',runId:'source-unit-run',rawDiagnosticsPrivate:true,reaped:true,reportSha256:resultsSha256}}
 const report={schema:'UE_QUALIFIED_PRIVATE_PLAYWRIGHT/1',mode:'EXECUTE',rawDiagnosticsPrivate:true,status:'passed',candidate:sourceSha,phaseId,runId:'source-unit-run',config:{configFile:'/candidate/'+phase.config},stats:{expected:phase.expectedInstances,unexpected:0,skipped:0,flaky:0},errors:[],suites:[{title:phase.files[0].split('/').at(-1),suites:[{title:phase.assertions[0].titlePath[0],specs:phase.assertions.map((row:{project:string;file:string;titlePath:string[]})=>({file:row.file,id:row.titlePath.at(-1),title:row.titlePath.at(-1),tests:[{projectName:row.project,repeatEachIndex:0,expectedStatus:'passed',status:'expected',results:[{status:'passed',retry:0}]}]}))}]}]}
 return {receipt,report,sourceSha,manifestText,manifestSha256,phaseId,resultsSha256}
}
describe('source-owned served phase admission',()=>{
 it('admits all six exact actual attempts without asserting programme acceptance',()=>expect(evaluateServedPhaseAdmission(fixture()).problems).toEqual([]))
 it('refuses desktop pass with mandatory mobile/tablet skipped',()=>{const f=fixture();f.report.suites[0].suites[0].specs[2].tests[0].results=[];f.report.stats.skipped=1;expect(evaluateServedPhaseAdmission(f).problems).toContain('mandatory instance skipped, retried, failed or unexecuted')})
 it.each([
  ['absent custody',(c:Record<string,unknown>)=>{delete c.schema}],
  ['uncaptured custody',(c:Record<string,unknown>)=>{c.status='CAPTURE_FAILED'}],
  ['another candidate',(c:Record<string,unknown>)=>{(c.context as Record<string,unknown>).candidateSha='c'.repeat(40)}],
  ['another execution',(c:Record<string,unknown>)=>{(c.context as Record<string,unknown>).phaseExecutionRunId='other-run'}],
  ['another database',(c:Record<string,unknown>)=>{(c.context as Record<string,unknown>).databaseFingerprint='other'}],
  ['another build',(c:Record<string,unknown>)=>{(c.context as Record<string,unknown>).artifactIdentitySha256='0'.repeat(64)}],
  ['a recorded capture failure',(c:Record<string,unknown>)=>{c.failureCodes=['LOSS']}],
  ['no sealed files',(c:Record<string,unknown>)=>{c.files=[]}],
 ] as const)('refuses demo evidence with %s',(_name,change)=>{const f=fixture();change(f.receipt.demoEvidenceCustody);expect(evaluateServedPhaseAdmission(f).problems).toEqual(['lossless encrypted demo evidence custody required'])})
 it('refuses mutable receipt project narrowing',()=>{const f=fixture();f.receipt.selection=['test','--project=desktop'];expect(evaluateServedPhaseAdmission(f).problems).toContain('source-owned invocation selection mismatch')})
 it('refuses discovery with no execution attempts',()=>{const f=fixture();for(const s of f.report.suites[0].suites[0].specs)s.tests[0].results=[];expect(evaluateServedPhaseAdmission(f).problems.length).toBeGreaterThan(0)})
 it('refuses duplicated locale observations in place of a mandatory instance',()=>{const f=fixture();f.report.suites[0].suites[0].specs[1]=f.report.suites[0].suites[0].specs[0];expect(evaluateServedPhaseAdmission(f).problems).toContain('duplicate reported instance')})
 it('refuses stale candidate and raw-report digests',()=>{const f=fixture();f.receipt.sourceSha='c'.repeat(40);f.receipt.resultsSha256='d'.repeat(64);expect(evaluateServedPhaseAdmission(f).problems).toEqual(expect.arrayContaining(['execution receipt candidate or phase mismatch','execution artifact digest mismatch']))})
 it('refuses a different config with the same test count',()=>{const f=fixture();f.report.config.configFile='/candidate/playwright.browser.config.ts';expect(evaluateServedPhaseAdmission(f).problems).toContain('reported configuration differs')})
 it('refuses retries even if their final attempt passed',()=>{const f=fixture();f.report.suites[0].suites[0].specs[0].tests[0].results.push({status:'passed',retry:1});expect(evaluateServedPhaseAdmission(f).problems.length).toBeGreaterThan(0)})
 it('refuses the same count and new IDs with the wrong locale assertion',()=>{const f=fixture();f.report.suites[0].suites[0].specs[1].title='fabricated EN-only observation';f.report.suites[0].suites[0].specs[1].id='unique-fabricated-id';expect(evaluateServedPhaseAdmission(f).problems).toContain('mandatory named assertion matrix mismatch')})
 it('refuses unknown/custom phases',()=>{const f=fixture();f.phaseId='custom';expect(evaluateServedPhaseAdmission(f).problems).toContain('unknown source-owned phase')})
 it('refuses an enabled server substituted for a default-off boundary journey',()=>{const f=fixture();f.receipt.runtimeBinding.runtimeProfile='proof-recovery-enabled';expect(evaluateServedPhaseAdmission(f).problems).toContain('measured server profile differs or was not revalidated')})
 it('refuses authentication fixture substitution across the actual measured database boundary',()=>{const f=fixture();f.receipt.databaseFingerprint='different-auth-fixture';expect(evaluateServedPhaseAdmission(f).problems).toContain('phase authentication fixture differs from measured runtime database')})
 it('refuses another same-source artifact identity substituted for the measured server',()=>{const f=fixture();f.receipt.servedBuild.artifactId='other-build';expect(evaluateServedPhaseAdmission(f).problems).toContain('phase served identity differs from measured build artifact')})
 it('refuses three ordinary persistence rereads without measured process restart lineage',()=>{expect(evaluateServedPhaseAdmission(fixture('restart-persistence')).problems).toEqual(['measured restart lineage required; ordinary reread is insufficient'])})
})

it('refuses an otherwise passing raw reporter artifact without private custody',()=>{const f=fixture();f.report.schema='raw-playwright';expect(evaluateServedPhaseAdmission(f).problems).toContain('closed private diagnostic custody required')})
it('declares the stakeholder journeys the canonical runtime actually runs, including both refusals',()=>{
 const declared=(manifest.phases['step1-runtime-general'].assertions as {titlePath:string[]}[]).filter(a=>a.titlePath[0].startsWith('landing and navigation by stakeholder')).map(a=>a.titlePath[1])
 const canonical=STAKEHOLDER_ORDER.map(role=>stakeholderNavigationCase(role,true))
 expect(declared).toEqual(canonical.map(journey=>journey.title));expect(canonical.filter(journey=>journey.refusal)).toHaveLength(2)
})
