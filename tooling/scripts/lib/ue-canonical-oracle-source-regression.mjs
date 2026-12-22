/** Producer-only source gate. Raw oracle diagnostics remain in a private runner directory. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, closeSync, constants, fstatSync, fsyncSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { SOURCE_ARTIFACT_KIND, SOURCE_ARTIFACT_PATHS, SOURCE_PLAN_PATH, assertSourceArtifactChanges } from './ue-source-artifact-contract.mjs'

export const ORACLE_SOURCE_FILE = 'apps/union-eyes/scripts/__tests__/runtime-schema-authority-oracle.test.ts'
export const ORACLE_SOURCE_TITLES = Object.freeze([
  'records the f60040 baseline as partial runtime-schema proof, with full creation-lineage closure but bootstrap-execution gaps remaining',
  'finds governed SQL creation lineage for billing_periods without assigning it to Django',
  'assigns billing_subscriptions to post-freeze PLATFORM_SQL lineage (0001)',
])
export const REQUIRED_ORACLE_GATE_SOURCES = Object.freeze([
  ORACLE_SOURCE_FILE,
  '.github/workflows/ue-bootstrap-v2-provenance.yml',
  'tooling/scripts/lib/ue-canonical-oracle-source-regression.mjs',
  'tooling/scripts/lib/ue-canonical-oracle-source-regression.test.mjs',
  'tooling/scripts/lib/ue-source-artifact-contract.mjs',
  'tooling/scripts/lib/ue-c01-private-run.cjs',
  'tooling/scripts/lib/ue-private-qualification-preload.cjs',
  'tooling/scripts/lib/ue-private-qualification-environment.cjs',
])
const hash = value => createHash('sha256').update(value).digest('hex')
const moduleRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const require = createRequire(import.meta.url)
const gate = (condition, code) => assert.ok(condition, 'UE_CANONICAL_ORACLE_SOURCE_' + code)
function regularBytes(file, maximum = 128 * 1024 * 1024, allowEmpty = false) {
  const stat = lstatSync(file)
  gate(stat.isFile() && !stat.isSymbolicLink() && realpathSync(file) === file && stat.size >= (allowEmpty ? 0 : 1) && stat.size <= maximum, 'REGULAR_FILE_REQUIRED')
  const descriptor = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const opened = fstatSync(descriptor)
    gate(opened.isFile() && opened.dev === stat.dev && opened.ino === stat.ino && opened.size === stat.size, 'REGULAR_FILE_REQUIRED')
    const bytes = readFileSync(descriptor)
    gate(bytes.length === stat.size, 'REGULAR_FILE_REQUIRED')
    return bytes
  } finally { closeSync(descriptor) }
}
function sourcePath(root, relative) {
  gate(typeof relative === 'string' && !path.isAbsolute(relative) && !relative.includes('\\') &&
    relative.split('/').every(part => part && part !== '.' && part !== '..'), 'SOURCE_PATH_REQUIRED')
  return path.join(root, relative)
}
function git(root, ...args) {
  return execFileSync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', ...args],
    { cwd: root, encoding: 'utf8', timeout: 15_000, maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
}

/** Source-unit fixtures exercise this validator; the CLI supplies only the actual producer context. */
export function snapshotGeneratedOracleSource(root, artifactDirectory, context) {
  gate(realpathSync(root) === root && realpathSync(artifactDirectory) === artifactDirectory &&
    artifactDirectory !== root && !artifactDirectory.startsWith(root + path.sep), 'SOURCE_DIRECTORY_REQUIRED')
  const head = git(root, 'rev-parse', 'HEAD').trim(), tree = git(root, 'rev-parse', 'HEAD^{tree}').trim()
  gate(/^[a-f0-9]{40}$/.test(context.sourceCommit) && head === context.sourceCommit, 'PRODUCER_HEAD_REQUIRED')
  const receiptBytes = regularBytes(path.join(artifactDirectory, 'source-artifact-receipt.json'), 1024 * 1024)
  const receipt = JSON.parse(receiptBytes)
  gate(receipt.schema === SOURCE_ARTIFACT_KIND && receipt.sourceCommit === head && receipt.sourceTree === tree &&
    receipt.authority === 'SOURCE_PREPARATION_ONLY' && receipt.nativeExecuted === false && receipt.servedExecuted === false &&
    receipt.providerExecuted === false && receipt.runtimeReadiness === 'NOT_ESTABLISHED' && receipt.deploymentAuthorization === 'NONE' &&
    receipt.step2Accepted === false, 'PRODUCER_RECEIPT_REQUIRED')
  assert.deepEqual(receipt.context, { repository: 'anungisa/nzila-os', runId: context.runId, attempt: context.attempt, event: 'workflow_dispatch' })
  gate(Array.isArray(receipt.files), 'ARTIFACT_POPULATION_REQUIRED')
  assert.deepEqual(receipt.files.map(file => file.path), [...SOURCE_ARTIFACT_PATHS])
  const files = receipt.files.map(file => {
    gate(Number.isSafeInteger(file.bytes) && file.bytes > 0 && /^[a-f0-9]{64}$/.test(file.sha256), 'ARTIFACT_METADATA_REQUIRED')
    const current = regularBytes(sourcePath(root, file.path))
    const copied = regularBytes(sourcePath(path.join(artifactDirectory, 'files'), file.path))
    gate(current.length === file.bytes && hash(current) === file.sha256 && current.equals(copied), 'EXECUTED_ARTIFACT_REQUIRED')
    return { path: file.path, bytes: current.length, sha256: hash(current) }
  })
  gate(receipt.artifactSetSha256 === hash(JSON.stringify(files)), 'ARTIFACT_SET_REQUIRED')
  const planBytes = regularBytes(sourcePath(root, SOURCE_PLAN_PATH)), plan = JSON.parse(planBytes)
  gate(plan.contractVersion === '2.0' && plan.lineage === 'PROSPECTIVE_UE_BOOTSTRAP_V2' && plan.scope === 'UE_OPERATIONAL' &&
    plan.sourceCommitments && typeof plan.sourceCommitments === 'object' && !Array.isArray(plan.sourceCommitments), 'SOURCE_PLAN_REQUIRED')
  const sources = Object.entries(plan.sourceCommitments).filter(([file]) => !file.startsWith('python:')).sort(([a], [b]) => a.localeCompare(b))
  gate(sources.length > 0 && sources.length <= 50_000, 'SOURCE_COMMITMENTS_REQUIRED')
  // Empty committed source files are legitimate; their exact SHA-256 is still mandatory.
  for (const [file, digest] of sources) gate(/^[a-f0-9]{64}$/.test(digest) &&
    hash(regularBytes(sourcePath(root, file), 128 * 1024 * 1024, true)) === digest, 'SOURCE_COMMITMENT_DRIFT')
  for (const required of REQUIRED_ORACLE_GATE_SOURCES) gate(sources.some(([file]) => file === required), 'ACTUAL_GATE_SOURCE_REQUIRED')
  const changed = [...new Set([...git(root, 'diff', '--name-only', '-z', 'HEAD').split('\0'),
    ...git(root, 'ls-files', '--others', '--exclude-standard', '-z').split('\0')].filter(Boolean))].sort()
  assertSourceArtifactChanges(changed)
  assert.deepEqual(changed, receipt.changedPaths)
  return { sourceCommit: head, sourceTree: tree, receiptSha256: hash(receiptBytes), planSha256: hash(planBytes),
    artifactSetSha256: receipt.artifactSetSha256, sourceCommitmentCount: sources.length,
    sourceCommitmentSetSha256: hash(JSON.stringify(sources)), changedSetSha256: hash(JSON.stringify(changed)) }
}

