/** Synthetic gate controls only; none is actual oracle/native/served qualification evidence. */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { SOURCE_ARTIFACT_PATHS, SOURCE_PLAN_PATH, sourceArtifactReceipt } from './ue-source-artifact-contract.mjs'
import { ORACLE_SOURCE_FILE, ORACLE_SOURCE_TITLES, REQUIRED_ORACLE_GATE_SOURCES, boundedOracleCounts,
  createOwnedOracleReceiptDirectory, requireOracleDriverResult, requireOracleProducerContext, snapshotGeneratedOracleSource, validateFullOracleReport } from './ue-canonical-oracle-source-regression.mjs'

const hash = value => createHash('sha256').update(value).digest('hex')
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const expectedFile = '/synthetic-checkout/' + ORACLE_SOURCE_FILE
const emptySource = 'apps/union-eyes/backend/synthetic_gate_fixture/__init__.py'
const validReport = () => ({ success: true, numTotalTestSuites: 2, numPassedTestSuites: 2, numFailedTestSuites: 0,
  numPendingTestSuites: 0, numTotalTests: 3, numPassedTests: 3, numFailedTests: 0, numPendingTests: 0, numTodoTests: 0,
  snapshot: { added: 0, didUpdate: false, failure: false, filesAdded: 0, filesRemoved: 0, filesRemovedList: [], filesUnmatched: 0,
    filesUpdated: 0, matched: 0, total: 0, unchecked: 0, uncheckedKeysByFile: [], unmatched: 0, updated: 0 }, testResults: [{ name: expectedFile, status: 'passed', message: '',
    assertionResults: ORACLE_SOURCE_TITLES.map(title => ({ title, fullName: 'runtime schema authority oracle ' + title,
      ancestorTitles: ['runtime schema authority oracle'], status: 'passed', failureMessages: [] })) }] })
const validDriver = () => ({ code: 0, signal: null, reaped: true, bounded: false, timedOut: false, ioFailed: false, spawnFailed: false, cleanupUnverified: false })

test('accepts one exact file, three assertions and the real two-suite aggregate shape', () => {
  assert.deepEqual(validateFullOracleReport(validReport(), expectedFile), { total: 3, passed: 3, failed: 0, pending: 0, todo: 0, files: 1 })
  requireOracleDriverResult(validDriver())
})
for (const [name, change] of [
  ['failed assertion despite forged aggregate success', r => { r.testResults[0].assertionResults[0].status = 'failed' }],
  ['skipped assertion', r => { r.numPendingTests = 1 }],
  ['todo assertion', r => { r.numTodoTests = 1 }],
  ['zero collection', r => { r.numTotalTests = 0; r.numPassedTests = 0 }],
  ['unexpected aggregate suite population', r => { r.numTotalTestSuites = 3; r.numPassedTestSuites = 3 }],
  ['extra assertion', r => { r.testResults[0].assertionResults.push(r.testResults[0].assertionResults[0]) }],
  ['wrong source file', r => { r.testResults[0].name += '.other' }],
  ['substituted assertion', r => { r.testResults[0].assertionResults[0].title = 'another test' }],
  ['file collection message', r => { r.testResults[0].message = 'PRIVATE_CANARY' }],
  ['hidden assertion failure', r => { r.testResults[0].assertionResults[0].failureMessages = ['PRIVATE_CANARY'] }],
]) test('refuses ' + name, () => { const r = validReport(); change(r); assert.throws(() => validateFullOracleReport(r, expectedFile)) })
test('known nonempty error variants are refused at every report level', () => {
  for (const level of ['report', 'file', 'assertion', 'snapshot']) for (const key of ['errors', 'unhandledErrors', 'error', 'testExecError', 'message', 'stack']) {
    const r = validReport(), target = level === 'report' ? r : level === 'file' ? r.testResults[0] : level === 'assertion' ? r.testResults[0].assertionResults[0] : r.snapshot
    target[key] = [{ message: 'PRIVATE_CANARY' }]
    assert.throws(() => validateFullOracleReport(r, expectedFile), /REPORTED_ERROR|EXACT_FILE_REQUIRED/)
  }
})
test('all pinned zero-snapshot fields require exact presence, types and values', () => {
  for (const key of ['failure', 'didUpdate']) for (const value of [true, 'false', 0, null, undefined]) {
    const r = validReport(); r.snapshot[key] = value; assert.throws(() => validateFullOracleReport(r, expectedFile), /SNAPSHOT_ERROR/)
  }
  for (const key of ['added', 'filesAdded', 'filesRemoved', 'filesUnmatched', 'filesUpdated', 'matched', 'total', 'unchecked', 'unmatched', 'updated'])
    for (const value of [1, -1, '0', null, undefined]) { const r = validReport(); r.snapshot[key] = value; assert.throws(() => validateFullOracleReport(r, expectedFile), /SNAPSHOT_ERROR/) }
  for (const key of ['filesRemovedList', 'uncheckedKeysByFile']) for (const value of [['PRIVATE_CANARY'], {}, null, undefined]) {
    const r = validReport(); r.snapshot[key] = value; assert.throws(() => validateFullOracleReport(r, expectedFile), /SNAPSHOT_ERROR/)
  }
  const r = validReport(); r.numUnhandledErrors = 1; assert.throws(() => validateFullOracleReport(r, expectedFile), /REPORTED_ERROR/)
})
test('driver exit, close, timeout, overflow and cleanup are mandatory independently of the report', () => {
  for (const change of [{ code: 1 }, { signal: 'SIGTERM' }, { reaped: false }, { timedOut: true }, { bounded: true },
    { ioFailed: true }, { spawnFailed: true }, { cleanupUnverified: true }])
    assert.throws(() => requireOracleDriverResult({ ...validDriver(), ...change }))
})
test('failure projection exposes only bounded numeric counts, never error bodies', () => {
  const r = validReport(); r.numPassedTests = 2; r.numFailedTests = 1; r.errors = ['PRIVATE_CANARY']
  const result = boundedOracleCounts(r)
  assert.deepEqual(result, { total: 3, passed: 2, failed: 1, pending: 0, todo: 0, files: 1 })
  assert.ok(!JSON.stringify(result).includes('PRIVATE_CANARY'))
  assert.equal(boundedOracleCounts({ ...r, numTotalTests: '3' }), null)
  assert.equal(boundedOracleCounts({ ...r, numTotalTests: 4 }), null)
})

