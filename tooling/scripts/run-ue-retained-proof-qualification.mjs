/** Genuine CR25 original retry and three restored owned served profiles.
 * The complete programme stays on one disposable runner. Private physical
 * backups, auth material and vault keys never enter the public artifact set.
 */
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, closeSync, constants, copyFileSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import pg from 'pg'
import { UE_DISPOSABLE_MISSION } from './lib/ue-disposable-container-ownership.mjs'
import { prepareQualifiedServedBuild, startPreparedServedNext, writeOwnedServedRuntimeAdmission } from './lib/ue-served-runtime-admission.mjs'
import { requirePrivateQualificationEnvironment } from './lib/ue-private-qualification-environment.cjs'
import { assertPrivateQualifiedCleanup } from './lib/ue-c01-private-run.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url)), app = path.join(root, 'apps/union-eyes')
const self = fileURLToPath(import.meta.url), require = createRequire(import.meta.url)
const stateRoot = path.join(root, '.ue-runtime'), output = path.join(root, 'artifacts/ue-retained-proof')
const sourceId = 'retained-origin', profiles = ['desktop', 'tablet', 'mobile']
const sourceState = path.join(stateRoot, 'runs', sourceId), sourcePort = 55530, redisPort = 56530
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const write = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
const git = (...args) => execFileSync('git', ['--no-optional-locks', '-c', 'core.checkStat=minimal', '-c', 'core.trustctime=false', '-c', 'core.fsmonitor=false', ...args], { cwd: root, encoding: 'utf8', timeout: 30000 }).trim()
const run = (binary, args, options = {}) => {
  const result = execFileSync(binary, args, { cwd: root, timeout: 120000, stdio: ['ignore', 'pipe', 'pipe'], ...options })
  return result?.toString().trim() ?? ''
}
const runtimeArgs = (id, port, command) => [path.join(root, 'tooling/scripts/ue-runtime-up.mjs'), command,
  '--canonical-current', '--fresh', '--postgres-version', '16', '--runtime-id', id, '--port-db', String(port), '--port-app', '3012', '--redis', '--port-redis', String(redisPort), '--prod']
const baseEnv = () => ({ ...process.env, TSX_TSCONFIG_PATH: path.join(app, 'tsconfig.json') })
const runtimeEnvironment = (id, port) => JSON.parse(run(process.execPath, ['--import', 'tsx', ...runtimeArgs(id, port, 'env')], { env: baseEnv() }))
const operatorUrl = environment => { const url = new URL(environment.DATABASE_URL); url.username = 'uev2admin';
  const origin = JSON.parse(readFileSync(path.join(stateRoot, 'secrets.json'))); url.password = origin.db; return url.toString() }
const container = id => 'ue-runtime-pg-' + id
const inspect = id => JSON.parse(run('docker', ['inspect', container(id)]))[0]
const children = new Set(), ownedContainers = new Map(), attemptedContainers = new Map()
const programmeStarted = Date.now()
const processStartTicks = pid => { const text = readFileSync('/proc/' + pid + '/stat', 'utf8'); return text.slice(text.lastIndexOf(')') + 2).trim().split(/\s+/)[19] }
function processGroupMembers(group) {
  assert.ok(Number.isInteger(group) && group > 1)
  const members = []
  for (const name of readdirSync('/proc').filter(name => /^\d+$/.test(name))) {
    try {
      const text = readFileSync('/proc/' + name + '/stat', 'utf8'), fields = text.slice(text.lastIndexOf(')') + 2).trim().split(/\s+/)
      if (Number(fields[2]) === group) members.push(Number(name))
    } catch (error) { if (!['ENOENT', 'ESRCH'].includes(error.code)) throw error }
  }
  return members
}
function nextProcessIdentity(pid) {
  try {
    const text = readFileSync('/proc/' + pid + '/stat', 'utf8'), fields = text.slice(text.lastIndexOf(')') + 2).trim().split(/\s+/)
    return { pid, startedTicks: fields[19], group: Number(fields[2]), executable: realpathSync('/proc/' + pid + '/exe'),
      cwd: realpathSync('/proc/' + pid + '/cwd'), command: readFileSync('/proc/' + pid + '/cmdline').toString().split('\0').filter(Boolean) }
  } catch (error) { if (['ENOENT', 'ESRCH'].includes(error.code)) return null; throw error }
}
/** Source contract only: a vanished leader never proves its descendants exited.
 * This pure decision is re-evaluated against actual /proc immediately before a
 * signal; uncertain or changed identity preserves all owned databases. */
