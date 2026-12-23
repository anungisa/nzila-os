/** Closed source/component evidence only. Raw child output never enters the public receipt. */
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { requirePrivateQualificationEnvironment } = require('./ue-private-qualification-environment.cjs')
const self = fileURLToPath(import.meta.url)
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const refuse = code => { throw new Error('UE_SOURCE_REGRESSIONS_' + code) }
const check = (value, code) => { if (!value) refuse(code) }
export const SOURCE_REGRESSION_COHORTS = Object.freeze({
  A: { project: 'union-eyes', files: [
    ['apps/union-eyes/lib/services/__tests__/ocr-engine-real.test.ts', 6],
    ['apps/union-eyes/lib/services/__tests__/ocr-pdf-real.test.ts', 3],
    ['apps/union-eyes/lib/services/__tests__/ocr-service.test.ts', 33],
  ] },
  B: { project: 'union-eyes', files: [
    ['apps/union-eyes/components/documents/document-ocr-review.test.tsx', 6],
    ['apps/union-eyes/components/documents/ocr-upload.journey.test.tsx', 11],
    ['apps/union-eyes/components/documents/transcript-review.test.tsx', 7],
    ['apps/union-eyes/lib/documents/ocr-intake.test.ts', 2],
  ] },
  C: { project: 'contract-tests', files: [['tooling/contract-tests/ue-document-runtime-deps.test.ts', 6]] },
  D: { project: 'union-eyes', files: [
    ['apps/union-eyes/lib/documents/ocr-authority.test.ts', 28],
    ['apps/union-eyes/app/api/documents/[id]/ocr/route.canonical.pglite.test.ts', 29],
    ['apps/union-eyes/lib/documents/transcripts.pglite.test.ts', 20],
    ['apps/union-eyes/app/api/__tests__/documents-transcript-authority.route.test.ts', 7],
  ] },
  E: { project: 'union-eyes', appCwd: true, files: [['apps/union-eyes/db/auth/retention-primary-helper-profiles.test.ts', 3]] },
})
export const SOURCE_REGRESSION_IDS = Object.freeze(['typecheck', 'lint', 'A', 'B', 'C', 'D', 'E'])
export const SOURCE_REGRESSION_OUTCOME_KEYS = Object.freeze(Object.fromEntries(SOURCE_REGRESSION_IDS.map(id => [id, 'UE_SOURCE_REGRESSION_OUTCOME_' + id.toUpperCase()])))
export const SOURCE_REGRESSION_PIN_FILES = Object.freeze(['.github/workflows/ue-bootstrap-v2-provenance.yml',
  'tooling/scripts/lib/ue-source-regression-results.mjs', 'tooling/scripts/lib/ue-source-regression-results.test.mjs',
  'apps/union-eyes/package.json', 'pnpm-lock.yaml',
  ...Object.values(SOURCE_REGRESSION_COHORTS).flatMap(cohort => cohort.files.map(([file]) => file))])

export function sourceRegressionCommand(id, root, resultFile) {
  check(SOURCE_REGRESSION_IDS.includes(id), 'UNKNOWN_COMMAND')
  if (id === 'typecheck' || id === 'lint') return { command: 'pnpm', args: ['--filter', '@nzila/union-eyes', id], cwd: root, timeoutMs: id === 'typecheck' ? 2100000 : 1200000 }
  const cohort = SOURCE_REGRESSION_COHORTS[id], cwd = cohort.appCwd ? path.join(root, 'apps/union-eyes') : root
  const args = [path.join(root, 'node_modules/vitest/vitest.mjs'), 'run']
  if (cohort.appCwd) args.push('--config', 'vitest.config.ts', '--root', '.')
  else args.push('--project', cohort.project)
  args.push('--maxWorkers=1', ...cohort.files.map(([file]) => path.relative(cwd, path.join(root, file))),
    '--reporter=default', '--reporter=json', '--outputFile=' + resultFile)
  return { command: process.execPath, args, cwd, timeoutMs: 900000, environment: cohort.appCwd ? { UE_AUTHORITY_KERNEL_NATIVE: '0' } : {} }
}

