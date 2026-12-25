import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { describe, it } from 'node:test'
import { readFileSync } from 'node:fs'
import { retainedNextCleanupDecision, retainedProfileStop, retainedQualificationAdmission, validateRetainedProfileResults } from './run-ue-retained-proof-qualification.mjs'

const phases = JSON.parse(readFileSync(new URL('../../apps/union-eyes/e2e/helpers/served-phase-manifest.json', import.meta.url))).phases
const report = profile => ({ config: { configFile: '/owned/playwright.proof-recovery-enabled.config.ts', retries: 0 }, stats: { expected: 4, unexpected: 0, flaky: 0, skipped: 0 }, suites: [{ title: 'authorized-recovery.spec.ts', suites: [], specs: phases['proof-recovery-enabled-' + profile].assertions.map(assertion => ({ file: assertion.file, title: assertion.titlePath[0], tests: [{
  projectName: 'enabled-' + profile, status: 'expected', expectedStatus: 'passed', results: [{ status: 'passed', retry: 0 }],
}] })) }] })
describe('retained original programme evidence boundaries (no native execution)', () => {
  it('refuses local/unowned execution before creating any owned resources', () => {
    for (const env of [{}, { GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: 'foreign/nzila-os', RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_OS: 'Linux' }])
      assert.throws(() => retainedQualificationAdmission(env))
  })
  it('keeps every folder its hosted job writes out of the source tree it must find clean', () => {
    const workflow = readFileSync(new URL('../../.github/workflows/ue-native-postgres.yml', import.meta.url), 'utf8')
    const job = workflow.slice(workflow.indexOf('\n  retained-proof-recovery:'))
    const folders = [...new Set(job.match(/artifacts\/ue-[a-z0-9-]+/g))]
    assert.ok(folders.length >= 3)
    for (const folder of folders)
      execFileSync('git', ['check-ignore', '--quiet', folder + '/result.json'], { cwd: new URL('../../', import.meta.url) })
  })
  it('requires every distinct profile to have four actually passed, non-retried raw results', () => {
    for (const profile of ['desktop', 'tablet', 'mobile']) validateRetainedProfileResults(report(profile), profile)
    for (const mutation of [
      value => { value.stats.skipped = 1 }, value => { value.stats.flaky = 1 }, value => { value.stats.unexpected = 1 },
      value => { value.suites[0].specs[0].title = 'unrelated smoke test' }, value => { value.suites[0].specs[0].file = 'other.spec.ts' }, value => { value.suites[0].specs.pop() }, value => { value.suites[0].specs[0].tests[0].results[0].retry = 1 },
      value => { value.suites[0].specs[0].tests[0].results[0].status = 'skipped' },
      value => { value.suites[0].specs[0].tests[0].projectName = 'enabled-mobile' },
      value => { value.suites[0].specs[0].tests[0].results.push({ status: 'passed', retry: 1 }) },
    ]) {
      const malformed = report('desktop'); mutation(malformed)
      assert.throws(() => validateRetainedProfileResults(malformed, 'desktop'))
    }
  })
  it('says where a stopped profile stopped, and never repeats a message', () => {
    const stopped = report('desktop'), [failing] = stopped.suites[0].specs
    failing.tests[0].results[0] = { status: 'failed', retry: 0, error: { message: 'member@example.invalid and postgresql://private', location: { file: '/owned/e2e/authorized-recovery.spec.ts', line: 61 } } }
    const error = Error('postgresql://private'); error.stack = 'Error: postgresql://private\n at profileChild (file:///owned/tooling/scripts/run-ue-retained-proof-qualification.mjs:233:5)'
    const stop = retainedProfileStop({ profile: 'desktop', stage: 'served-phase', error, report: stopped })
    assert.deepEqual(stop, { schema: 'ue.retained-profile-stop.v1', profile: 'desktop', stage: 'served-phase', at: 'run-ue-retained-proof-qualification.mjs:233',
      scenarios: [{ title: failing.title, status: 'failed', at: 'authorized-recovery.spec.ts:61' }] })
    assert.doesNotMatch(JSON.stringify(stop), /private|example/)
    assert.deepEqual(retainedProfileStop({ profile: 'mobile', stage: 'prepare-manifest', error: 'refused' }).scenarios, [])
  })
})

describe('retained Next ownership and descendant cleanup source contracts',()=>{
  const expected={candidate:'a'.repeat(40),port:3013,executable:'/owned/node',node:'/owned/node',next:'/owned/next',app:'/owned/app'}
  const record={candidate:expected.candidate,pid:1234,origin:'http://127.0.0.1:3013',startedTicks:'123456',executable:expected.executable}
  const actual={pid:1234,startedTicks:'123456',group:1234,executable:'/owned/node',cwd:'/owned/app',command:['/owned/node','/owned/next','start','--hostname','127.0.0.1','--port','3013']}
  it('permits only an exact current leader or positively empty group',()=>{
    assert.equal(retainedNextCleanupDecision(record,expected,actual,[1234]),'SIGNAL_OWNED_LEADER')
    assert.equal(retainedNextCleanupDecision(record,expected,{...actual,command:['next-server (v16.2.1)']},[1234,1235]),'SIGNAL_OWNED_LEADER')
    assert.equal(retainedNextCleanupDecision(record,expected,null,[]),'EMPTY')
  })
  it('refuses vanished leaders with surviving descendants and incomplete group observations',()=>{
    assert.throws(()=>retainedNextCleanupDecision(record,expected,null,[1235]),/DESCENDANTS_REMAIN_DATABASE_PRESERVED/)
    assert.throws(()=>retainedNextCleanupDecision(record,expected,actual,[]),/GROUP_OBSERVATION_REQUIRED/)
  })
  it('refuses reused PIDs, foreign executable/cwd/group and altered launch arguments before any signal',()=>{
    for(const change of [{startedTicks:'999999'},{pid:1235},{executable:'/foreign/node'},{cwd:'/foreign/app'},{group:7777},{command:['/owned/node','/owned/next','start','--port','9999']}])
      assert.throws(()=>retainedNextCleanupDecision(record,expected,{...actual,...change},[1234]))
  })
  it('refuses foreign candidate, origin, malformed PID and unbound executable records',()=>{
    for(const change of [{candidate:'b'.repeat(40)},{origin:'http://127.0.0.1:3014'},{pid:1},{startedTicks:'NaN'},{executable:'/foreign/node'}])
      assert.throws(()=>retainedNextCleanupDecision({...record,...change},expected,actual,[1234]))
  })
})
