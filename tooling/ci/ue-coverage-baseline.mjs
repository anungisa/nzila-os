/**
 * Compares the measured coverage of apps/union-eyes (app, lib and db) with the committed baseline.
 *
 * It fails when the report leaves out part of the served source, when a total is below the baseline, and when the baseline holds no measured
 * value. In the last case it prints the values to commit. It never writes the baseline itself.
 *
 *   node tooling/ci/ue-coverage-baseline.mjs [coverage-summary.json]
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const FOLDERS = ['app', 'lib', 'db']
export const METRICS = ['lines', 'branches']
/** Percentage points a total may fall between two runs of the same source, because some tests race a clock. */
export const TOLERANCE = 0.1
/** Part of the served source files that the report must contain. A file without executable code may be absent. */
export const MINIMUM_SCOPE = 0.9

/** Served TypeScript of the three folders: no tests, mocks or declarations. */
export const isServedSource = (file) => /^(?:app|lib|db)\/.*\.tsx?$/.test(file) && !/\.test\.tsx?$|\.d\.ts$|(?:^|\/)__(?:tests|mocks)__\//.test(file)
  && !(file.startsWith('db/') && file.endsWith('.tsx'))

const percent = (covered, total) => (total ? Math.floor((covered / total) * 10_000) / 100 : 100)

export function measure(summary) {
  const totals = Object.fromEntries(FOLDERS.map((folder) => [folder, { files: 0, ...Object.fromEntries(METRICS.map((metric) => [metric, { covered: 0, total: 0 }])) }]))
  for (const [key, entry] of Object.entries(summary)) {
    const folder = key.replaceAll('\\', '/').match(/\/apps\/union-eyes\/(app|lib|db)\//)?.[1]
    if (!folder) continue
    totals[folder].files += 1
    for (const metric of METRICS) {
      totals[folder][metric].covered += entry[metric].covered
      totals[folder][metric].total += entry[metric].total
    }
  }
  return Object.fromEntries(FOLDERS.map((folder) => [folder, { files: totals[folder].files, ...Object.fromEntries(METRICS.map((metric) => [metric, percent(totals[folder][metric].covered, totals[folder][metric].total)])) }]))
}

export function compare({ measured, baseline, sourceFiles }) {
  const problems = []
  const raise = []
  let recorded = true
  for (const folder of FOLDERS) {
    const expected = sourceFiles.filter((file) => file.startsWith(`${folder}/`)).length
    if (measured[folder].files < expected * MINIMUM_SCOPE) problems.push(`${folder}: the report has ${measured[folder].files} of ${expected} source files`)
    for (const metric of METRICS) {
      const floor = baseline.totals?.[folder]?.[metric]
      const value = measured[folder][metric]
      if (typeof floor !== 'number') recorded = false
      else if (value < floor - TOLERANCE) problems.push(`${folder} ${metric}: ${value}% is below the baseline of ${floor}%`)
      else if (value >= floor + 1) raise.push(`${folder} ${metric}: ${value}%, baseline ${floor}%`)
    }
  }
  if (!recorded) problems.push('coverage-baseline.json holds no measured value for every total. Commit the totals of this run, with its run number and commit')
  else if (!baseline.source?.run || !/^[0-9a-f]{40}$/.test(baseline.source?.commit ?? '')) problems.push('coverage-baseline.json does not name the run and commit it was measured on')
  return { problems, raise }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const app = join(resolve(dirname(fileURLToPath(import.meta.url)), '../..'), 'apps/union-eyes')
  const report = process.argv[2] ?? join(app, 'coverage/coverage-summary.json')
  if (!existsSync(report)) {
    console.error(`No coverage report at ${report}`)
    process.exit(1)
  }
  const sourceFiles = execFileSync('git', ['ls-files', '--', 'app', 'lib', 'db'], { cwd: app, encoding: 'utf8' }).split('\n').filter(isServedSource)
  const measured = measure(JSON.parse(readFileSync(report, 'utf8')))
  const { problems, raise } = compare({ measured, baseline: JSON.parse(readFileSync(join(app, 'coverage-baseline.json'), 'utf8')), sourceFiles })
  const values = Object.fromEntries(FOLDERS.map((folder) => [folder, Object.fromEntries(METRICS.map((metric) => [metric, measured[folder][metric]]))]))
  console.log(`Measured totals: ${JSON.stringify(values)}`)
  for (const line of raise) console.log(`Raise the baseline: ${line}`)
  for (const problem of problems) console.error(problem)
  process.exitCode = problems.length ? 1 : 0
}