export function assertCleanSource(root, candidate, runGit = args => execFileSync('git', args, {
  cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
})) {
  try {
    check(/^[a-f0-9]{40}$/.test(candidate ?? ''), 'SOURCE')
    check(runGit(['rev-parse', 'HEAD']).trim() === candidate, 'SOURCE')
    check(runGit(['status', '--porcelain=v1', '--untracked-files=all']) === '', 'SOURCE')
  } catch { refuse('DIRTY_OR_UNBOUND_SOURCE') }
}

export function evaluateSourceCohort(id, result, root) {
  const cohort = SOURCE_REGRESSION_COHORTS[id]; check(cohort, 'UNKNOWN_COHORT')
  const total = cohort.files.reduce((sum, [, count]) => sum + count, 0)
  check(result?.success === true && result.numTotalTests === total && result.numPassedTests === total, 'EXACT_TOTAL')
  check(result.numFailedTests === 0 && result.numPendingTests === 0 && result.numTodoTests === 0
    && result.numFailedTestSuites === 0 && result.numPendingTestSuites === 0, 'FAILURE_SKIP_OR_TODO')
  check(['errors', 'unhandledErrors'].every(key => result[key] === undefined || (Array.isArray(result[key]) && result[key].length === 0))
    && !result.testExecError && !result.numRuntimeErrorTestSuites, 'GLOBAL_ERRORS')
  check(Array.isArray(result.testResults) && result.testResults.length === cohort.files.length, 'FILE_POPULATION')
  const remaining = new Map(cohort.files.map(([file, count]) => [path.join(root, file), { file, count }]))
  const files = []
  for (const suite of result.testResults) {
    const expected = remaining.get(suite?.name); check(expected, 'UNKNOWN_OR_DUPLICATE_FILE'); remaining.delete(suite.name)
    check(suite.status === 'passed' && Array.isArray(suite.assertionResults) && suite.assertionResults.length === expected.count, 'FILE_RESULT')
    check(!suite.message && !suite.testExecError, 'FILE_ERROR')
    check(suite.assertionResults.every(test => test.status === 'passed'
      && (test.failureMessages === undefined || (Array.isArray(test.failureMessages) && test.failureMessages.length === 0))), 'ASSERTION_STATE')
    files.push({ file: expected.file, project: cohort.project, passed: expected.count, status: 'passed' })
  }
  check(remaining.size === 0, 'MISSING_FILE')
  return { files: files.sort((a, b) => a.file.localeCompare(b.file)), total, passed: total, failed: 0, skipped: 0, todo: 0 }
}

export function sourceChildPassed(result) {
  return result?.code === 0 && result.signal === null && result.reaped === true && result.cleanupUnverified === false
    && result.bounded === false && result.timedOut === false && result.ioFailed === false && result.spawnFailed === false
    && Number.isSafeInteger(result.bytes) && result.bytes > 0 && result.bytes <= 32 * 1024 * 1024 && /^[a-f0-9]{64}$/.test(result.logSha256 ?? '')
}

const position = value => Number.isSafeInteger(value) && value > 0 && value <= 10000000
const sourceFile = file => typeof file === 'string' && file.length <= 512 && !/[\x00-\x1f\x7f]/.test(file)
  && !path.isAbsolute(file) && !file.split('/').includes('..') && /\.(?:[cm]?[jt]sx?|json|css|scss|ya?ml)$/.test(file)
const outcomeNames = ['success', 'failure', 'cancelled', 'skipped', 'missing', 'unknown']
export function sourceDriverOutcomes(env) {
  return Object.fromEntries(SOURCE_REGRESSION_IDS.map(id => {
    const raw = env[SOURCE_REGRESSION_OUTCOME_KEYS[id]]
    return [id, raw === undefined || raw === '' ? 'missing' : outcomeNames.includes(raw) ? raw : 'unknown']
  }))
}
const failureNames = ['CHECK_FAILED', 'TIMEOUT', 'OUTPUT_LIMIT', 'CLEANUP_UNVERIFIED', 'SIGNAL', 'SPAWN_FAILURE',
  'PRIVATE_IO_FAILURE', 'HEAP_LIMIT', 'MODULE_RESOLUTION', 'COLLECTION_FAILURE', 'REPORT_MISSING_OR_MALFORMED', 'DRIVER_OUTCOME_NOT_SUCCESS']