export function requireOracleDriverResult(result) {
  gate(result?.code === 0 && result.signal === null && result.reaped === true && result.bounded === false &&
    result.timedOut === false && result.ioFailed === false && result.spawnFailed === false && result.cleanupUnverified === false,
  'DRIVER_NOT_SUCCESSFUL')
}
function rejectKnownErrors(value) {
  for (const key of ['errors', 'unhandledErrors', 'error', 'testExecError', 'message', 'stack']) if (key in value)
    gate(value[key] === null || value[key] === '' || Array.isArray(value[key]) && value[key].length === 0, 'REPORTED_ERROR')
  for (const key of ['numUnhandledErrors', 'numRuntimeErrorTestSuites']) if (key in value) gate(value[key] === 0, 'REPORTED_ERROR')
}
export function validateFullOracleReport(report, expectedFile) {
  gate(report?.success === true && report.numTotalTests === 3 && report.numPassedTests === 3 && report.numFailedTests === 0 &&
    report.numPendingTests === 0 && report.numTodoTests === 0, 'EXACT_THREE_REQUIRED')
  gate(report.numTotalTestSuites === 2 && report.numPassedTestSuites === 2 &&
    report.numFailedTestSuites === 0 && report.numPendingTestSuites === 0, 'COMPLETE_SUITES_REQUIRED')
  rejectKnownErrors(report)
  gate(report.snapshot && typeof report.snapshot === 'object' && !Array.isArray(report.snapshot), 'SNAPSHOT_ERROR')
  rejectKnownErrors(report.snapshot)
  for (const key of ['failure', 'didUpdate']) gate(report.snapshot[key] === false, 'SNAPSHOT_ERROR')
  for (const key of ['added', 'filesAdded', 'filesRemoved', 'filesUnmatched', 'filesUpdated', 'matched', 'total', 'unchecked', 'unmatched', 'updated'])
    gate(Number.isSafeInteger(report.snapshot[key]) && report.snapshot[key] === 0, 'SNAPSHOT_ERROR')
  for (const key of ['filesRemovedList', 'uncheckedKeysByFile'])
    gate(Array.isArray(report.snapshot[key]) && report.snapshot[key].length === 0, 'SNAPSHOT_ERROR')
  gate(Array.isArray(report.testResults) && report.testResults.length === 1, 'EXACT_FILE_REQUIRED')
  const file = report.testResults[0]
  gate(file.name === expectedFile && file.status === 'passed' && file.message === '' && Array.isArray(file.assertionResults) &&
    file.assertionResults.length === 3, 'EXACT_FILE_REQUIRED')
  rejectKnownErrors(file)
  assert.deepEqual(file.assertionResults.map(item => item.title).sort(), [...ORACLE_SOURCE_TITLES].sort())
  for (const item of file.assertionResults) {
    rejectKnownErrors(item)
    assert.deepEqual(item.ancestorTitles, ['runtime schema authority oracle'])
    gate(item.fullName === 'runtime schema authority oracle ' + item.title && item.status === 'passed' &&
      Array.isArray(item.failureMessages) && item.failureMessages.length === 0, 'ASSERTION_NOT_PASSED')
  }
  return { total: 3, passed: 3, failed: 0, pending: 0, todo: 0, files: 1 }
}
export function boundedOracleCounts(report) {
  const keys = { total: 'numTotalTests', passed: 'numPassedTests', failed: 'numFailedTests', pending: 'numPendingTests', todo: 'numTodoTests' }
  const counts = Object.fromEntries(Object.entries(keys).map(([key, field]) => [key, report?.[field]]))
  if (!Object.values(counts).every(value => Number.isSafeInteger(value) && value >= 0 && value <= 3) ||
    !Array.isArray(report?.testResults) || report.testResults.length > 1) return null
  return { ...counts, files: report.testResults.length }
}
export function requireOracleProducerContext(env, root) {
  gate(env.GITHUB_ACTIONS === 'true' && env.GITHUB_EVENT_NAME === 'workflow_dispatch' && env.GITHUB_JOB === 'source-artifacts' &&
    env.GITHUB_REPOSITORY === 'anungisa/nzila-os' && env.GITHUB_ACTOR === 'anungisa' &&
    (!env.GITHUB_TRIGGERING_ACTOR || env.GITHUB_TRIGGERING_ACTOR === 'anungisa') && /^[a-f0-9]{40}$/.test(env.GITHUB_SHA ?? '') &&
    /^[1-9][0-9]*$/.test(env.GITHUB_RUN_ID ?? '') && /^[1-9][0-9]*$/.test(env.GITHUB_RUN_ATTEMPT ?? '') &&
    env.RUNNER_OS === 'Linux' && realpathSync(env.GITHUB_WORKSPACE) === root, 'SUPPORTED_PRODUCER_CONTEXT_REQUIRED')
}

