import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { SOURCE_REGRESSION_COHORTS as cohorts, SOURCE_REGRESSION_IDS as ids, SOURCE_REGRESSION_PIN_FILES as pinFiles,
  SOURCE_REGRESSION_OUTCOME_KEYS as outcomeKeys, sourceDriverOutcomes, projectSourceFailure, trackedSourceFiles,
  sourceRegressionCommand, assertCleanSource, evaluateSourceCohort, sourceChildPassed, sourceRegressionReceipt } from './ue-source-regression-results.mjs'
const root = '/source-checkout', canary = 'PRIVATE_SOURCE_REGRESSION_RAW_CANARY'
const ctx = { sourceSha: 'a'.repeat(40), runId: '12345', runAttempt: '1' }
const pins = pinFiles.map(file => ({ file, sha256: 'b'.repeat(64) }))
const raw = id => {
  const files = cohorts[id].files, total = files.reduce((sum, [, n]) => sum + n, 0)
  return { success: true, numTotalTests: total, numPassedTests: total, numFailedTests: 0, numPendingTests: 0,
    numTodoTests: 0, numFailedTestSuites: 0, numPendingTestSuites: 0,
    testResults: files.map(([file, n]) => ({ name: path.join(root, file), status: 'passed', message: '',
      assertionResults: Array.from({ length: n }, () => ({ title: canary, status: 'passed', failureMessages: [] })) })) }
}
const child = () => ({ code: 0, signal: null, reaped: true, cleanupUnverified: false, bounded: false, timedOut: false,
  ioFailed: false, spawnFailed: false, bytes: 50, logSha256: 'c'.repeat(64) })
const rows = () => ids.map(id => ({ id, binding: { ...ctx }, status: 'PASS', child: child(), cleanBefore: true,
  cleanAfter: true, ...(cohorts[id] ? { cohort: evaluateSourceCohort(id, raw(id), root) } : {}) }))
const outcomes = () => Object.fromEntries(ids.map(id => [id, 'success']))
const receipt = changes => sourceRegressionReceipt({ rows: rows(), context: ctx, pins, outcomes: outcomes(), ...changes })