function fixture() {
  const directory = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'ue-oracle-source-gate-control-')))
  const root = path.join(directory, 'checkout'), artifacts = path.join(directory, 'artifacts')
  mkdirSync(root); mkdirSync(artifacts)
  const put = (file, bytes) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, bytes) }
  const command = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }, timeout: 10_000 })
  const commitments = {}
  for (const file of REQUIRED_ORACLE_GATE_SOURCES) { const bytes = 'synthetic source gate unit fixture: ' + file; put(path.join(root, file), bytes); commitments[file] = hash(bytes) }
  put(path.join(root, emptySource), ''); commitments[emptySource] = hash('')
  const plan = { contractVersion: '2.0', lineage: 'PROSPECTIVE_UE_BOOTSTRAP_V2', scope: 'UE_OPERATIONAL', sourceCommitments: commitments }
  for (const file of SOURCE_ARTIFACT_PATHS) put(path.join(root, file), file === SOURCE_PLAN_PATH ? JSON.stringify(plan) : 'previous synthetic artifact')
  command('init', '--quiet'); command('add', '.')
  command('-c', 'user.name=Synthetic source gate control', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'Synthetic gate-control preimage')
  const context = { sourceCommit: command('rev-parse', 'HEAD').trim(), runId: '123', attempt: '1' }
  for (const file of SOURCE_ARTIFACT_PATHS) put(path.join(root, file), file === SOURCE_PLAN_PATH ? JSON.stringify({ ...plan, syntheticGenerated: true }) : 'generated synthetic artifact')
  const files = SOURCE_ARTIFACT_PATHS.map(file => { const bytes = readFileSync(path.join(root, file)), copied = path.join(artifacts, 'files', file)
    mkdirSync(path.dirname(copied), { recursive: true }); copyFileSync(path.join(root, file), copied)
    return { path: file, bytes: bytes.length, sha256: hash(bytes) } })
  const receipt = sourceArtifactReceipt({ candidate: context.sourceCommit, tree: command('rev-parse', 'HEAD^{tree}').trim(), files,
    changed: [...SOURCE_ARTIFACT_PATHS], context: { repository: 'anungisa/nzila-os', runId: '123', attempt: '1', event: 'workflow_dispatch' } })
  const receiptFile = path.join(artifacts, 'source-artifact-receipt.json')
  put(receiptFile, JSON.stringify(receipt))
  return { directory, root, artifacts, context, receipt, receiptFile, put, dispose: () => rmSync(directory, { recursive: true }) }
}
test('binds an intentionally dirty forty and all exact source hashes including a legitimate empty file', () => {
  const f = fixture(); try { const a = snapshotGeneratedOracleSource(f.root, f.artifacts, f.context)
    assert.equal(a.sourceCommit, f.context.sourceCommit); assert.equal(a.sourceCommitmentCount, REQUIRED_ORACLE_GATE_SOURCES.length + 1)
    assert.deepEqual(snapshotGeneratedOracleSource(f.root, f.artifacts, f.context), a)
  } finally { f.dispose() }
})
for (const [name, change] of [
  ['stale copied-only artifact', f => f.put(path.join(f.root, SOURCE_ARTIFACT_PATHS[0]), 'different executed bytes')],
  ['altered preserved artifact', f => f.put(path.join(f.artifacts, 'files', SOURCE_ARTIFACT_PATHS[0]), 'different copied bytes')],
  ['non-artifact source drift', f => f.put(path.join(f.root, ORACLE_SOURCE_FILE), 'changed source')],
  ['untracked non-artifact input', f => f.put(path.join(f.root, 'unregistered.sql'), 'CREATE TABLE private_canary();')],
  ['other producer head', f => { f.context.sourceCommit = 'f'.repeat(40) }],
  ['other run context', f => { f.context.runId = '456' }],
  ['missing fortieth artifact', f => { f.receipt.files.pop(); f.put(f.receiptFile, JSON.stringify(f.receipt)) }],
  ['unproved execution authority', f => { f.receipt.nativeExecuted = true; f.put(f.receiptFile, JSON.stringify(f.receipt)) }],
  ['symlinked executed artifact', f => { const file = path.join(f.root, SOURCE_ARTIFACT_PATHS[0]); unlinkSync(file); symlinkSync(path.join(f.artifacts, 'files', SOURCE_ARTIFACT_PATHS[0]), file) }],
]) test('source binding refuses ' + name, () => { const f = fixture(); try { change(f)
  assert.throws(() => snapshotGeneratedOracleSource(f.root, f.artifacts, f.context))
} finally { f.dispose() } })
test('altered formerly empty source fails its exact committed hash check', () => {
  const f = fixture(); try { f.put(path.join(f.root, emptySource), 'unexpected bytes')
    assert.throws(() => snapshotGeneratedOracleSource(f.root, f.artifacts, f.context), /SOURCE_COMMITMENT_DRIFT/)
  } finally { f.dispose() }
})
test('missing empty source fails the actual source read rather than being treated as an empty value', () => {
  const f = fixture(); try { unlinkSync(path.join(f.root, emptySource))
    assert.throws(() => snapshotGeneratedOracleSource(f.root, f.artifacts, f.context), { code: 'ENOENT' })
  } finally { f.dispose() }
})
test('before-after source snapshot detects generated output mutation after successful initial admission', () => {
  const f = fixture(); try { const before = snapshotGeneratedOracleSource(f.root, f.artifacts, f.context)
    f.put(path.join(f.root, SOURCE_ARTIFACT_PATHS[0]), 'later mutation')
    assert.throws(() => assert.deepEqual(snapshotGeneratedOracleSource(f.root, f.artifacts, f.context), before))
  } finally { f.dispose() }
})

