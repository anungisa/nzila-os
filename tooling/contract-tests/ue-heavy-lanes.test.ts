/** Every heavy Union Eyes test file runs in a pull-request workflow, or is on a reviewed not-run list (tooling/ci/ue-heavy-lanes.mjs). */
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { assign, assignRepository, checkResults, globsOf, NOT_RUN } from '../ci/ue-heavy-lanes.mjs'

const ROOT = resolve(__dirname, '../..')
const LANE = '.github/workflows/ue-full-regression.yml'
const lane = 'on:\n  pull_request:\njobs:\n  heavy:\n    steps:\n      - run: node ue-heavy-lanes.mjs --files\n'
const base = { heavy: ['scripts/heavy/**/*.test.ts', '**/*postgres.test.ts'], dedicated: {}, notRun: {} }

describe('heavy test lanes', () => {
  it('assigns every heavy file of the repository', () => {
    const { selected, lanes, problems } = assignRepository(ROOT)
    expect(problems).toEqual([])
    expect(selected.length).toBeGreaterThan(200)
    expect(Object.values(lanes).flat().sort()).toEqual([...selected].sort())
    expect(lanes.notRun).toEqual(Object.keys(NOT_RUN))
  })

  it('sends an unnamed file to the lane, and reports it when the lane does not exist', () => {
    const tests = ['scripts/heavy/new.test.ts', 'lib/ordinary.test.ts']
    expect(assign({ ...base, tests, workflows: { [LANE]: lane } })).toMatchObject({ selected: ['scripts/heavy/new.test.ts'], lanes: { lane: ['scripts/heavy/new.test.ts'] }, problems: [] })
    expect(assign({ ...base, tests, workflows: {} }).problems).toEqual([`${LANE} does not run the heavy lane`])
  })

  it('counts a name only when a pull request starts the workflow and the name is not in a comment', () => {
    const tests = ['scripts/heavy/a.test.ts']
    const named = 'on:\n  pull_request:\njobs:\n  a:\n    run: vitest run scripts/heavy/a.test.ts\n'
    expect(assign({ ...base, tests, workflows: { 'x.yml': named } }).lanes.named).toEqual(tests)
    expect(assign({ ...base, tests, workflows: { 'x.yml': named.replace('  pull_request:', '  schedule:') } }).lanes.named).toEqual([])
    expect(assign({ ...base, tests, workflows: { 'x.yml': named.replace('    run:', '    # run:') } }).lanes.named).toEqual([])
  })

  it('refuses a stale or unexplained not-run entry, and a native file without a native workflow', () => {
    const tests = ['db/__tests__/a.postgres.test.ts', 'scripts/heavy/a.test.ts']
    const { problems } = assign({ ...base, tests, notRun: { 'scripts/heavy/a.test.ts': 'slow', 'scripts/heavy/gone.test.ts': 'This file needs a database that does not exist.' }, workflows: { [LANE]: lane } })
    expect(problems).toEqual([
      'db/__tests__/a.postgres.test.ts: no pull-request workflow runs vitest.native.config.ts',
      'scripts/heavy/a.test.ts: the not-run list gives no reason',
      'scripts/heavy/gone.test.ts: listed, but it is not a heavy test file any more',
    ])
  })

  it('fails on a missing file, a failure and a skip that nobody reviewed', () => {
    const suite = (file: string, status: string) => ({ name: `/r/apps/union-eyes/${file}`, status: status === 'failed' ? 'failed' : 'passed', assertionResults: [{ fullName: 'case', status }] })
    expect(checkResults({ success: true, testResults: [suite('a.test.ts', 'passed')] }, ['a.test.ts'], {})).toEqual([])
    expect(checkResults({ success: true, testResults: [] }, ['a.test.ts'], {})).toEqual(['a.test.ts: no result'])
    expect(checkResults({ success: true, testResults: [suite('a.test.ts', 'pending')] }, ['a.test.ts'], {})).toEqual(['a.test.ts > case: did not run, and the skip is not reviewed'])
    expect(checkResults({ success: true, testResults: [suite('a.test.ts', 'pending')] }, ['a.test.ts'], { 'a.test.ts > case': 'reviewed' })).toEqual([])
    expect(checkResults({ success: true, testResults: [suite('a.test.ts', 'passed')] }, ['a.test.ts'], { 'a.test.ts > case': 'reviewed' })).toEqual(['a.test.ts > case: listed as a reviewed skip, but it was not skipped'])
    expect(checkResults({ success: false, testResults: [suite('a.test.ts', 'failed')] }, ['a.test.ts'], {})).toHaveLength(3)
  })

  it('reads the list from the vitest configuration', () => {
    expect(globsOf('export const heavyTests = [\n  "a/*.test.ts", // why\n  "b.test.ts",\n];', 'heavyTests')).toEqual(['a/*.test.ts', 'b.test.ts'])
    expect(() => globsOf('', 'heavyTests')).toThrow(/heavyTests/)
  })
})
