import assert from 'node:assert/strict'
import { it } from 'node:test'
import { phaseFailureSummary } from './ue-phase-failure-summary.mjs'

const spec = (title, status, result, extra = {}) => ({ file: 'e2e/runtime/a.spec.ts', title,
  tests: [{ projectName: 'desktop', expectedStatus: 'passed', status, results: [{ status: result, errors: [{ message: 'PRIVATE-ERROR' }], stdout: ['PRIVATE-OUT'] }], ...extra }] })

it('names only what did not pass, and carries no error text or output', () => {
  const lines = phaseFailureSummary({ stats: { expected: 1, unexpected: 1, flaky: 0, skipped: 2 }, suites: [
    { suites: [{ specs: [spec('good', 'expected', 'passed'), spec('bad', 'unexpected', 'timedOut')] }] },
    { specs: [spec('declared', 'skipped', 'skipped', { expectedStatus: 'skipped' }), spec('never ran', 'skipped', 'skipped')] },
  ] })
  assert.deepEqual(lines, ['passed 1, failed 1, flaky 0, skipped 2',
    '[desktop] e2e/runtime/a.spec.ts › bad: unexpected/timedOut', '[desktop] e2e/runtime/a.spec.ts › never ran: skipped/skipped'])
  assert.ok(!lines.join().includes('PRIVATE'))
})
it('says when there is no report and bounds a long list', () => {
  assert.deepEqual(phaseFailureSummary(null), ['no report was produced'])
  const many = phaseFailureSummary({ suites: [{ specs: [1, 2, 3].map(n => spec('t' + n, 'unexpected', 'free text')) }] }, 2)
  assert.equal(many.length, 4); assert.equal(many.at(-1), 'and 1 more'); assert.match(many[1], /not-run$/)
})
it('says where our own test stopped, and nothing else from the error', () => {
  const failed = spec('bad', 'unexpected', 'failed')
  failed.tests[0].results[0].errors = [{ message: 'PRIVATE-ERROR', at: ['e2e/helpers/b.ts:12', '/home/person/PRIVATE.ts:3', 'e2e/runtime/a.spec.ts:40', 'PRIVATE'], timedOut: true }]
  const [, line] = phaseFailureSummary({ suites: [{ specs: [failed] }] })
  assert.equal(line, '[desktop] e2e/runtime/a.spec.ts › bad: unexpected/failed at e2e/helpers/b.ts:12 < e2e/runtime/a.spec.ts:40 (time ran out)')
})