/** No log strings survive: only tracked source locations, numeric codes and closed enums. */
export function projectSourceFailure({ id, rawLog = '', result, child: observed, root, trackedFiles }) {
  const tracked = new Set([...trackedFiles].filter(sourceFile)), kinds = new Set(['CHECK_FAILED'])
  const relativeFile = input => {
    if (typeof input !== 'string' || input.length > 2048 || /[\x00-\x1f\x7f]/.test(input)) return null
    let file = input.trim()
    try { if (file.startsWith('file:')) { const url = new URL(file); if (url.search || url.hash) return null; file = fileURLToPath(url) } } catch { return null }
    for (const base of [path.join(root, 'apps/union-eyes'), root]) {
      const relative = path.relative(root, path.resolve(base, file)).replaceAll('\\', '/')
      if (sourceFile(relative) && tracked.has(relative)) return relative
    }
    return null
  }
  const maxInput = 2 * 1024 * 1024, text = typeof rawLog === 'string' ? rawLog : ''
  const bounded = text.length > maxInput ? text.slice(0, maxInput / 2) + '\n' + text.slice(-maxInput / 2) : text
  const lines = bounded.split('\n').slice(0, 20000).filter(line => line.length <= 4096).map(line => line.replace(/\x1b\[[0-9;]*m/g, ''))
  const compiler = [], lint = [], assertions = []; let lintFile = null
  for (const line of lines) {
    if (id === 'typecheck' && compiler.length < 128) {
      const match = /^(.*?)\((\d+),(\d+)\):\s*(?:error|warning) TS(\d+):/.exec(line)
        ?? /^(.*?):(\d+):(\d+)\s*-\s*(?:error|warning) TS(\d+):/.exec(line)
      if (match) {
        const file = relativeFile(match[1]), lineNumber = Number(match[2]), column = Number(match[3]), tsCode = Number(match[4])
        if (file && position(lineNumber) && position(column) && position(tsCode)) compiler.push({ file, line: lineNumber, column, tsCode })
      }
    }
    if (id === 'lint' && lint.length < 128) {
      const trimmed = line.trim()
      if (/\.(?:[cm]?[jt]sx?|json|css|scss|ya?ml)$/.test(trimmed) || trimmed.startsWith('/')) lintFile = relativeFile(trimmed)
      const compact = /^(.*?):(\d+):(\d+):?\s+(error|warning)\b/.exec(line)
      const stylish = /^\s*(\d+):(\d+)\s+(error|warning)\b/.exec(line)
      const file = compact ? relativeFile(compact[1]) : lintFile
      const values = compact ? compact.slice(2) : stylish?.slice(1)
      if (file && values && position(Number(values[0])) && position(Number(values[1]))) lint.push({ file, line: Number(values[0]), column: Number(values[1]), severity: values[2] === 'error' ? 2 : 1 })
    }
  }
  const cohort = SOURCE_REGRESSION_COHORTS[id]
  if (cohort) {
    if (!result) kinds.add('REPORT_MISSING_OR_MALFORMED')
    const expected = new Map(cohort.files)
    for (const suite of Array.isArray(result?.testResults) ? result.testResults.slice(0, 32) : []) {
      const file = relativeFile(suite?.name), count = expected.get(file)
      if (!count) { kinds.add('COLLECTION_FAILURE'); continue }
      for (const [ordinal, assertion] of (Array.isArray(suite.assertionResults) ? suite.assertionResults.slice(0, count) : []).entries()) {
        if (assertion.status !== 'failed' || assertions.length >= 128) continue
        const frames = []
        for (const message of Array.isArray(assertion.failureMessages) ? assertion.failureMessages.slice(0, 4) : []) {
          if (typeof message !== 'string') continue
          for (const line of message.slice(0, 65536).split('\n').slice(0, 100)) {
            if (line.length > 4096 || frames.length >= 3) continue
            const match = /(?:\(|\s)((?:file:\/\/\/|\/|\.\.?\/)?[^\s()]+?):(\d+):(\d+)\)?\s*$/.exec(line)
            const frameFile = match && relativeFile(match[1])
            if (frameFile && position(Number(match[2])) && position(Number(match[3]))) frames.push({ file: frameFile, line: Number(match[2]), column: Number(match[3]) })
          }
        }
        assertions.push({ file, ordinal: ordinal + 1, sourceFrames: frames })
      }
    }
    if (result?.success !== true || result?.numFailedTestSuites || result?.numPendingTests || result?.numTodoTests) kinds.add('COLLECTION_FAILURE')
  }
  if (observed?.timedOut) kinds.add('TIMEOUT')
  if (observed?.bounded) kinds.add('OUTPUT_LIMIT')
  if (observed?.cleanupUnverified || observed?.reaped === false) kinds.add('CLEANUP_UNVERIFIED')
  if (observed?.signal) kinds.add('SIGNAL')
  if (observed?.spawnFailed) kinds.add('SPAWN_FAILURE')
  if (observed?.ioFailed) kinds.add('PRIVATE_IO_FAILURE')
  if (/heap out of memory|reached heap limit|Allocation failed - JavaScript heap/i.test(bounded)) kinds.add('HEAP_LIMIT')
  if (/Cannot find module|ERR_MODULE_NOT_FOUND|Failed to resolve import|could not resolve/i.test(bounded)) kinds.add('MODULE_RESOLUTION')
  return { compiler, lint, assertions, failureKinds: [...kinds].sort(), parserInputTruncated: text.length > maxInput }
}

function safeFailure(value, id, trackedFiles, driverOutcome) {
  const tracked = new Set([...trackedFiles].filter(sourceFile)), location = item => item && tracked.has(item.file) && position(item.line) && position(item.column)
  const expected = new Map(SOURCE_REGRESSION_COHORTS[id]?.files ?? [])
  const kinds = new Set((Array.isArray(value?.failureKinds) ? value.failureKinds : []).filter(kind => failureNames.includes(kind)))
  kinds.add('CHECK_FAILED'); if (driverOutcome !== 'success') kinds.add('DRIVER_OUTCOME_NOT_SUCCESS')
  return {
    compiler: (id === 'typecheck' && Array.isArray(value?.compiler) ? value.compiler : []).filter(item => location(item) && position(item.tsCode)).slice(0, 128).map(({ file, line, column, tsCode }) => ({ file, line, column, tsCode })),
    lint: (id === 'lint' && Array.isArray(value?.lint) ? value.lint : []).filter(item => location(item) && [1, 2].includes(item.severity)).slice(0, 128).map(({ file, line, column, severity }) => ({ file, line, column, severity })),
    assertions: (Array.isArray(value?.assertions) ? value.assertions : []).filter(item => tracked.has(item.file) && Number.isInteger(item.ordinal) && item.ordinal > 0 && item.ordinal <= (expected.get(item.file) ?? 0)).slice(0, 128)
      .map(item => ({ file: item.file, ordinal: item.ordinal, sourceFrames: (Array.isArray(item.sourceFrames) ? item.sourceFrames : []).filter(location).slice(0, 3).map(({ file, line, column }) => ({ file, line, column })) })),
    failureKinds: [...kinds].sort(), parserInputTruncated: value?.parserInputTruncated === true,
  }
}

function directory(file) {
  const stat = lstatSync(file)
  check(stat.isDirectory() && !stat.isSymbolicLink() && stat.uid === process.getuid()
    && (stat.mode & 0o777) === 0o700 && realpathSync(file) === file, 'PRIVATE_DIRECTORY')
}
function privateBytes(file, limit = 8 * 1024 * 1024) {
  const stat = lstatSync(file)
  check(stat.isFile() && !stat.isSymbolicLink() && stat.nlink === 1 && stat.uid === process.getuid()
    && (stat.mode & 0o777) === 0o600 && stat.size > 0 && stat.size <= limit, 'PRIVATE_FILE')
  return readFileSync(file)
}
function json(file) { try { return JSON.parse(privateBytes(file).toString('utf8')) } catch { refuse('PRIVATE_RECORD_INVALID') } }
function write(file, value) { writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 }) }
function context(root, env) {
  requirePrivateQualificationEnvironment(process.env); requirePrivateQualificationEnvironment(env)
  check(env.GITHUB_REPOSITORY === 'anungisa/nzila-os' && env.GITHUB_ACTIONS === 'true'
    && env.RUNNER_ENVIRONMENT === 'github-hosted' && env.RUNNER_OS === 'Linux' && env.GITHUB_JOB === 'source-regressions', 'HOSTED_CONTEXT')
  check(/^[0-9]+$/.test(env.GITHUB_RUN_ID ?? '') && /^[1-9][0-9]*$/.test(env.GITHUB_RUN_ATTEMPT ?? ''), 'RUN_CONTEXT')
  check(path.isAbsolute(env.RUNNER_TEMP ?? '') && realpathSync(env.RUNNER_TEMP) === env.RUNNER_TEMP, 'TEMP_CONTEXT')
  const stat = lstatSync(env.RUNNER_TEMP)
  check(stat.isDirectory() && !stat.isSymbolicLink() && stat.uid === process.getuid(), 'TEMP_CONTEXT')
  assertCleanSource(root, env.GITHUB_SHA)
  return { sourceSha: env.GITHUB_SHA, runId: env.GITHUB_RUN_ID, runAttempt: env.GITHUB_RUN_ATTEMPT,
    privateRoot: path.join(env.RUNNER_TEMP, 'ue-source-regressions-private'), publicRoot: path.join(env.RUNNER_TEMP, 'ue-source-regressions-safe') }
}
const binding = value => ({ sourceSha: value.sourceSha, runId: value.runId, runAttempt: value.runAttempt })
function owner(ctx) {
  directory(ctx.privateRoot); const record = json(path.join(ctx.privateRoot, 'owner.json'))
  check(JSON.stringify(record.binding) === JSON.stringify(binding(ctx)) && record.root === realpathSync(process.cwd()), 'OWNER_BINDING')
  return record
}
function sourcePins(root) {
  return SOURCE_REGRESSION_PIN_FILES.map(file => ({ file, sha256: sha(readFileSync(path.join(root, file))) }))
}
export function trackedSourceFiles(root) {
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }).split('\0')
  return files.filter(file => {
    if (!sourceFile(file)) return false
    try {
      const absolute = path.join(root, file), stat = lstatSync(absolute)
      return stat.isFile() && !stat.isSymbolicLink() && realpathSync(absolute) === absolute
    } catch { return false }
  })
}

