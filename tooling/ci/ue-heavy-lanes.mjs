/**
 * Every heavy Union Eyes test file has a lane.
 *
 * The ordinary suite leaves out the files matched by `heavyTests` in apps/union-eyes/vitest.shared.ts, because they start containers or child
 * processes. A file that no workflow then names would never run, and nothing would say so. This script gives each heavy file one of:
 *   native  - the native PostgreSQL workflow runs every db/__tests__/*.postgres.test.ts and *.native.test.ts file;
 *   command - a workflow runs it through a dedicated command (DEDICATED);
 *   named   - a pull-request workflow names the file;
 *   lane    - none of the above: the "UE Heavy Test Lane" job of ue-full-regression.yml runs it;
 *   not run - it is on NOT_RUN with a reason.
 * A new heavy file therefore lands in the lane by default. The lane fails when a file it should run is missing from the results, fails, or skips
 * a test that is not on REVIEWED_SKIPS.
 *
 *   node tooling/ci/ue-heavy-lanes.mjs                       print the assignment counts
 *   node tooling/ci/ue-heavy-lanes.mjs --files               print the files of the lane, relative to apps/union-eyes
 *   node tooling/ci/ue-heavy-lanes.mjs --results <file.json> check a vitest JSON report of the lane
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, matchesGlob, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const APP = 'apps/union-eyes/'
const LANE = '.github/workflows/ue-full-regression.yml'

/** Heavy files a workflow runs through a command that does not spell out the file name. `runs` must be in the workflow. */
export const DEDICATED = {
  'db/auth/__tests__/case-decision-concurrency.postgres.test.ts': { workflow: '.github/workflows/ue-bootstrap-v2-provenance.yml', runs: 'qualification:native-case-decisions' },
  // It reads the source plan, which that workflow regenerates first. Against the committed plan it reports tables without an owner.
  'scripts/__tests__/runtime-schema-authority-oracle.test.ts': { workflow: '.github/workflows/ue-bootstrap-v2-provenance.yml', runs: 'lib/ue-canonical-oracle-source-regression.mjs' },
}

/** Heavy files that no lane runs, each with the reviewed reason. */
export const NOT_RUN = {}

/** Tests of the lane that may skip, by "file > full test name", each with the reviewed reason. */
export const REVIEWED_SKIPS = {}

const read = (root, file) => readFileSync(join(root, file), 'utf8')
const files = (root, ...patterns) => execFileSync('git', ['ls-files', '-co', '--exclude-standard', '--', ...patterns], { cwd: root, encoding: 'utf8' })
  .split('\n').filter((file) => file && existsSync(join(root, file)))

/** The string entries of an exported array in vitest.shared.ts. */
export function globsOf(source, name) {
  const body = source.match(new RegExp(`export const ${name} = \\[([\\s\\S]*?)\\]`))?.[1]
  if (!body) throw new Error(`apps/union-eyes/vitest.shared.ts exports no ${name}`)
  return [...body.replace(/^\s*\/\/.*$/gm, '').matchAll(/["']([^"']+)["']/g)].map((match) => match[1])
}

/** Workflow text without comments, for workflows that a pull request starts. */
const activeText = (source) => (/^  pull_request:/m.test(source) ? source.replace(/^\s*#.*$/gm, '').replace(/\s#\s.*$/gm, '') : '')

export function assign({ tests, heavy, excluded = [], workflows, notRun = NOT_RUN, dedicated = DEDICATED }) {
  const matches = (file, globs) => globs.some((glob) => matchesGlob(file, glob))
  const selected = tests.filter((file) => matches(file, heavy) && !matches(file, excluded))
  const active = Object.fromEntries(Object.entries(workflows).map(([name, source]) => [name, activeText(source)]))
  const nativeRuns = Object.values(active).some((source) => source.includes('--config vitest.native.config.ts'))
  const lanes = { native: [], command: [], named: [], lane: [], notRun: [] }
  const problems = []
  for (const file of selected) {
    if (file in notRun) {
      if (String(notRun[file]).trim().length < 20) problems.push(`${file}: the not-run list gives no reason`)
      lanes.notRun.push(file)
    } else if (matches(file, ['db/__tests__/*.postgres.test.ts', 'db/__tests__/*.native.test.ts'])) {
      if (!nativeRuns) problems.push(`${file}: no pull-request workflow runs vitest.native.config.ts`)
      lanes.native.push(file)
    } else if (file in dedicated) {
      const { workflow, runs } = dedicated[file]
      if (!active[workflow]?.includes(runs)) problems.push(`${file}: ${workflow} does not run ${runs}`)
      lanes.command.push(file)
    } else if (Object.values(active).some((source) => source.includes(file))) lanes.named.push(file)
    else lanes.lane.push(file)
  }
  for (const file of [...Object.keys(notRun), ...Object.keys(dedicated)]) if (!selected.includes(file)) problems.push(`${file}: listed, but it is not a heavy test file any more`)
  if (lanes.lane.length && !/ue-heavy-lanes\.mjs --files/.test(active[LANE] ?? '')) problems.push(`${LANE} does not run the heavy lane`)
  return { selected, lanes, problems }
}

export function assignRepository(root) {
  const shared = read(root, `${APP}vitest.shared.ts`)
  const tests = files(root, `${APP}*.test.ts`, `${APP}*.test.tsx`).map((file) => file.slice(APP.length))
  const workflows = Object.fromEntries(files(root, '.github/workflows/*.yml').map((file) => [file, read(root, file)]))
  return assign({ tests, heavy: globsOf(shared, 'heavyTests'), excluded: [...globsOf(shared, 'sharedExclude'), ...globsOf(shared, 'censusTests')], workflows })
}

/** Problems of a vitest JSON report: a file that did not run, a failure, or a skip that nobody reviewed. */
export function checkResults(report, expected, reviewed = REVIEWED_SKIPS) {
  const problems = []
  const seen = new Set()
  const skipped = new Set()
  for (const suite of report.testResults ?? []) {
    const name = String(suite.name).replaceAll('\\', '/')
    const file = expected.find((candidate) => name.endsWith(`/${APP}${candidate}`))
    if (!file) continue
    if ((suite.assertionResults ?? []).length) seen.add(file)
    if (suite.status !== 'passed') problems.push(`${file}: ${suite.status}`)
    for (const test of suite.assertionResults ?? []) {
      if (test.status === 'passed') continue
      const id = `${file} > ${test.fullName}`
      if (test.status === 'failed') problems.push(`${id}: failed`)
      else if (id in reviewed) skipped.add(id)
      else problems.push(`${id}: did not run, and the skip is not reviewed`)
    }
  }
  for (const file of expected) if (!seen.has(file)) problems.push(`${file}: no result`)
  for (const id of Object.keys(reviewed)) if (!skipped.has(id)) problems.push(`${id}: listed as a reviewed skip, but it was not skipped`)
  if (!report.success) problems.push('vitest did not report success')
  return problems
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
  const { selected, lanes, problems } = assignRepository(root)
  const results = process.argv.indexOf('--results')
  if (process.argv.includes('--files')) process.stdout.write(`${lanes.lane.join('\n')}\n`)
  else {
    if (results > 0) problems.push(...checkResults(JSON.parse(readFileSync(process.argv[results + 1], 'utf8')), lanes.lane))
    const counts = Object.entries(lanes).map(([name, list]) => `${name} ${list.length}`).join(', ')
    console.log(`${selected.length} heavy test files: ${counts}`)
  }
  for (const problem of problems) console.error(problem)
  process.exitCode = problems.length ? 1 : 0
}