const contextEnvironment = root => ({ GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_JOB: 'source-artifacts', GITHUB_REPOSITORY: 'anungisa/nzila-os',
  GITHUB_ACTOR: 'anungisa', GITHUB_TRIGGERING_ACTOR: 'anungisa', GITHUB_SHA: 'a'.repeat(40), GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '1', RUNNER_OS: 'Linux', GITHUB_WORKSPACE: root })
test('unsupported direct contexts are refused before runtime preparation', () => {
  const root = realpathSync(os.tmpdir()), env = contextEnvironment(root)
  requireOracleProducerContext(env, root)
  for (const change of [{ GITHUB_ACTIONS: 'false' }, { GITHUB_EVENT_NAME: 'pull_request' }, { GITHUB_JOB: 'provenance' },
    { GITHUB_REPOSITORY: 'other/repo' }, { GITHUB_ACTOR: 'other' }, { GITHUB_TRIGGERING_ACTOR: 'other' }, { GITHUB_SHA: 'bad' }])
    assert.throws(() => requireOracleProducerContext({ ...env, ...change }, root))
})
test('actual unsupported CLI prints only a fixed failure and creates no evidence directory', () => {
  const directory = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'ue-oracle-cli-refusal-')))
  try {
    const result = spawnSync(process.execPath, ['--require', path.join(repo, 'tooling/scripts/lib/ue-private-qualification-preload.cjs'),
      path.join(repo, 'tooling/scripts/lib/ue-canonical-oracle-source-regression.mjs')], { cwd: repo, encoding: 'utf8', timeout: 10_000,
      env: { ...process.env, GITHUB_ACTIONS: 'false', GITHUB_SHA: 'PRIVATE_CANARY', RUNNER_TEMP: directory } })
    assert.equal(result.status, 1); assert.equal(result.stdout, 'UE_CANONICAL_ORACLE_SOURCE_FAILED\n'); assert.equal(result.stderr, '')
    assert.deepEqual(readdirSync(directory), [])
  } finally { rmSync(directory, { recursive: true }) }
})
test('actual CLI preserves a preexisting safe-output directory and refuses before the test driver', () => {
  const directory = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'ue-oracle-cli-custody-')))
  const safe = path.join(directory, 'ue-canonical-oracle-source-safe'); mkdirSync(safe, { mode: 0o700 })
  const sentinel = path.join(safe, 'keep'); writeFileSync(sentinel, 'PRIVATE_CANARY', { mode: 0o600 })
  try {
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim()
    const result = spawnSync(process.execPath, [path.join(repo, 'tooling/scripts/lib/ue-canonical-oracle-source-regression.mjs')], {
      cwd: repo, encoding: 'utf8', timeout: 10_000, env: { ...process.env, ...contextEnvironment(repo), GITHUB_SHA: head, RUNNER_TEMP: directory } })
    assert.equal(result.status, 1); assert.equal(result.stdout, 'UE_CANONICAL_ORACLE_SOURCE_FAILED\n'); assert.equal(result.stderr, '')
    assert.equal(readFileSync(sentinel, 'utf8'), 'PRIVATE_CANARY'); assert.deepEqual(readdirSync(safe), ['keep'])
    assert.deepEqual(readdirSync(directory), ['ue-canonical-oracle-source-safe'])
  } finally { rmSync(directory, { recursive: true }) }
})
test('owned receipt descriptor creates one exclusive private bounded file', () => {
  const directory = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'ue-oracle-receipt-publisher-')))
  const safe = path.join(directory, 'safe'), publisher = createOwnedOracleReceiptDirectory(safe)
  try {
    assert.throws(() => publisher.publish('x'.repeat(32 * 1024 + 1)), /BOUNDED_RECEIPT_REQUIRED/)
    publisher.publish('{"status":"synthetic"}\n')
    assert.equal(readFileSync(path.join(safe, 'receipt.json'), 'utf8'), '{"status":"synthetic"}\n')
    assert.equal(lstatSync(path.join(safe, 'receipt.json')).mode & 0o777, 0o600)
    assert.throws(() => publisher.publish('replacement'), { code: 'EEXIST' })
  } finally { publisher.close(); rmSync(directory, { recursive: true }) }
})
for (const symlink of [false, true]) test('receipt publication refuses a renamed directory with ' + (symlink ? 'symlink' : 'directory') + ' replacement', () => {
  const directory = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'ue-oracle-receipt-custody-')))
  const safe = path.join(directory, 'safe'), retained = path.join(directory, 'retained'), replacement = path.join(directory, 'replacement')
  const publisher = createOwnedOracleReceiptDirectory(safe)
  try {
    renameSync(safe, retained)
    if (symlink) { mkdirSync(replacement, { mode: 0o700 }); symlinkSync(replacement, safe) }
    else mkdirSync(safe, { mode: 0o700 })
    assert.throws(() => publisher.publish('PRIVATE_CANARY'), /OWNED_RECEIPT_DIRECTORY_REQUIRED/)
    assert.deepEqual(readdirSync(retained), [])
    assert.deepEqual(readdirSync(symlink ? replacement : safe), [])
  } finally { publisher.close(); rmSync(directory, { recursive: true }) }
})
test('actual private executor keeps synthetic output private and refuses a bounded overflow', async () => {
  const { capturePrivateC01Child } = createRequire(import.meta.url)('./ue-c01-private-run.cjs')
  for (const overflow of [false, true]) {
    const directory = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'ue-oracle-private-capture-'))); chmodSync(directory, 0o700)
    let result
    try {
      result = await capturePrivateC01Child({ command: process.execPath, args: ['-e', overflow ? "process.stdout.write('x'.repeat(65536))" : "console.log('PRIVATE_CANARY')"],
        cwd: repo, env: process.env, directory, maxBytes: 1024, timeoutMs: 5000 })
      assert.equal(lstatSync(path.join(directory, 'diagnostics.log')).mode & 0o077, 0)
      if (overflow) { assert.equal(result.bounded, true); assert.throws(() => requireOracleDriverResult(result)); assert.ok(result.bytes <= 1024) }
      else { requireOracleDriverResult(result); assert.match(readFileSync(path.join(directory, 'diagnostics.log'), 'utf8'), /PRIVATE_CANARY/) }
    } finally { if (result?.reaped) rmSync(directory, { recursive: true }) }
  }
})