test('closed five cohorts contain exact42/26/6/84/3 (161) source/component cases', () => {
  assert.deepEqual(Object.values(cohorts).map(c => c.files.reduce((s, [, n]) => s + n, 0)), [42, 26, 6, 84, 3])
  assert.deepEqual(cohorts.A.files.map(([, n]) => n), [6, 3, 33])
  assert.deepEqual(cohorts.B.files.map(([, n]) => n), [6, 11, 7, 2])
  assert.deepEqual(cohorts.D.files.map(([, n]) => n), [28, 29, 20, 7])
})
test('actual commands retain declared full app typecheck/lint and exact project/cwd cohorts', () => {
  assert.deepEqual(sourceRegressionCommand('typecheck', root, '/private/r.json').args, ['--filter', '@nzila/union-eyes', 'typecheck'])
  assert.deepEqual(sourceRegressionCommand('lint', root, '/private/r.json').args, ['--filter', '@nzila/union-eyes', 'lint'])
  const packaging = sourceRegressionCommand('C', root, '/private/r.json')
  assert.deepEqual(packaging.args.slice(1, 4), ['run', '--project', 'contract-tests'])
  const e = sourceRegressionCommand('E', root, '/private/r.json')
  assert.equal(e.cwd, path.join(root, 'apps/union-eyes')); assert.deepEqual(e.environment, { UE_AUTHORITY_KERNEL_NATIVE: '0' })
  assert.ok(e.args.includes('vitest.config.ts')); assert.ok(e.args.includes('db/auth/retention-primary-helper-profiles.test.ts'))
  assert.throws(() => sourceRegressionCommand('--config=override', root, '/private/r.json'))
})
for (const id of Object.keys(cohorts)) test('exact cohort ' + id + ' accepts real reporter shape and withholds raw titles', () => {
  const result = evaluateSourceCohort(id, raw(id), root)
  assert.equal(result.passed, cohorts[id].files.reduce((s, [, n]) => s + n, 0)); assert.ok(!JSON.stringify(result).includes(canary))
})
for (const [name, mutate] of [
  ['global run failure', r => { r.success = false }],
  ['zero collection', r => { r.testResults = []; r.numTotalTests = r.numPassedTests = 0 }],
  ['wrong total', r => { r.numTotalTests-- }],
  ['declared failed test', r => { r.numFailedTests = 1 }],
  ['declared pending test', r => { r.numPendingTests = 1 }],
  ['declared todo', r => { r.numTodoTests = 1 }],
  ['failed suite', r => { r.numFailedTestSuites = 1 }],
  ['pending suite', r => { r.numPendingTestSuites = 1 }],
  ['top-level error despite success', r => { r.errors = [canary] }],
  ['unhandled error despite success', r => { r.unhandledErrors = [canary] }],
  ['runtime error suite', r => { r.numRuntimeErrorTestSuites = 1 }],
  ['missing file', r => { r.testResults.pop() }],
  ['extra file', r => { r.testResults.push(structuredClone(r.testResults[0])) }],
  ['duplicate file at unchanged cardinality', r => { r.testResults[1].name = r.testResults[0].name }],
  ['same basename from foreign directory', r => { r.testResults[0].name = '/other/ocr-engine-real.test.ts' }],
  ['swapped assertion population with unchanged total', r => { r.testResults[0].assertionResults.push({ status: 'passed' }); r.testResults[1].assertionResults.pop() }],
  ['hidden skipped assertion', r => { r.testResults[0].assertionResults[0].status = 'pending' }],
  ['file error despite passed status', r => { r.testResults[0].message = canary }],
  ['assertion failure body despite passed status', r => { r.testResults[0].assertionResults[0].failureMessages = [canary] }],
]) test('refuses ' + name, () => {
  const result = raw('A'); mutate(result)
  assert.throws(() => evaluateSourceCohort('A', result, root), error => /^UE_SOURCE_REGRESSIONS_/.test(error.message) && !error.message.includes(canary))
})
for (const key of ['reaped', 'cleanupUnverified', 'bounded', 'timedOut', 'ioFailed', 'spawnFailed']) test('refuses unsafe child lifecycle ' + key, () => {
  const result = child(); result[key] = !result[key]; assert.equal(sourceChildPassed(result), false)
})
test('zero exit cannot hide signal, empty output or an absent digest', () => {
  for (const change of [{ signal: 'SIGTERM' }, { bytes: 0 }, { logSha256: null }, { code: null }]) assert.equal(sourceChildPassed({ ...child(), ...change }), false)
})
test('all seven commands are mandatory; one failure remains failure while other cohorts pass', () => {
  assert.equal(receipt().allPassed, true)
  for (const id of ids) {
    const values = rows(); values.find(row => row.id === id).status = 'FAIL'
    const result = receipt({ rows: values }); assert.equal(result.allPassed, false); assert.equal(result.commands.length, 7)
    assert.equal(result.commands.find(row => row.id === id).status, 'FAIL')
  }
  assert.throws(() => receipt({ rows: rows().slice(1) }))
  const duplicate = rows(); duplicate[1] = duplicate[0]; assert.throws(() => receipt({ rows: duplicate }))
})
test('public receipt is source/run bound and never copies raw errors, titles or arbitrary metadata', () => {
  const values = rows(); for (const row of values) { row.raw = canary; row.child.stderr = canary; if (row.cohort) { row.cohort.raw = canary; row.cohort.files[0].raw = canary } }
  const result = receipt({ rows: values }); assert.ok(!JSON.stringify(result).includes(canary))
  assert.equal(result.authority, 'SOURCE_PREPARATION_ONLY'); assert.equal(result.deploymentAuthorization, 'NONE')
  for (const key of ['nativeExecuted', 'servedExecuted', 'providerExecuted', 'step2Accepted']) assert.equal(result[key], false)
  assert.deepEqual(result.requiredSourceAdmissionJobs, ['source-artifacts', 'source-regressions'])
  const stale = rows(); stale[0].binding.runAttempt = '2'; assert.throws(() => receipt({ rows: stale }))
  const wrong = rows(); wrong[0].binding.sourceSha = 'd'.repeat(40); assert.throws(() => receipt({ rows: wrong }))
  assert.throws(() => receipt({ pins: [{ file: canary, sha256: 'b'.repeat(64) }] }))
})
test('false passed row cannot hide failed child, dirty source or wrong cohort/files', () => {
  for (const mutate of [r => { r[0].child.code = 1 }, r => { r[0].cleanBefore = false }, r => { r[0].cleanAfter = false },
    r => { r[2].cohort.passed-- }, r => { r[2].cohort.files[0].project = 'other' }, r => { r[2].cohort.files[0].passed++ }]) {
    const values = rows(); mutate(values); assert.throws(() => receipt({ rows: values }))
  }
})
for (const outcome of ['failure', 'cancelled', 'skipped', 'missing', 'unknown']) test('private PASS cannot hide actual GitHub driver outcome ' + outcome, () => {
  for (const id of ids) {
    const values = outcomes(); values[id] = outcome
    const result = receipt({ outcomes: values })
    assert.equal(result.allPassed, false)
    const command = result.commands.find(row => row.id === id)
    assert.equal(command.status, 'FAIL'); assert.equal(command.driverOutcome, outcome)
    assert.ok(command.failureProjection.failureKinds.includes('DRIVER_OUTCOME_NOT_SUCCESS'))
  }
})
test('missing/unknown outcome environment is closed and cannot reflect arbitrary raw values', () => {
  const env = Object.fromEntries(ids.map(id => [outcomeKeys[id], 'success']))
  delete env[outcomeKeys.A]; env[outcomeKeys.B] = canary
  const result = sourceDriverOutcomes(env)
  assert.equal(result.A, 'missing'); assert.equal(result.B, 'unknown'); assert.ok(!JSON.stringify(result).includes(canary))
  assert.throws(() => receipt({ outcomes: undefined }))
})
const tracked = ['apps/union-eyes/lib/documents/ocr-authority.ts', 'packages/platform-auth/src/session.ts',
  'apps/union-eyes/components/documents/document-ocr-review.tsx', ...pinFiles]
