/** The Union Eyes coverage check measures app, lib and db, and fails when a total falls or was never measured (tooling/ci/ue-coverage-baseline.mjs). */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { compare, FOLDERS, isServedSource, measure, METRICS } from '../ci/ue-coverage-baseline.mjs'

const ROOT = resolve(__dirname, '../..')
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8')
const entry = (covered: number, total: number) => ({ lines: { covered, total }, branches: { covered, total } })
const summary = (covered: number) => ({ total: entry(1, 1), ...Object.fromEntries(FOLDERS.map((folder) => [`/w/apps/union-eyes/${folder}/a.ts`, entry(covered, 100)])) })
const sourceFiles = ['app/a.ts', 'lib/a.ts', 'db/a.ts']
const baseline = (value: number | null) => ({ source: { run: '1', commit: 'a'.repeat(40) }, totals: Object.fromEntries(FOLDERS.map((folder) => [folder, { lines: value, branches: value }])) })

describe('Union Eyes coverage baseline', () => {
  it('measures the whole served source in the configuration and compares it in CI', () => {
    expect(read('apps/union-eyes/vitest.config.ts')).toContain('include: ["app/**/*.{ts,tsx}", "lib/**/*.{ts,tsx}", "db/**/*.ts"]')
    const step = read('.github/workflows/ci.yml').match(/- name: Compare Union Eyes coverage with the committed baseline\n.*\n.*/)?.[0] ?? ''
    expect(step).toContain("matrix.lane == 'union-eyes'")
    expect(step).toContain('run: node tooling/ci/ue-coverage-baseline.mjs')
    const committed = JSON.parse(read('apps/union-eyes/coverage-baseline.json')) as { totals: Record<string, Record<string, unknown>> }
    expect(Object.keys(committed.totals)).toEqual(FOLDERS)
    for (const folder of FOLDERS) expect(Object.keys(committed.totals[folder]!)).toEqual(METRICS)
  })

  it('accepts a total at the baseline and suggests a higher one', () => {
    expect(compare({ measured: measure(summary(50)), baseline: baseline(50), sourceFiles })).toEqual({ problems: [], raise: [] })
    expect(compare({ measured: measure(summary(60)), baseline: baseline(50), sourceFiles }).raise).toHaveLength(6)
  })

  it('fails on a fall, an unmeasured baseline and a report that leaves source out', () => {
    expect(compare({ measured: measure(summary(49)), baseline: baseline(50), sourceFiles }).problems).toHaveLength(6)
    expect(compare({ measured: measure(summary(50)), baseline: baseline(null), sourceFiles }).problems).toEqual([expect.stringContaining('no measured value')])
    expect(compare({ measured: measure(summary(50)), baseline: { ...baseline(50), source: { run: null, commit: null } }, sourceFiles }).problems).toEqual([expect.stringContaining('does not name the run')])
    expect(compare({ measured: measure(summary(50)), baseline: baseline(50), sourceFiles: [...sourceFiles, 'app/b.ts'] }).problems).toEqual(['app: the report has 1 of 2 source files'])
  })

  it('counts served source only', () => {
    expect(['app/page.tsx', 'lib/a.ts', 'db/a.ts'].every(isServedSource)).toBe(true)
    expect(['app/a.test.ts', 'lib/__tests__/kit.ts', 'db/types.d.ts', 'scripts/a.ts', 'app/a.css'].some(isServedSource)).toBe(false)
  })
})