export function retainedNextCleanupDecision(record, expected, actual, groupMembers) {
  assert.equal(record.candidate, expected.candidate)
  assert.ok(Number.isSafeInteger(record.pid) && record.pid > 1 && /^[0-9]+$/.test(record.startedTicks))
  assert.equal(record.origin, 'http://127.0.0.1:' + expected.port)
  assert.equal(record.executable, expected.executable)
  assert.ok(Array.isArray(groupMembers) && groupMembers.every(pid => Number.isSafeInteger(pid) && pid > 1))
  if (!actual) { assert.equal(groupMembers.length, 0, 'OWNED_NEXT_DESCENDANTS_REMAIN_DATABASE_PRESERVED'); return 'EMPTY' }
  assert.equal(actual.pid, record.pid); assert.equal(actual.startedTicks, record.startedTicks, 'OWNED_NEXT_PID_REUSED_DATABASE_PRESERVED')
  assert.equal(actual.group, record.pid); assert.equal(actual.executable, record.executable); assert.equal(actual.cwd, expected.app)
  assert.ok(groupMembers.includes(record.pid), 'OWNED_NEXT_GROUP_OBSERVATION_REQUIRED')
  const argv = [expected.node, expected.next, 'start', '--hostname', '127.0.0.1', '--port', String(expected.port)]
  assert.ok(JSON.stringify(actual.command) === JSON.stringify(argv) || actual.command.length === 1 && /^next-server \(v[0-9.]+\)$/.test(actual.command[0]))
  return 'SIGNAL_OWNED_LEADER'
}
async function stopRecordedNext(record, port) {
  const expected = { candidate: process.env.UE_RETAINED_EXPECTED_SOURCE_SHA, port, executable: realpathSync(process.execPath),
    node: process.execPath, next: require.resolve('next/dist/bin/next'), app: realpathSync(app) }
  const decision = () => retainedNextCleanupDecision(record, expected, nextProcessIdentity(record.pid), processGroupMembers(record.pid))
  if (decision() === 'EMPTY') return
  // Signal only the source-owned leader. If it disappears while descendants
  // survive, refuse any further signal and keep the database for recovery.
  if (decision() === 'SIGNAL_OWNED_LEADER') {
    try { process.kill(record.pid, 'SIGTERM') } catch (error) { if (error.code !== 'ESRCH') throw error }
  }
  try { await waitFor(() => assert.equal(decision(), 'EMPTY'), 10000) }
  catch {
    if (decision() === 'SIGNAL_OWNED_LEADER') {
      try { process.kill(record.pid, 'SIGKILL') } catch (error) { if (error.code !== 'ESRCH') throw error }
    }
    await waitFor(() => assert.equal(decision(), 'EMPTY'), 5000)
  }
}
function remainingBudget(reserveMs = 180000) {
  const remaining = Date.parse(process.env.UE_RETAINED_JOB_STARTED_AT ?? '') + 360 * 60000 - Date.now() - reserveMs
  assert.ok(Number.isFinite(remaining) && remaining > 0, 'Owned job budget exhausted; partial evidence retained')
  return remaining
}
let admitted = false
function launch(binary, args, env, log, timeoutMs) {
  const fd = openSync(log, constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW, 0o600)
  let child
  try { child = spawn(binary, args, { cwd: root, env, stdio: ['ignore', fd, fd] }) } finally { closeSync(fd) }
  children.add(child)
  const timer = setTimeout(() => child.kill('SIGTERM'), timeoutMs)
  const completion = new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', (code, signal) => { clearTimeout(timer); children.delete(child); if (code === 0 && !signal) resolve(); else reject(Error('OWNED_RETAINED_SUBPROGRAMME_FAILED_PROGRESS_RETAINED')) })
  })
  // An early failure is observed by Promise.all below, without an unhandled
  // rejection while the other genuinely long-running programme continues.
  completion.catch(() => {})
  return { child, completion }
}
async function database(url, operation) {
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 10000, query_timeout: 120000 })
  await client.connect(); try { return await operation(client) } finally { await client.end() }
}
async function waitFor(fn, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    try { return await fn() } catch (error) { if (Date.now() >= deadline) throw error }
    await new Promise(resolve => setTimeout(resolve, 250))
  }
}
export function validateRetainedProfileResults(report, profile) {
  assert.ok(profiles.includes(profile))
  const manifest = JSON.parse(readFileSync(path.join(app, 'e2e/helpers/served-phase-manifest.json')))
  const phase = manifest.phases['proof-recovery-enabled-' + profile]
  assert.equal(phase.expectedInstances, 4)
  assert.equal(report.stats?.expected, 4); assert.equal(report.stats?.unexpected, 0)
  assert.equal(report.stats?.flaky, 0); assert.equal(report.stats?.skipped, 0); assert.ok(!report.errors?.length)
  assert.ok(report.config?.configFile?.replaceAll('\\', '/').endsWith('/' + phase.config))
  assert.ok(report.config.retries === undefined || report.config.retries === 0)
  const tests = []
  const visit = (suite, parents = []) => {
    const titles = [...parents, suite.title]
    for (const spec of suite.specs ?? []) for (const test of spec.tests ?? []) {
      const file = String(spec.file ?? '').replaceAll('\\', '/')
      const source = phase.files.filter(expected => file === expected || file.endsWith('/' + expected) || file === expected.replace(/^e2e\/[^/]+\//, '') || file === expected.replace(/^e2e\//, ''))
      assert.equal(source.length, 1, 'Exact frozen recovery scenario file required')
      tests.push({ test, assertion: { project: test.projectName, file: source[0], titlePath: [...titles.slice(1), spec.title] } })
    }
    for (const child of suite.suites ?? []) visit(child, titles)
  }
  for (const suite of report.suites ?? []) visit(suite)
  assert.equal(tests.length, 4)
  const actual = tests.map(item => JSON.stringify(item.assertion)).sort(), expected = phase.assertions.map(item => JSON.stringify(item)).sort()
  assert.equal(new Set(actual).size, 4); assert.deepEqual(actual, expected, 'Exact four frozen recovery assertions required')
  for (const { test } of tests) {
    assert.equal(test.projectName, 'enabled-' + profile); assert.equal(test.status, 'expected'); assert.equal(test.expectedStatus, 'passed')
    assert.equal(test.repeatEachIndex ?? 0, 0)
    assert.equal(test.results?.length, 1); assert.equal(test.results[0].status, 'passed'); assert.equal(test.results[0].retry, 0)
  }
}
/** What a stopped profile may say in public: the stage, the source line of this programme, and which source-owned
 * scenarios did not pass, at which line of the public test. Never a message: those can quote private state. */
export function retainedProfileStop({ profile, stage, error, report }) {
  const sourceLine = value => {
    const found = /(run-ue-retained-proof-qualification\.mjs|[A-Za-z0-9.-]+\.(?:spec\.ts|ts|mts|mjs))(?:\?[^:)]*)?:(\d+)/.exec(String(value ?? ''))
    return found ? found[1] + ':' + found[2] : 'unknown'
  }
  const stopped = []
  const visit = suite => {
    for (const spec of suite.specs ?? []) for (const test of spec.tests ?? []) for (const result of test.results ?? [])
      if (result.status !== 'passed') stopped.push({ title: String(spec.title).slice(0, 200), status: String(result.status),
        at: result.error?.location ? path.basename(String(result.error.location.file)) + ':' + Number(result.error.location.line) : sourceLine(result.error?.stack) })
    for (const child of suite.suites ?? []) visit(child)
  }
  for (const suite of report?.suites ?? []) visit(suite)
  return { schema: 'ue.retained-profile-stop.v1', profile, stage, at: sourceLine(error?.stack), scenarios: stopped }
}
export function retainedQualificationAdmission(env) {
  assert.equal(process.platform, 'linux', 'Actual Linux hosted qualification only')
  assert.equal(env.GITHUB_ACTIONS, 'true'); assert.equal(env.GITHUB_REPOSITORY, 'anungisa/nzila-os')
  assert.equal(env.RUNNER_ENVIRONMENT, 'github-hosted'); assert.equal(env.RUNNER_OS, 'Linux')
  assert.equal(env.GITHUB_JOB, 'retained-proof-recovery')
  assert.equal(env.UE_RETAINED_PROOF_EXECUTION, 'actual-original-retries-and-three-fresh-physical-restores-v1')
  assert.match(env.UE_RETAINED_EXPECTED_SOURCE_SHA ?? '', /^[a-f0-9]{40}$/)
  assert.equal(git('rev-parse', 'HEAD'), env.UE_RETAINED_EXPECTED_SOURCE_SHA)
  assert.equal(git('status', '--porcelain', '--untracked-files=all'), '')
  return env.UE_RETAINED_EXPECTED_SOURCE_SHA
}
async function observation(id, environment) {
  const file = path.join(environment.UE_RUNTIME_STATE_DIR, 'native-' + randomUUID() + '.json')
  run(process.execPath, ['--import', 'tsx', path.join(root, 'tooling/scripts/capture-ue-native-admission.mts'), '--runtime-id', id, '--out', file],
    { env: { ...baseEnv(), UE_NATIVE_TEMPLATE_URL: operatorUrl(environment) }, timeout: 180000 })
  const measured = JSON.parse(readFileSync(file))
  const lineage = require(path.join(app, 'e2e/proof-recovery-enabled/producer-lineage-contract.ts'))
  const physical = await database(operatorUrl(environment), async client => ({
    systemIdentifier: String((await client.query('SELECT system_identifier::text FROM pg_control_system()')).rows[0].system_identifier),
    producerLineageSha256: await lineage.readRetainedProducerLineage(client),
  }))
  return { databaseFingerprint: hash('127.0.0.1:' + measured.target.port + '/ue_v2_clean_runtime'), containerId: measured.docker.id,
    observedCatalogueSha256: measured.postgres.observedCatalogueSha256, ...physical }
}
async function profileChild(configFile) {
  assert.ok(configFile.startsWith(sourceState + path.sep)); const stat = lstatSync(configFile)
  assert.equal(realpathSync(configFile), configFile); assert.equal(realpathSync(sourceState), sourceState)
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && !(stat.mode & 0o077))
  const config = JSON.parse(readFileSync(configFile)), { profile, candidate, environment, id, origin } = config
  assert.ok(profiles.includes(profile)); assert.equal(candidate, retainedQualificationAdmission(process.env))
  let stage = 'capacity'
  const safe = require(path.join(app, 'e2e/proof-recovery-enabled/producer-lineage-host.ts'))
  safe.assertPrivateProducerDirectory(environment.UE_RUNTIME_STATE_DIR); safe.assertPrivateProducerFile(config.custodyFile)
  writeFileSync(path.join(output, profile + '.before-build-capacity.json'), run(process.execPath, [path.join(root, 'tooling/scripts/prepare-ue-hosted-capacity.mjs'), '--apply'], { env: baseEnv(), timeout: 420000 }) + '\n', { flag: 'wx', mode: 0o600 })
  stage = 'prepare-build'
  const prepared = await prepareQualifiedServedBuild({ stateDirectory: environment.UE_RUNTIME_STATE_DIR, sourceSha: candidate,
    engineeringDirectory: path.join(root, 'artifacts/ue-v2-next-ci'), operatorUrl: operatorUrl(environment) })
  // All three preparations complete before any Next child starts. Each opaque
  // handle verifies identical retained executable bytes at admission.
  write(path.join(environment.UE_RUNTIME_STATE_DIR, 'prepared.json'), { profile, candidate, runtimeArtifact: prepared.runtimeArtifact })
  await waitFor(() => { assert.ok(existsSync(path.join(sourceState, 'all-profiles-prepared.json'))) }, 180000)
  stage = 'start-application'
  const launchIntent = path.join(environment.UE_RUNTIME_STATE_DIR, 'next-launch-intent.json')
  write(launchIntent, { candidate, profile, origin })
  let pid, record
  try {
    pid = startPreparedServedNext({ prepared, origin, environment, logFile: path.join(environment.UE_RUNTIME_STATE_DIR, 'app.log') })
    assert.ok(Number.isSafeInteger(pid) && pid > 1, 'ACTUAL_NEXT_CHILD_IDENTITY_REQUIRED')
    record = { candidate, pid, origin, startedTicks: processStartTicks(pid), executable: realpathSync(process.execPath) }
    write(path.join(environment.UE_RUNTIME_STATE_DIR, 'next-process.json'), record)
    await waitFor(async () => { const response = await fetch(new URL('/api/ready', origin), { signal: AbortSignal.timeout(10000) });
      const body = await response.json(); assert.ok(response.ok && body.checks?.fieldEncryption === 'ok') }, Math.min(480000, remainingBudget()))
    stage = 'admit-runtime'
    const admission = await writeOwnedServedRuntimeAdmission({ prepared, pid, origin })
    const profileState = environment.UE_RUNTIME_STATE_DIR, fixture = path.join(profileState, 'served-manifest.json'), phaseId = 'proof-recovery-enabled-' + profile, report = path.join(profileState, 'served-phase-' + phaseId + '.json')
    const testing = { ...baseEnv(), ...environment, UE_RUNTIME_OPERATOR_DATABASE_URL: operatorUrl(environment),
      UE_RUNTIME_POSTGRES_CONTAINER_ID: inspect(id).Id, UE_RUNTIME_OWNER_TOKEN_FILE: path.join(stateRoot, 'runtime-owner.txt'),
      UE_PROOF_RECOVERY_SERVED_ACCEPTANCE: 'owned-enabled-v1', UE_PROOF_RECOVERY_VIEWPORT_PROFILE: profile,
      UE_PROOF_RECOVERY_SERVED_FIXTURE: fixture, UE_PROOF_RECOVERY_SERVED_REPORT: report,
      UE_PROOF_RECOVERY_SERVED_ARTIFACTS: path.join(profileState, 'browser-artifacts'),
      UE_PROOF_RECOVERY_EXPECTED_ARTIFACT_ID: admission.runtimeBinding.servedBuild.artifactId,
      UE_PROOF_RECOVERY_CLONE_CUSTODY_FILE: config.custodyFile, UE_RUNTIME_CANDIDATE_SHA: candidate }
    stage = 'prepare-manifest'
    run(process.execPath, ['--import', 'tsx', path.join(app, 'e2e/proof-recovery-enabled/prepare-manifest.ts'),
      path.join(sourceState, 'retained-original-producers', profile + '.producer-input.json'), fixture], { env: testing, timeout: 180000 })
    stage = 'served-phase'
    run(process.execPath, ['--import', 'tsx', path.join(app, 'e2e/helpers/run-served-phase.ts'), '--run-owned', phaseId],
      { cwd: root, env: testing, timeout: Math.min(15 * 60000, remainingBudget()) })
    copyFileSync(path.join(profileState, 'served-phase-' + phaseId + '.receipt.json'), path.join(output, profile + '.phase-receipt.json'))
    validateRetainedProfileResults(JSON.parse(readFileSync(report)), profile)
    copyFileSync(report, path.join(output, profile + '.playwright.json'))
    copyFileSync(admission.bindingFile.path, path.join(output, profile + '.served-admission.json'))
    copyFileSync(config.custodyFile, path.join(output, profile + '.physical-restore.json'))
  } catch (error) {
    // Without this, five hours of work end in one fixed sentence that names neither the profile nor the stage.
    const file = path.join(environment.UE_RUNTIME_STATE_DIR, 'served-phase-proof-recovery-enabled-' + profile + '.json')
    let report
    try { report = JSON.parse(readFileSync(file, 'utf8')) } catch { report = undefined }
    write(path.join(output, profile + '.stopped.json'), retainedProfileStop({ profile, stage, error, report }))
    throw error
  } finally {
    assertPrivateQualifiedCleanup(environment.UE_RUNTIME_STATE_DIR)
    if (record) await stopRecordedNext(record, Number(new URL(origin).port))
    else {
      assert.ok(Number.isSafeInteger(pid) && pid > 1, 'NEXT_START_OWNERSHIP_UNCERTAIN_DATABASE_PRESERVED')
      await waitFor(() => assert.equal(processGroupMembers(pid).length, 0, 'NEXT_START_GROUP_UNCERTAIN_DATABASE_PRESERVED'), 5000)
    }
    write(path.join(environment.UE_RUNTIME_STATE_DIR, 'next-group-empty.json'), { candidate, pid, origin, groupEmpty: true })
  }
}
async function main() {
  const candidate = retainedQualificationAdmission(process.env)
  admitted = true
  assert.ok(!existsSync(sourceState) && !existsSync(output), 'New private retained programme namespace required')
  assert.equal(realpathSync(root), root.replace(/\/$/, '')); assert.equal(realpathSync(path.dirname(output)), path.dirname(output))
  mkdirSync(output, { recursive: true, mode: 0o700 })
  for (const id of [sourceId, ...profiles.map(profile => 'retained-' + profile)])
    assert.equal(run('docker', ['ps', '-aq', '--filter', 'name=^/' + container(id) + '$']), '', 'Fresh owned container names required')
  if (existsSync(stateRoot)) { assert.equal(realpathSync(stateRoot), stateRoot); const state = lstatSync(stateRoot); assert.ok(state.isDirectory() && !state.isSymbolicLink() && !(state.mode & 0o077)) }
  attemptedContainers.set(container(sourceId), { since: Date.now(), port: sourcePort, redis: false })
  attemptedContainers.set('ue-runtime-redis-' + sourceId, { since: Date.now(), port: redisPort, redis: true })
  run(process.execPath, ['--import', 'tsx', ...runtimeArgs(sourceId, sourcePort, 'db')], { env: baseEnv(), timeout: 35 * 60000 })
  ownedContainers.set(container(sourceId), inspect(sourceId).Id)
  ownedContainers.set('ue-runtime-redis-' + sourceId, run('docker', ['inspect', '--format', '{{.Id}}', 'ue-runtime-redis-' + sourceId]))
  const vaultLog = openSync(path.join(sourceState, 'local-vault.log'), 'a', 0o600)
  const vault = spawn(process.execPath, ['--import', 'tsx', path.join(root, 'tooling/scripts/ue-local-vault-fixture-server.mjs'), sourceState, '--retained-producer-qualification'],
    { cwd: root, env: baseEnv(), stdio: ['ignore', vaultLog, vaultLog] })
  closeSync(vaultLog)
  children.add(vault); vault.once('exit', () => children.delete(vault)); writeFileSync(path.join(sourceState, 'local-vault.pid'), String(vault.pid), { mode: 0o600, flag: 'wx' })
  await waitFor(() => { assert.ok(vault.exitCode === null); return JSON.parse(readFileSync(path.join(sourceState, 'runtime-vault.json'))) }, 30000)
  const environment = runtimeEnvironment(sourceId, sourcePort), ownerFile = path.join(stateRoot, 'runtime-owner.txt')
  const materializerEnv = { ...baseEnv(), ...environment, UE_RUNTIME_OPERATOR_DATABASE_URL: operatorUrl(environment),
    UE_RUNTIME_POSTGRES_CONTAINER_ID: inspect(sourceId).Id, UE_RUNTIME_OWNER_TOKEN_FILE: ownerFile }
  const jobStarted = Date.parse(process.env.UE_RETAINED_JOB_STARTED_AT ?? '')
  assert.ok(Number.isFinite(jobStarted) && jobStarted <= programmeStarted && programmeStarted - jobStarted < 30 * 60000, 'Actual same-job start measurement required')
  // Never enter five-hour work if constructor/setup have consumed its real job budget.
  // The unchanged worker deadline is325minutes; reserve20more for backup/profile proof and cleanup.
  assert.ok(jobStarted + 360 * 60000 - Date.now() >= 345 * 60000, 'Insufficient remaining owned hosted job time; progress retained without starting retries')
  const original = launch(process.execPath, ['--import', 'tsx', path.join(app, 'e2e/proof-recovery-enabled/materialize-producers.mts'),
    '--candidate', candidate, '--out', path.join(sourceState, 'retained-original-producers'), '--execute'], materializerEnv,
    path.join(sourceState, 'original-programme.log'), 330 * 60000)
  const engineering = launch(process.execPath, ['--import', 'tsx', path.join(app, 'scripts/bootstrap-v2/next-acceptance.ts'),
    '--ci-engineering-components', '--retain-qualified-build'], { ...baseEnv(), DOCKER_DEFAULT_PLATFORM: 'linux/amd64',
      UE_V2_EXPECTED_SOURCE_SHA: candidate, UE_V2_BROWSER_ACCEPTANCE: '1', UE_V2_AUTHENTICATED_CASEWORK_LOAD: '1',
      UE_V2_NEXT_MAX_HEAP_MB: '6144', NODE_OPTIONS: '--max-old-space-size=2048' }, path.join(sourceState, 'engineering-programme.log'), 75 * 60000)
  await Promise.all([original.completion, engineering.completion])
  for (const file of ['actual-original-worker.jsonl', 'actual-outage-http.jsonl', 'outage-transport.json', 'producer-cohort.json'])
    copyFileSync(path.join(sourceState, 'retained-original-producers', file), path.join(output, file))
  const before = await observation(sourceId, environment), archive = path.join(sourceState, 'physical-backup')
  mkdirSync(archive, { mode: 0o700 })
  assert.ok(remainingBudget() >= 10 * 60000, 'Insufficient real time for backup and fresh served evidence')
  run('docker', ['exec', container(sourceId), 'pg_basebackup', '-h', '127.0.0.1', '-U', 'uev2admin', '-D', '/tmp/ue-retained-physical-backup', '-Ft', '-Xs', '-c', 'fast'], { timeout: Math.min(10 * 60000, remainingBudget(10 * 60000)) })
  run('docker', ['cp', container(sourceId) + ':/tmp/ue-retained-physical-backup/.', archive], { timeout: Math.min(10 * 60000, remainingBudget(10 * 60000)) })
  assert.deepEqual(readdirSync(archive).sort(), ['backup_manifest', 'base.tar', 'pg_wal.tar'])
  const inventory = readdirSync(archive).sort().map(name => { const file = path.join(archive, name), stat = lstatSync(file);
    assert.ok(stat.isFile() && !stat.isSymbolicLink()); chmodSync(file, 0o600); return { name, bytes: stat.size, sha256: hash(readFileSync(file)) } })
  for (const file of readdirSync(path.join(sourceState, 'retained-original-producers')).filter(name => name.endsWith('.producer.json')))
    copyFileSync(path.join(sourceState, 'retained-original-producers', file), path.join(output, file))
  write(path.join(output, 'physical-backup-inventory.json'), { backupKind: 'pg_basebackup_Xs', files: inventory, archiveSha256: hash(JSON.stringify(inventory)), rawArchiveUploaded: false })
  const archiveSha256 = hash(JSON.stringify(inventory)), image = inspect(sourceId).Config.Image, owner = readFileSync(ownerFile, 'utf8').trim()
  assert.deepEqual(await observation(sourceId, environment), before, 'Source identity or original producer lineage changed during backup')
  const configs = []
  for (const [index, profile] of profiles.entries()) {
    const id = 'retained-' + profile, port = sourcePort + index + 1, appPort = 3013 + index
    const state = path.join(stateRoot, 'runs', id); mkdirSync(state, { mode: 0o700 })
    // Restore the actual physical backup into an empty owned memory allocation.
    // No historical row, timestamp, receipt, password or retry is rewritten.
    const createdId = run('docker', ['run', '-d', '--name', container(id), '--label', 'nzila.mission=' + UE_DISPOSABLE_MISSION,
      '--label', 'nzila.qualification-owner=' + owner, '--memory', '2g', '--cpus', '1',
      '--tmpfs', '/var/lib/postgresql/data:rw,size=768m', '--mount', 'type=bind,src=' + archive + ',dst=/owned-archive,readonly',
      '-p', '127.0.0.1:' + port + ':5432', '--entrypoint', 'bash', image, '-euc',
      'test -z "$(ls -A /var/lib/postgresql/data)"; tar -xf /owned-archive/base.tar -C /var/lib/postgresql/data; mkdir -p /var/lib/postgresql/data/pg_wal; tar -xf /owned-archive/pg_wal.tar -C /var/lib/postgresql/data/pg_wal; cp /owned-archive/backup_manifest /var/lib/postgresql/data/backup_manifest; pg_verifybackup /var/lib/postgresql/data; chown -R postgres:postgres /var/lib/postgresql/data; chmod 0700 /var/lib/postgresql/data; exec docker-entrypoint.sh postgres'])
    assert.match(createdId, /^[a-f0-9]{64}$/); ownedContainers.set(container(id), createdId)
    assert.equal(inspect(id).Id, createdId)
    const vaultManifest = JSON.parse(readFileSync(path.join(sourceState, 'runtime-vault.json')))
    copyFileSync(path.join(sourceState, 'owned-vault-public-ca.pem'), path.join(state, 'owned-vault-public-ca.pem'))
    chmodSync(path.join(state, 'owned-vault-public-ca.pem'), 0o600)
    vaultManifest.environment.NODE_EXTRA_CA_CERTS = path.join(state, 'owned-vault-public-ca.pem'); write(path.join(state, 'runtime-vault.json'), vaultManifest)
    const childEnv = runtimeEnvironment(id, port)
    Object.assign(childEnv, { NEXT_PUBLIC_APP_URL: 'http://127.0.0.1:' + appPort, PLAYWRIGHT_BASE_URL: 'http://127.0.0.1:' + appPort,
      REDIS_URL: 'redis://127.0.0.1:' + redisPort + '/' + (index + 1), UE_DECISION_PROOF_RECOVERY_ENABLED: 'true',
      UE_V2_LOCAL_PORTS: [...new Set([...childEnv.UE_V2_LOCAL_PORTS.split(','), String(appPort)])].join(',') })
    const auth = JSON.parse(readFileSync(path.join(sourceState, 'fixture-auth.json')))
    auth.databaseFingerprint = hash('127.0.0.1:' + port + '/ue_v2_clean_runtime'); write(path.join(state, 'fixture-auth.json'), auth)
    await waitFor(() => database(operatorUrl(childEnv), client => client.query('SELECT 1')), 120000)
    const target = await observation(id, childEnv)
    assert.equal(target.systemIdentifier, before.systemIdentifier); assert.equal(target.observedCatalogueSha256, before.observedCatalogueSha256)
    assert.equal(target.producerLineageSha256, before.producerLineageSha256)
    const custodyFile = path.join(state, 'physical-restore.json')
    write(custodyFile, { schema: 'ue.retained-producer-physical-restore.v1', candidate,
      sourcePlanSha256: hash(readFileSync(path.join(root, 'docs/union-eyes/bootstrap-v2/UE_CANONICAL_SCHEMA_V2_SOURCE_PLAN.json'))),
      archiveSha256, backupKind: 'pg_basebackup_Xs', source: before, target, completedAt: new Date().toISOString(),
      producerFileSha256: hash(readFileSync(path.join(app, 'e2e/proof-recovery-enabled/materialize-producers.mts'))) })
    const configFile = path.join(sourceState, profile + '.private-config.json')
    write(configFile, { profile, candidate, environment: childEnv, id, origin: childEnv.PLAYWRIGHT_BASE_URL, custodyFile }); configs.push({ profile, configFile, state })
  }
  // Preparation copies/atomically hands off identical .next bytes. Serialize
  // those copies, then release all three fresh servers for parallel browser work.
  const executions = []
  for (const config of configs) {
    const execution = launch(process.execPath, ['--import', 'tsx', self, '--profile-child', config.configFile], baseEnv(), path.join(config.state, 'profile.log'), Math.min(25 * 60000, remainingBudget()))
    executions.push(execution.completion)
    await waitFor(() => { assert.ok(existsSync(path.join(config.state, 'prepared.json'))) }, 180000)
  }
  write(path.join(sourceState, 'all-profiles-prepared.json'), { candidate, profiles })
  await Promise.all(executions)
  write(path.join(output, 'receipt.json'), { schema: 'ue.actual-retained-proof-programme.v1', candidate,
    originalDecisions: 12, originalAttemptsPerDecision: 12, originalClockOrBackoffOverrides: false,
    physicalRestoreArchiveSha256: archiveSha256, profiles: profiles.map(profile => ({ profile, tests: 4, reportSha256: hash(readFileSync(path.join(output, profile + '.playwright.json'))) })),
    providerQualified: false, acceptance: 'NOT_ASSERTED', rawPrivateKeysOrArchivesUploaded: false })
}
async function cleanup() {
  if (!admitted || (!ownedContainers.size && !children.size && !attemptedContainers.size)) return
  if (existsSync(output)) for (const file of ['actual-original-worker.jsonl', 'actual-outage-http.jsonl', 'outage-transport.json', 'producer-cohort.json']) {
    const original = path.join(sourceState, 'retained-original-producers', file), selected = path.join(output, file)
    if (existsSync(original) && !existsSync(selected)) copyFileSync(original, selected)
  }
  await Promise.all([...children].map(child => new Promise(resolve => {
    if (child.exitCode !== null || child.signalCode) return resolve()
    child.once('exit', resolve); child.kill('SIGTERM')
    const timer = setTimeout(() => { child.kill('SIGKILL') }, 10000); timer.unref()
    child.once('exit', () => clearTimeout(timer))
  })))
  if (existsSync(output) && existsSync(path.join(sourceState, 'retained-original-producers')))
    for (const file of readdirSync(path.join(sourceState, 'retained-original-producers')).filter(name => name.endsWith('.producer.json'))) {
      const selected = path.join(output, file); if (!existsSync(selected)) copyFileSync(path.join(sourceState, 'retained-original-producers', file), selected)
    }
  const owner = readFileSync(path.join(stateRoot, 'runtime-owner.txt'), 'utf8').trim(), failures = []
  // A timed-out profile process may have been terminated before its finally
  // block. Stop only its exact recorded detached Next process before any DB.
  for (const [index, profile] of profiles.entries()) {
    const state = path.join(stateRoot, 'runs', 'retained-' + profile), file = path.join(state, 'next-process.json')
    const readPrivate = name => { const selected = path.join(state, name), stat = lstatSync(selected)
      assert.ok(stat.isFile() && !stat.isSymbolicLink() && !(stat.mode & 0o077)); assert.equal(stat.uid, process.getuid()); assert.equal(realpathSync(selected), selected)
      return JSON.parse(readFileSync(selected)) }
    try {
      assertPrivateQualifiedCleanup(state)
      if (!existsSync(file)) {
        if (!existsSync(path.join(state, 'next-launch-intent.json'))) continue
        const intent = readPrivate('next-launch-intent.json'), stopped = readPrivate('next-group-empty.json')
        assert.equal(intent.candidate, process.env.UE_RETAINED_EXPECTED_SOURCE_SHA); assert.equal(intent.profile, profile)
        assert.equal(intent.origin, 'http://127.0.0.1:' + (3013 + index)); assert.equal(stopped.candidate, intent.candidate); assert.equal(stopped.origin, intent.origin)
        assert.equal(stopped.groupEmpty, true); assert.ok(Number.isSafeInteger(stopped.pid) && stopped.pid > 1)
        assert.equal(processGroupMembers(stopped.pid).length, 0, 'OWNED_NEXT_DESCENDANTS_REMAIN_DATABASE_PRESERVED')
        continue
      }
      await stopRecordedNext(readPrivate('next-process.json'), 3013 + index)
    } catch (error) { failures.push(error) }
  }
  if (failures.length) throw new AggregateError(failures, 'Refused database cleanup while an owned Next child could remain live')
  // Recover only a just-attempted labelled runtime-up creation that failed
  // before its successful orchestration could return. Never delete by name alone.
  for (const [name, attempt] of attemptedContainers) if (!ownedContainers.has(name)) {
    try {
      const found = run('docker', ['ps', '--no-trunc', '-aq', '--filter', 'name=^/' + name + '$'])
      if (!found) continue
      const [actual] = JSON.parse(run('docker', ['inspect', found]))
      assert.match(found, /^[a-f0-9]{64}$/); assert.equal(actual.Id, found); assert.equal(actual.Name, '/' + name)
      assert.equal(actual.Config.Labels['nzila.mission'], UE_DISPOSABLE_MISSION); assert.equal(actual.Config.Labels['nzila.qualification-owner'], owner)
      assert.ok(Date.parse(actual.Created) >= attempt.since - 1000 && Date.parse(actual.Created) <= Date.now())
      const ports = actual.NetworkSettings.Ports?.[attempt.redis ? '6379/tcp' : '5432/tcp'] ?? actual.HostConfig.PortBindings?.[attempt.redis ? '6379/tcp' : '5432/tcp']
      assert.ok(ports?.length === 1 && ports[0].HostIp === '127.0.0.1' && Number(ports[0].HostPort) === attempt.port)
      ownedContainers.set(name, found)
    } catch (error) { failures.push(error) }
  }
  for (const [name, expectedId] of ownedContainers) {
    try {
      const [actual] = JSON.parse(run('docker', ['inspect', name]))
      assert.equal(actual.Id, expectedId); assert.equal(actual.Config.Labels['nzila.mission'], UE_DISPOSABLE_MISSION)
      assert.equal(actual.Config.Labels['nzila.qualification-owner'], owner)
      run('docker', ['rm', '-f', expectedId], { timeout: 30000 })
    } catch (error) { failures.push(error) }
  }
  if (failures.length) throw new AggregateError(failures, 'Owned retained programme cleanup failed')
}
if (process.argv[1] && path.resolve(process.argv[1]) === self) {
  requirePrivateQualificationEnvironment(process.env)
  if (process.argv[2] === '--profile-child' && process.argv.length === 4) await profileChild(process.argv[3]).catch(() => { console.error('RETAINED_PROFILE_INCOMPLETE_PRIVATE_PROGRESS_RETAINED'); process.exitCode = 1 })
  else {
    try { assert.deepEqual(process.argv.slice(2), ['--execute']); await main() }
    catch (error) {
      // Only where it stopped is public; messages can quote private state.
      const line = /run-ue-retained-proof-qualification\.mjs(?:\?[^:)]*)?:(\d+)/.exec(String(error?.stack))?.[1] ?? 'unknown'
      console.error('RETAINED_PROGRAMME_STOPPED_AT_SOURCE_LINE ' + line)
      console.error('RETAINED_PROGRAMME_REFUSED_OR_INCOMPLETE_PRIVATE_PROGRESS_RETAINED'); process.exitCode = 1
    }
    finally { try { await cleanup() } catch { console.error('RETAINED_PROGRAMME_OWNED_CLEANUP_INCOMPLETE'); process.exitCode = 1 } }
  }
}