test('compiler projection emits only tracked locations/numeric codes, withholds messages and unknown paths', () => {
  const rawLog = [
    'lib/documents/ocr-authority.ts(12,3): error TS2339: ' + canary,
    '/source-checkout/packages/platform-auth/src/session.ts:8:4 - error TS2307: ' + canary,
    '/private/' + canary + '.ts(1,1): error TS1000: ' + canary,
    '../unknown.ts(1,1): error TS1000: ' + canary,
  ].join('\n')
  const result = projectSourceFailure({ id: 'typecheck', rawLog, root, trackedFiles: tracked })
  assert.deepEqual(result.compiler, [{ file: tracked[0], line: 12, column: 3, tsCode: 2339 }, { file: tracked[1], line: 8, column: 4, tsCode: 2307 }])
  assert.ok(!JSON.stringify(result).includes(canary))
})
test('lint projection strips rule/message bodies and resets unknown headers', () => {
  const rawLog = ['/source-checkout/' + tracked[2], '  14:6 error ' + canary,
    '/private/' + canary + '.tsx', '  88:9 warning ' + canary,
    '/source-checkout/' + tracked[2] + ':3:4 warning ' + canary].join('\n')
  const result = projectSourceFailure({ id: 'lint', rawLog, root, trackedFiles: tracked })
  assert.deepEqual(result.lint, [{ file: tracked[2], line: 14, column: 6, severity: 2 }, { file: tracked[2], line: 3, column: 4, severity: 1 }])
  assert.ok(!JSON.stringify(result).includes(canary))
})
test('Vitest failure projection has only closed cohort ordinal and tracked source frames', () => {
  const result = raw('D'), assertion = result.testResults[0].assertionResults[1]
  assertion.status = 'failed'; assertion.actual = canary
  assertion.failureMessages = [canary + '\n    at worker (/source-checkout/' + tracked[1] + ':29:8)\n    at fake (/private/' + canary + '.ts:1:2)']
  const projected = projectSourceFailure({ id: 'D', result, root, trackedFiles: tracked })
  assert.deepEqual(projected.assertions, [{ file: cohorts.D.files[0][0], ordinal: 2, sourceFrames: [{ file: tracked[1], line: 29, column: 8 }] }])
  assert.ok(!JSON.stringify(projected).includes(canary))
})
test('failure parser input/entries are bounded and malformed output emits only closed kinds', () => {
  const lines = Array.from({ length: 300 }, () => 'lib/documents/ocr-authority.ts(12,3): error TS2339: ' + canary).join('\n')
  const result = projectSourceFailure({ id: 'typecheck', rawLog: lines + '\n' + 'x'.repeat(3 * 1024 * 1024) + '\nheap out of memory\n' + canary, root, trackedFiles: tracked, child: { signal: canary, timedOut: true } })
  assert.equal(result.compiler.length, 128); assert.equal(result.parserInputTruncated, true)
  assert.ok(result.failureKinds.includes('HEAP_LIMIT')); assert.ok(result.failureKinds.includes('SIGNAL')); assert.ok(result.failureKinds.includes('TIMEOUT'))
  assert.ok(!JSON.stringify(result).includes(canary))
  const malformed = projectSourceFailure({ id: 'D', rawLog: canary, result: { testResults: [{ name: canary }] }, root, trackedFiles: tracked })
  assert.ok(!JSON.stringify(malformed).includes(canary)); assert.ok(malformed.failureKinds.includes('COLLECTION_FAILURE'))
})
test('public failed receipt rewhitelists projections and never promotes an original failure', () => {
  const values = rows(), row = values.find(item => item.id === 'D'); row.status = 'FAIL'
  row.failureProjection = { compiler: [{ file: tracked[0], line: 3, column: 4, tsCode: 2307, raw: canary }, { file: canary, line: 1, column: 1, tsCode: 2307 }],
    lint: [{ file: tracked[2], line: 5, column: 7, severity: 2, rule: canary }],
    assertions: [{ file: cohorts.D.files[0][0], ordinal: 1, title: canary, sourceFrames: [{ file: canary, line: 1, column: 1 }] }],
    failureKinds: [canary, 'MODULE_RESOLUTION'], raw: canary }
  const compiler = values.find(item => item.id === 'typecheck'); compiler.status = 'FAIL'; compiler.failureProjection = row.failureProjection
  const result = receipt({ rows: values, trackedFiles: tracked })
  assert.equal(result.allPassed, false); assert.ok(!JSON.stringify(result).includes(canary))
  assert.equal(result.commands.find(item => item.id === 'typecheck').failureProjection.compiler.length, 1)
  assert.equal(result.commands.find(item => item.id === 'D').failureProjection.compiler.length, 0)
})
test('actual Git index/worktree/untracked and wrong HEAD all refuse without raw filename/content', () => {
  const temp = realpathSync(mkdtempSync(path.join(tmpdir(), 'ue-source-clean-controls-')))
  const git = (...args) => execFileSync('git', args, { cwd: temp, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  try {
    git('init', '-q'); writeFileSync(path.join(temp, '.gitignore'), '/private/\n'); writeFileSync(path.join(temp, 'source.txt'), 'original')
    git('add', '.'); git('-c', 'user.name=anungisa', '-c', 'user.email=anungisa@invalid.example', 'commit', '-qm', 'synthetic source control')
    const head = git('rev-parse', 'HEAD').trim(); mkdirSync(path.join(temp, 'private')); writeFileSync(path.join(temp, 'private/raw.json'), canary)
    assertCleanSource(temp, head)
    const refuses = () => assert.throws(() => assertCleanSource(temp, head), error => error.message === 'UE_SOURCE_REGRESSIONS_DIRTY_OR_UNBOUND_SOURCE')
    writeFileSync(path.join(temp, 'source.txt'), canary); refuses(); git('add', 'source.txt'); refuses()
    git('reset', '--quiet', 'HEAD', '--', 'source.txt'); writeFileSync(path.join(temp, 'source.txt'), 'original')
    writeFileSync(path.join(temp, canary), canary); refuses()
    assert.throws(() => assertCleanSource(temp, '0'.repeat(40)), /DIRTY_OR_UNBOUND_SOURCE/)
  } finally { rmSync(temp, { recursive: true, force: true }) }
})
test('actual tracked-source projection excludes untracked files and tracked symlinks escaping checkout', () => {
  const outer = realpathSync(mkdtempSync(path.join(tmpdir(), 'ue-projection-path-controls-'))), checkout = path.join(outer, 'checkout')
  mkdirSync(checkout)
  const git = (...args) => execFileSync('git', args, { cwd: checkout, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  try {
    git('init', '-q'); writeFileSync(path.join(checkout, 'inside.ts'), 'export {}')
    writeFileSync(path.join(outer, 'outside.ts'), canary); symlinkSync(path.join(outer, 'outside.ts'), path.join(checkout, 'escape.ts'))
    git('add', '.'); writeFileSync(path.join(checkout, 'untracked.ts'), canary)
    const files = trackedSourceFiles(checkout); assert.deepEqual(files, ['inside.ts'])
    const result = projectSourceFailure({ id: 'typecheck', root: checkout, trackedFiles: files,
      rawLog: 'escape.ts(1,2): error TS2339: ' + canary + '\nuntracked.ts(2,3): error TS2307: ' + canary })
    assert.deepEqual(result.compiler, []); assert.ok(!JSON.stringify(result).includes(canary))
  } finally { rmSync(outer, { recursive: true, force: true }) }
})
test('parallel workflow uses startup guard, exact candidate, independent checks and only safe artifact path', () => {
  const workflow = readFileSync(new URL('../../../.github/workflows/ue-bootstrap-v2-provenance.yml', import.meta.url), 'utf8')
  const job = workflow.split('\n  source-regressions:\n')[1].split('\n  ocr-dependency-source:\n')[0]
  assert.match(job, /if: github.event_name == 'workflow_dispatch' && inputs.regenerate_source_artifacts && !inputs.author_ocr_dependencies/)
  assert.match(job, /ref: \$\{\{ github.sha \}\}/); assert.match(job, /persist-credentials: false/)
  assert.ok(job.indexOf('ue-private-qualification-preload.cjs') < job.indexOf('uses: .\/.github/actions/setup-monorepo'))
  assert.doesNotMatch(job, /secrets\.|id-token:|environment:|needs:|azure\/login/)
  assert.equal((job.match(/continue-on-error: true/g) ?? []).length, 7)
  for (const id of ids) assert.match(job, new RegExp('--run ' + id + '\\n'))
  for (const id of ids) {
    assert.match(job, new RegExp('id: source_' + id.toLowerCase() + '\\n'))
    assert.ok(job.includes(outcomeKeys[id] + ': ${{ steps.source_' + id.toLowerCase() + '.outcome }}'))
  }
  assert.doesNotMatch(job, /\.conclusion/)
  assert.equal((job.match(/!cancelled\(\) && steps.setup.outcome/g) ?? []).length, 8)
  const upload = job.split('uses: actions/upload-artifact@v4')[1]
  assert.match(upload, /path: \$\{\{ runner.temp \}\}\/ue-source-regressions-safe\/receipt.json/)
  assert.doesNotMatch(upload, /private|vitest|diagnostics|\*\*/)
})
