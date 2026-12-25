import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { decide, QUALIFICATION_WORKFLOWS } from '../ci/ue-acceptance-authority.mjs'

const ROOT = path.resolve(__dirname, '../..')
const HEAD = 'a'.repeat(40)
const FILES = Object.keys(QUALIFICATION_WORKFLOWS)
const run = (file: string, over: Partial<{ head_sha: string; run_number: number; status: string; conclusion: string | null }> = {}) => ({
  path: `.github/workflows/${file}`, head_sha: HEAD, run_number: 1, status: 'completed', conclusion: 'success', ...over,
})
const all = () => FILES.map((file) => run(file))
const source = ['apps/union-eyes/lib/a.ts']

describe('Union Eyes acceptance authority', () => {
  it('names the workflows of the Step 2 list, and every one exists and starts on pull requests', () => {
    const order = readFileSync(path.join(ROOT, 'docs/union-eyes/step2/UE_STEP2_EXECUTION_ORDER.md'), 'utf8')
    const listed = /Required workflows are ([^.]+)\./.exec(order)![1].replace(/ and (?=[^,]*$)/, ', ').split(', ')
    expect(Object.values(QUALIFICATION_WORKFLOWS).sort()).toEqual(listed.sort())
    for (const file of FILES) {
      const workflow = path.join(ROOT, '.github/workflows', file)
      expect(existsSync(workflow), file).toBe(true)
      expect(readFileSync(workflow, 'utf8'), file).toContain('pull_request:')
    }
  })

  it('passes a product change only when every listed workflow passed on that commit', () => {
    expect(decide({ changedPaths: source, headSha: HEAD, runs: all() }).state).toBe('success')
    for (const file of FILES) {
      for (const conclusion of ['failure', 'cancelled', 'skipped', 'timed_out', 'action_required', null]) {
        const runs = all().map((entry) => (entry.path.endsWith(`/${file}`) ? { ...entry, conclusion } : entry))
        expect(decide({ changedPaths: source, headSha: HEAD, runs }).state, `${file} ${conclusion}`).toBe('failure')
      }
    }
  })

  it('never takes a workflow that did not run, still runs, or ran on another commit for a pass', () => {
    for (const file of FILES.filter((name) => name !== 'security-design-review.yml')) {
      const others = all().filter((entry) => !entry.path.endsWith(`/${file}`))
      expect(decide({ changedPaths: source, headSha: HEAD, runs: others })).toMatchObject({ state: 'waiting', absent: [file] })
      expect(decide({ changedPaths: source, headSha: HEAD, runs: [...others, run(file, { status: 'in_progress', conclusion: null })] })).toMatchObject({ state: 'waiting', waiting: [file] })
      expect(decide({ changedPaths: source, headSha: HEAD, runs: [...others, run(file, { head_sha: 'b'.repeat(40) })] })).toMatchObject({ state: 'waiting', absent: [file] })
    }
  })

  it('judges the latest run of a workflow', () => {
    const file = 'ue-http-runtime.yml'
    const newer = (conclusion: string) => [...all(), run(file, { run_number: 2, conclusion })]
    expect(decide({ changedPaths: source, headSha: HEAD, runs: newer('failure') }).state).toBe('failure')
    const recovered = [...all().filter((entry) => !entry.path.endsWith(`/${file}`)), run(file, { run_number: 2 }), run(file, { conclusion: 'failure' })]
    expect(decide({ changedPaths: source, headSha: HEAD, runs: recovered }).state).toBe('success')
  })

  it('leaves unrelated work alone, and counts a product workflow that a shared package started', () => {
    const elsewhere = ['packages/db/src/index.ts', 'apps/union-eyes/README.md']
    expect(decide({ changedPaths: elsewhere, headSha: HEAD, runs: [run('ci.yml', { conclusion: 'failure' })] }).state).toBe('not_applicable')
    expect(decide({ changedPaths: elsewhere, headSha: HEAD, runs: [run('ue-security-regression.yml', { conclusion: 'failure' })] }).state).toBe('failure')
  })

  it('counts the security design review whenever it ran', () => {
    const others = all().filter((entry) => !entry.path.endsWith('/security-design-review.yml'))
    expect(decide({ changedPaths: source, headSha: HEAD, runs: others }).state).toBe('success')
    expect(decide({ changedPaths: source, headSha: HEAD, runs: [...others, run('security-design-review.yml', { conclusion: 'failure' })] }).state).toBe('failure')
  })
})