export function sourceRegressionReceipt({ rows, context: ctx, pins, outcomes, trackedFiles = SOURCE_REGRESSION_PIN_FILES }) {
  check(/^[a-f0-9]{40}$/.test(ctx?.sourceSha ?? '') && /^[0-9]+$/.test(ctx?.runId ?? '') && /^[1-9][0-9]*$/.test(ctx?.runAttempt ?? ''), 'PUBLIC_BINDING')
  check(Array.isArray(pins) && pins.length === SOURCE_REGRESSION_PIN_FILES.length
    && pins.every((pin, index) => pin.file === SOURCE_REGRESSION_PIN_FILES[index] && /^[a-f0-9]{64}$/.test(pin.sha256 ?? '')), 'PUBLIC_PINS')
  check(Array.isArray(rows) && rows.length === SOURCE_REGRESSION_IDS.length, 'ROW_POPULATION')
  check(outcomes && Object.keys(outcomes).sort().join(',') === [...SOURCE_REGRESSION_IDS].sort().join(',')
    && SOURCE_REGRESSION_IDS.every(id => outcomeNames.includes(outcomes[id])), 'DRIVER_OUTCOMES_REQUIRED')
  const remaining = new Set(SOURCE_REGRESSION_IDS)
  for (const row of rows) {
    check(remaining.delete(row.id), 'UNKNOWN_OR_DUPLICATE_ROW')
    check(['PASS', 'FAIL'].includes(row.status) && JSON.stringify(row.binding) === JSON.stringify(binding(ctx)), 'ROW_BINDING')
    if (row.status === 'PASS') {
      check(sourceChildPassed(row.child) && row.cleanBefore === true && row.cleanAfter === true, 'FALSE_PASS_ROW')
      if (SOURCE_REGRESSION_COHORTS[row.id]) {
        const expected = SOURCE_REGRESSION_COHORTS[row.id], total = expected.files.reduce((sum, [, n]) => sum + n, 0)
        check(row.cohort?.passed === total && row.cohort.total === total && row.cohort.failed === 0
          && row.cohort.skipped === 0 && row.cohort.todo === 0 && Array.isArray(row.cohort.files)
          && row.cohort.files.length === expected.files.length, 'FALSE_PASS_COHORT')
        const actual = new Map(row.cohort.files.map(file => [file.file, file]))
        check(actual.size === expected.files.length && expected.files.every(([file, count]) => actual.get(file)?.passed === count
          && actual.get(file)?.status === 'passed' && actual.get(file)?.project === expected.project), 'FALSE_PASS_COHORT_FILES')
      }
    }
  }
  const passed = rows.every(row => row.status === 'PASS' && outcomes[row.id] === 'success')
  return { schema: 'UE_SOURCE_REGRESSIONS/1', authority: 'SOURCE_PREPARATION_ONLY', ...binding(ctx),
    status: passed ? 'PASS_SOURCE_COMPONENT_ONLY' : 'FAIL_SOURCE_COMPONENT_CHECKS', allPassed: passed,
    commands: SOURCE_REGRESSION_IDS.map(id => {
      const row = rows.find(item => item.id === id)
      const accepted = row.status === 'PASS' && outcomes[id] === 'success'
      return { id, status: accepted ? 'PASS' : 'FAIL', driverOutcome: outcomes[id], cleanBefore: row.cleanBefore === true, cleanAfter: row.cleanAfter === true,
        exitCode: Number.isSafeInteger(row.child?.code) ? row.child.code : null,
        outputSha256: /^[a-f0-9]{64}$/.test(row.child?.logSha256 ?? '') ? row.child.logSha256 : null,
        cohort: accepted && SOURCE_REGRESSION_COHORTS[id] ? {
          total: row.cohort.total, passed: row.cohort.passed, failed: 0, skipped: 0, todo: 0,
          files: row.cohort.files.map(file => ({ file: file.file, project: file.project, status: 'passed', passed: file.passed })),
        } : null, failureProjection: accepted ? null : safeFailure(row.failureProjection, id, trackedFiles, outcomes[id]) }
    }), sourcePins: pins.map(({ file, sha256 }) => ({ file, sha256 })),
    nativeExecuted: false, servedExecuted: false, providerExecuted: false, step2Accepted: false,
    deploymentAuthorization: 'NONE', sourceArtifactAdmission: 'REQUIRES_SOURCE_ARTIFACTS_AND_SOURCE_REGRESSIONS_PASS',
    requiredSourceAdmissionJobs: ['source-artifacts', 'source-regressions'],
    failureProjectionLimits: { inputCharacters: 2097152, inputLines: 20000, entriesPerKind: 128, sourceFramesPerAssertion: 3 },
    limitation: 'Full UE source typecheck/lint and161 declared source/component cases, including PGlite; no native, served, provider or final acceptance qualification.' }
}