/** The CLI supplies only its fixed fresh namespace; the descriptor never follows a replacement directory. */
export function createOwnedOracleReceiptDirectory(directory) {
  gate(process.platform === 'linux' && path.isAbsolute(directory) && path.resolve(directory) === directory, 'OWNED_RECEIPT_DIRECTORY_REQUIRED')
  mkdirSync(directory, { mode: 0o700 })
  const descriptor = openSync(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW)
  const original = fstatSync(descriptor)
  let closed = false
  const verify = () => {
    gate(!closed, 'OWNED_RECEIPT_DIRECTORY_REQUIRED')
    const named = lstatSync(directory), opened = fstatSync(descriptor)
    gate(named.isDirectory() && !named.isSymbolicLink() && opened.isDirectory() && realpathSync(directory) === directory &&
      named.dev === original.dev && named.ino === original.ino && opened.dev === original.dev && opened.ino === original.ino &&
      named.uid === process.getuid() && opened.uid === process.getuid() && (named.mode & 0o777) === 0o700 &&
      (opened.mode & 0o777) === 0o700, 'OWNED_RECEIPT_DIRECTORY_REQUIRED')
  }
  try { verify() } catch (error) { closeSync(descriptor); closed = true; throw error }
  return Object.freeze({
    publish(bytes) {
      gate(typeof bytes === 'string' && Buffer.byteLength(bytes) <= 32 * 1024, 'BOUNDED_RECEIPT_REQUIRED')
      verify()
      const file = openSync(`/proc/self/fd/${descriptor}/receipt.json`, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600)
      try {
        writeFileSync(file, bytes); fsyncSync(file)
        const written = fstatSync(file)
        verify()
        const named = lstatSync(path.join(directory, 'receipt.json'))
        gate(written.isFile() && named.isFile() && !named.isSymbolicLink() && written.dev === named.dev && written.ino === named.ino &&
          written.uid === process.getuid() && named.uid === process.getuid() && (written.mode & 0o777) === 0o600 &&
          (named.mode & 0o777) === 0o600 && written.nlink === 1 && named.nlink === 1 && written.size === Buffer.byteLength(bytes), 'OWNED_RECEIPT_FILE_REQUIRED')
      } finally { closeSync(file) }
    },
    close() { if (!closed) { closeSync(descriptor); closed = true } },
  })
}

