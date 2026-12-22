import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { readFileSync } from 'node:fs'
import { retainedQualificationAdmission, validateRetainedProfileResults } from './run-ue-retained-proof-qualification.mjs'

const phases = JSON.parse(readFileSync(new URL('../../apps/union-eyes/e2e/helpers/served-phase-manifest.json', import.meta.url))).phases
const report = profile => ({ config: { configFile: '/owned/playwright.proof-recovery-enabled.config.ts', retries: 0 }, stats: { expected: 4, unexpected: 0, flaky: 0, skipped: 0 }, suites: [{ title: 'authorized-recovery.spec.ts', suites: [], specs: phases['proof-recovery-enabled-' + profile].assertions.map(assertion => ({ file: assertion.file, title: assertion.titlePath[0], tests: [{
  projectName: 'enabled-' + profile, status: 'expected', expectedStatus: 'passed', results: [{ status: 'passed', retry: 0 }],
}] })) }] })
describe('retained original programme evidence boundaries (no native execution)', () => {
  it('refuses local/unowned execution before creating any owned resources', () => {
    for (const env of [{}, { GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: 'foreign/nzila-os', RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_OS: 'Linux' }])
      assert.throws(() => retainedQualificationAdmission(env))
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
})