async function main(args) {
  process.umask(0o077)
  const root = realpathSync(process.cwd()), ctx = context(root, process.env)
  if (args.length === 1 && args[0] === '--prepare') {
    check(!existsSync(ctx.privateRoot) && !existsSync(ctx.publicRoot), 'FRESH_OUTPUT_REQUIRED')
    mkdirSync(ctx.privateRoot, { mode: 0o700 }); mkdirSync(ctx.publicRoot, { mode: 0o700 })
    write(path.join(ctx.privateRoot, 'owner.json'), { binding: binding(ctx), root, pins: sourcePins(root) }); return
  }
  const record = owner(ctx)
  check(JSON.stringify(sourcePins(root)) === JSON.stringify(record.pins), 'SOURCE_PINS_CHANGED')
  if (args.length === 2 && args[0] === '--run' && SOURCE_REGRESSION_IDS.includes(args[1])) {
    const id = args[1], output = path.join(ctx.privateRoot, id); mkdirSync(output, { mode: 0o700 }); directory(output)
    const row = { id, binding: binding(ctx), status: 'FAIL', cleanBefore: false, cleanAfter: false }
    try {
      assertCleanSource(root, ctx.sourceSha); row.cleanBefore = true
      const resultFile = path.join(output, 'vitest.json'), plan = sourceRegressionCommand(id, root, resultFile)
      const { capturePrivateC01Child } = await import('./ue-c01-private-run.mjs')
      row.child = await capturePrivateC01Child({ ...plan, directory: output,
        env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=6144', ...plan.environment } })
      if (SOURCE_REGRESSION_COHORTS[id]) row.cohort = evaluateSourceCohort(id, json(resultFile), root)
      assertCleanSource(root, ctx.sourceSha); row.cleanAfter = true
      check(sourceChildPassed(row.child), 'CHILD_FAILED'); row.status = 'PASS'
    } catch { /* Raw diagnostics stay in the private command directory. */ }
    write(path.join(output, 'observation.json'), row)
    if (row.status !== 'PASS') refuse('COMMAND_FAILED')
    return
  }
  if (args.length === 1 && args[0] === '--finalize') {
    const outcomes = sourceDriverOutcomes(process.env)
    const trackedFiles = trackedSourceFiles(root)
    const rows = SOURCE_REGRESSION_IDS.map(id => {
      const commandDirectory = path.join(ctx.privateRoot, id)
      let row = { id, binding: binding(ctx), status: 'FAIL' }
      try {
        directory(commandDirectory)
        row = json(path.join(commandDirectory, 'observation.json'))
        if (row.status === 'PASS') {
          const raw = privateBytes(path.join(commandDirectory, 'diagnostics.log'), 32 * 1024 * 1024)
          check(sha(raw) === row.child.logSha256 && raw.length === row.child.bytes, 'LOG_CHANGED')
          if (SOURCE_REGRESSION_COHORTS[id]) check(JSON.stringify(evaluateSourceCohort(id, json(path.join(commandDirectory, 'vitest.json')), root)) === JSON.stringify(row.cohort), 'RESULT_CHANGED')
        }
      } catch { row = { id, binding: binding(ctx), status: 'FAIL' } }
      if (row.status !== 'PASS' || outcomes[id] !== 'success') {
        let rawLog = '', result
        try { directory(commandDirectory); rawLog = privateBytes(path.join(commandDirectory, 'diagnostics.log'), 32 * 1024 * 1024).toString('utf8') } catch { /* Missing private diagnostics remain failure. */ }
        try { if (SOURCE_REGRESSION_COHORTS[id]) result = json(path.join(commandDirectory, 'vitest.json')) } catch { /* Fixed missing-report kind only. */ }
        row.failureProjection = projectSourceFailure({ id, rawLog, result, child: row.child, root, trackedFiles })
      }
      return row
    })
    assertCleanSource(root, ctx.sourceSha)
    check(JSON.stringify(sourcePins(root)) === JSON.stringify(record.pins), 'SOURCE_PINS_CHANGED')
    const receipt = sourceRegressionReceipt({ rows, context: ctx, pins: record.pins, outcomes, trackedFiles })
    directory(ctx.publicRoot); write(path.join(ctx.publicRoot, 'receipt.json'), receipt)
    if (!receipt.allPassed) refuse('ONE_OR_MORE_CHECKS_FAILED')
    return
  }
  refuse('CLOSED_ARGUMENTS_REQUIRED')
}
if (process.argv[1] && path.resolve(process.argv[1]) === self) {
  try { await main(process.argv.slice(2)) } catch { process.stderr.write('UE_SOURCE_REGRESSIONS_REFUSED_OR_FAILED\n'); process.exitCode = 1 }
}