async function main() {
  let stage = 'CONTEXT', publisher, before, child, reportSha256, summary
  try {
    const { requirePrivateQualificationEnvironment } = require('./ue-private-qualification-environment.cjs')
    requirePrivateQualificationEnvironment(process.env)
    gate(process.argv.length === 2 && process.platform === 'linux' && realpathSync(process.cwd()) === moduleRoot, 'SUPPORTED_PRODUCER_CONTEXT_REQUIRED')
    requireOracleProducerContext(process.env, moduleRoot)
    const temporary = realpathSync(process.env.RUNNER_TEMP)
    gate(temporary !== moduleRoot && !temporary.startsWith(moduleRoot + path.sep), 'PRIVATE_TEMP_REQUIRED')
    process.umask(0o077)
    const requestedSafe = path.join(temporary, 'ue-canonical-oracle-source-safe')
    publisher = createOwnedOracleReceiptDirectory(requestedSafe)
    const privateDirectory = mkdtempSync(path.join(temporary, 'ue-canonical-oracle-private-'))
    chmodSync(privateDirectory, 0o700)
    const context = { sourceCommit: process.env.GITHUB_SHA, runId: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT }
    stage = 'SOURCE_BEFORE'
    const artifactDirectory = path.join(temporary, 'ue-current-source-artifacts')
    before = snapshotGeneratedOracleSource(moduleRoot, artifactDirectory, context)
    stage = 'PRIVATE_DRIVER'
    const { capturePrivateC01Child, privateRunBytes } = require('./ue-c01-private-run.cjs')
    const reportFile = path.join(privateDirectory, 'results.json')
    child = await capturePrivateC01Child({ command: process.execPath, cwd: path.join(moduleRoot, 'apps/union-eyes'), directory: privateDirectory,
      timeoutMs: 240_000, maxBytes: 8 * 1024 * 1024,
      args: ['--require', path.join(moduleRoot, 'tooling/scripts/lib/ue-private-qualification-preload.cjs'),
        path.join(moduleRoot, 'node_modules/vitest/vitest.mjs'), 'run', '--config', 'vitest.heavy.config.ts',
        'scripts/__tests__/runtime-schema-authority-oracle.test.ts', '--maxWorkers=1', '--reporter=json', '--outputFile=' + reportFile],
      env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=1536', UE_AUTHORITY_KERNEL_NATIVE: '0' } })
    stage = 'SOURCE_AFTER'
    assert.deepEqual(snapshotGeneratedOracleSource(moduleRoot, artifactDirectory, context), before)
    stage = 'REPORT_CAPTURE'
    const reportBytes = privateRunBytes(reportFile, 8 * 1024 * 1024)
    reportSha256 = hash(reportBytes)
    const report = JSON.parse(reportBytes)
    summary = boundedOracleCounts(report)
    stage = 'DRIVER_RESULT'
    requireOracleDriverResult(child)
    stage = 'EXACT_THREE_REPORT'
    summary = validateFullOracleReport(report, path.join(moduleRoot, ORACLE_SOURCE_FILE))
    stage = 'PASS'
  } catch {
    // Caught driver, JSON, SQL, assertion and source errors never enter public diagnostics.
    process.exitCode = 1
  }
  if (publisher) {
    const receipt = { schema: 'UE_CANONICAL_ORACLE_SOURCE_REGRESSION/1', authority: 'SOURCE_ONLY_NOT_EXECUTION_OR_QUALIFICATION',
      sourceCommit: process.env.GITHUB_SHA, runId: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT,
      status: stage === 'PASS' ? 'PASS' : 'FAIL', stage, source: before ?? null, reportSha256: reportSha256 ?? null,
      counts: summary ?? null, driverSucceeded: Boolean(child && child.code === 0 && child.reaped && !child.bounded && !child.timedOut &&
        !child.ioFailed && !child.spawnFailed && !child.cleanupUnverified && child.signal === null),
      rawDiagnosticsPublic: false, nativeExecuted: false, servedExecuted: false, providerExecuted: false, step2Accepted: false }
    try { publisher.publish(JSON.stringify(receipt, null, 2) + '\n') }
    catch { process.exitCode = 1 }
    finally { try { publisher.close() } catch { process.exitCode = 1 } }
  }
  console.log(stage === 'PASS' && !process.exitCode ? 'UE_CANONICAL_ORACLE_SOURCE_PASS' : 'UE_CANONICAL_ORACLE_SOURCE_FAILED')
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
