/** Local measured build handoff. A retained directory is never qualification by
 * itself: the unchanged full engineering artifact verifier remains mandatory.
 * The runtime issuer additionally requires an opaque in-process prepared build,
 * a real owned Next child, and a fresh canonical PostgreSQL observation. */
import assert from 'node:assert/strict'
import { createHash, createPublicKey, randomUUID } from 'node:crypto'
import { execFileSync, spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { cpSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { evaluateNativeObservation, nativeImageFromSource } from './ue-native-results-contract.mjs'

export const RETAINED_NEXT_BUILD_SCHEMA = 'UE_RETAINED_NEXT_BUILD/1'
export const OWNED_SERVED_RUNTIME_SCHEMA = 'UE_OWNED_SERVED_RUNTIME_ADMISSION/1'
export const RESTART_PREPARATION_FILES = Object.freeze(['served-phase-restart-pre-case.json', 'served-phase-restart-pre-case.receipt.json',
  'served-phase-restart-pre-mandates.json', 'served-phase-restart-pre-mandates.receipt.json',
  'journey-a-state.json', 'triage-journey-state.json', 'finance-boundary-state.json'])
const preparedBuilds = new WeakMap()
const handles = new WeakMap()
const restartLeases = new WeakMap()
const sha = value => createHash('sha256').update(value).digest('hex')
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value)
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const freeze = value => { if (value && typeof value === 'object') { for (const entry of Object.values(value)) freeze(entry); Object.freeze(value) }; return value }
const repo = () => { assert.ok(import.meta.url.startsWith('file:'), 'Live admission requires its candidate file'); return fileURLToPath(new URL('../../../', import.meta.url)) }
const privateFile = file => {
  const stat = lstatSync(file)
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && (stat.mode & 0o077) === 0, 'Private regular artifact required')
  return readFileSync(file)
}
const writePrivate = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 })

/** Matches the existing Next engineering producer's complete regular-file
 * digest. The additional inventory binds link targets and serving bytes too. */
export function measureNextBuild(directory) {
  assert.ok(lstatSync(directory).isDirectory() && !lstatSync(directory).isSymbolicLink(), 'Actual build directory required')
  const complete = createHash('sha256'), serving = [], inventory = []
  const visit = current => {
    for (const entry of readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(current, entry.name), relative = path.relative(directory, file).replaceAll('\\', '/')
      assert.ok(entry.name !== '.runtime-state' && entry.name !== 'next-process.log', 'Unexpected runtime state or process log inside executable build')
      if (entry.isDirectory()) visit(file)
      else if (entry.isFile()) {
        const bytes = readFileSync(file), row = [relative, 'file', sha(bytes)]
        complete.update(relative); complete.update(bytes); inventory.push(row)
        // Next's cache and tracing diagnostics are mutable runtime data. Every
        // executable, manifest and rendered server artifact remains bound.
        if (!/^(?:cache|diagnostics)(?:\/|$)/.test(relative) && relative !== 'trace') serving.push(row)
      } else if (entry.isSymbolicLink()) {
        const target = readlinkSync(file), resolved = path.resolve(path.dirname(file), target)
        assert.ok(resolved.startsWith(path.resolve(directory) + path.sep), `Build link escapes its retained artifact: ${relative} -> ${target}`)
        const row = [relative, 'link', target]; inventory.push(row); serving.push(row)
      } else assert.fail('Unsupported build filesystem entry')
    }
  }
  visit(directory)
  const buildId = readFileSync(path.join(directory, 'BUILD_ID'), 'utf8').trim()
  assert.ok(buildId && buildId.length <= 256, 'Actual Next BUILD_ID required')
  return { buildArtifactDigest: complete.digest('hex'), inventoryDigest: sha(JSON.stringify(inventory)),
    servingDigest: sha(JSON.stringify(serving)), buildId }
}

/** Called immediately after the actual successful build, before the first
 * server starts. This only preserves bytes; it never asserts a passing run. */
export function retainNextBuildArtifact({ buildDirectory, exportDirectory, sourceSha, executionId,
  sourceSnapshotDigest, sourcePlanDigest, sourcePlanFileSha256, boundarySourceDigest, buildArtifactDigest }) {
  assert.ok(path.isAbsolute(exportDirectory) && !existsSync(exportDirectory), 'Fresh private build export required')
  assert.match(sourceSha, /^[a-f0-9]{40}$/); assert.ok(uuid(executionId))
  for (const value of [sourceSnapshotDigest, sourcePlanDigest, sourcePlanFileSha256, boundarySourceDigest, buildArtifactDigest]) assert.ok(hash(value))
  const measured = measureNextBuild(buildDirectory)
  assert.equal(measured.buildArtifactDigest, buildArtifactDigest, 'Build changed before retention')
  mkdirSync(exportDirectory, { mode: 0o700 })
  cpSync(buildDirectory, path.join(exportDirectory, '.next'), { recursive: true, verbatimSymlinks: true })
  assert.deepEqual(measureNextBuild(path.join(exportDirectory, '.next')), measured, 'Copied build differs')
  const manifest = { schema: RETAINED_NEXT_BUILD_SCHEMA, sourceSha, executionId, sourceSnapshotDigest,
    sourcePlanDigest, sourcePlanFileSha256, boundarySourceDigest, ...measured,
    qualification: 'PRESERVED_BUILD_BYTES_ONLY_FULL_ENGINEERING_PROOF_REQUIRED' }
  writePrivate(path.join(exportDirectory, 'manifest.json'), manifest)
  return manifest
}

function sourceBindings(root, sourceSha) {
  const git = (...args) => execFileSync('git', ['--no-optional-locks', ...args], { cwd: root, encoding: 'utf8', timeout: 30_000 }).trim()
  assert.match(sourceSha, /^[a-f0-9]{40}$/)
  assert.equal(git('rev-parse', 'HEAD'), sourceSha, 'Current candidate required')
  assert.equal(git('status', '--porcelain', '--untracked-files=all'), '', 'Clean source required')
  const bytes = readFileSync(path.join(root, 'docs/union-eyes/bootstrap-v2/UE_CANONICAL_SCHEMA_V2_SOURCE_PLAN.json'))
  return { sourceSha, sourcePlanFileSha256: sha(bytes), sourcePlanDigest: sha(JSON.stringify(JSON.parse(bytes))),
    boundarySourceDigest: sha(readFileSync(path.join(root, 'apps/union-eyes/scripts/bootstrap-v2/next-network-boundary.cjs'))),
    producerSha256: sha(readFileSync(fileURLToPath(import.meta.url))),
    nativeObservationBindings: {
      expectedImage: nativeImageFromSource(readFileSync(path.join(root, 'apps/union-eyes/scripts/bootstrap-v2/native-postgres-image.ts'), 'utf8'), process.arch),
      sourceAssetFileSha256: sha(readFileSync(path.join(root, 'apps/union-eyes/db/auth/current-admission-source-contract.json'))),
      emitterSha256: sha(readFileSync(path.join(root, 'tooling/scripts/capture-ue-native-admission.mts'))),
    } }
}
function ownedState(root, stateDirectory) {
  const base = path.join(root, '.ue-runtime'), relative = path.relative(base, stateDirectory)
  assert.ok(path.isAbsolute(stateDirectory) && (relative === '' || /^runs\/[a-z0-9][a-z0-9-]{0,31}$/.test(relative.replaceAll('\\', '/'))), 'Owned runtime namespace required')
  const stat = lstatSync(stateDirectory)
  assert.ok(stat.isDirectory() && !stat.isSymbolicLink() && (stat.mode & 0o077) === 0, 'Private actual runtime state required')
  const owner = privateFile(path.join(base, 'runtime-owner.txt')).toString().trim()
  assert.match(owner, /^[a-f0-9]{32}$/)
  return { ownerSha256: sha(owner), runtimeId: relative ? path.basename(stateDirectory) : '' }
}
async function qualifiedArtifact(root, directory, sourceSha) {
  assert.equal(directory, path.join(root, 'artifacts/ue-v2-next-ci'), 'Fixed owned engineering artifact directory required')
  const source = sourceBindings(root, sourceSha)
  const receipt = JSON.parse(readFileSync(path.join(directory, 'runtime-receipt.json'), 'utf8'))
  const expected = { ...source, executionId: receipt.executionId }
  const verifier = await import(pathToFileURL(path.join(root, 'apps/union-eyes/scripts/bootstrap-v2/engineering-proof.mjs')).href)
  verifier.verifyNextEngineeringArtifacts(directory, expected)
  const retained = path.join(directory, 'retained-build'), manifestBytes = privateFile(path.join(retained, 'manifest.json'))
  const manifest = JSON.parse(manifestBytes)
  assert.equal(manifest.schema, RETAINED_NEXT_BUILD_SCHEMA)
  for (const key of ['sourceSha', 'executionId', 'sourceSnapshotDigest', 'buildArtifactDigest', 'sourcePlanDigest', 'sourcePlanFileSha256', 'boundarySourceDigest'])
    assert.equal(manifest[key], receipt[key], `Retained ${key} differs from fully qualified bytes`)
  const measured = measureNextBuild(path.join(retained, '.next'))
  for (const key of Object.keys(measured)) assert.equal(manifest[key], measured[key], `Retained ${key} changed`)
  return { directory, source, receipt, manifest, retained, manifestSha256: sha(manifestBytes),
    engineeringIndexSha256: sha(readFileSync(path.join(directory, 'raw-artifacts.json'))) }
}
export async function prepareQualifiedServedBuild({ stateDirectory, sourceSha, engineeringDirectory, operatorUrl }) {
  const root = repo(), owner = ownedState(root, stateDirectory)
  const artifact = await qualifiedArtifact(root, engineeringDirectory, sourceSha)
  const app = path.join(root, 'apps/union-eyes'), installed = path.join(app, '.next')
  const incoming = path.join(stateDirectory, 'incoming-next-' + randomUUID())
  cpSync(path.join(artifact.retained, '.next'), incoming, { recursive: true, verbatimSymlinks: true })
  assert.deepEqual(measureNextBuild(incoming), measureNextBuild(path.join(artifact.retained, '.next')))
  // Preserve the previous regenerable build before the atomic handoff.
  if (existsSync(installed)) renameSync(installed, path.join(stateDirectory, 'prior-next-' + randomUUID()))
  renameSync(incoming, installed)
  const runtimeArtifact = Object.freeze(Object.fromEntries(['executionId', 'buildArtifactDigest', 'sourceSnapshotDigest'].map(key => [key, artifact.receipt[key]])))
  const handle = Object.freeze({ sourceSha, runtimeArtifact, buildId: artifact.manifest.buildId })
  preparedBuilds.set(handle, { root, app, installed, owner, stateDirectory, artifact, operatorUrl })
  return handle
}

const PRIVATE_MAIL_KEYS = Object.freeze(['UE_MESSAGE_CLASS_QUALIFICATION_PLAN', 'UE_EMAIL_CANARY_CONFIGURATION',
  'UE_EMAIL_CANARY_INBOX_TOKEN', 'RESEND_API_KEY', 'RESEND_FROM_EMAIL'])
/** A private, expiring exact-three-class plan is the only route by which an
 * adopted synthetic mail credential enters this isolated child. This check
 * performs no provider I/O; the actual sender independently enforces the plan. */
export function qualifiedMessageClassEnvironment({ enabled, environment, sourceSha, now = Date.now() }) {
  if (!enabled || !environment.UE_MESSAGE_CLASS_QUALIFICATION_PLAN) return {}
  assert.ok(PRIVATE_MAIL_KEYS.every(key => typeof environment[key] === 'string' && environment[key].length > 0), 'Complete private owned-mail qualification inputs required')
  const filename = environment.UE_MESSAGE_CLASS_QUALIFICATION_PLAN
  assert.ok(path.isAbsolute(filename) && realpathSync(filename) === path.resolve(filename), 'Private real owned-mail plan required')
  const bytes = privateFile(filename)
  assert.ok(bytes.length > 0 && bytes.length <= 1024 * 1024, 'Bounded private owned-mail plan required')
  const plan = JSON.parse(bytes)
  assert.deepEqual(Object.keys(plan).sort(), ['schema', 'candidate', 'sourcePlanSha256', 'authorizationReference', 'syntheticRecipient', 'expiresAt', 'messages'].sort())
  assert.ok(plan.schema === 'ue.message-class-qualification-plan.v1' && plan.syntheticRecipient === true
    && /^[a-f0-9]{40}$/.test(sourceSha) && plan.candidate === sourceSha
    && typeof plan.authorizationReference === 'string' && plan.authorizationReference.length >= 3 && plan.authorizationReference.length <= 256
    && Number.isFinite(Date.parse(plan.expiresAt)) && Date.parse(plan.expiresAt) > now && Date.parse(plan.expiresAt) <= now + 24 * 3600_000,
  'Current authorized synthetic owned-mail plan required')
  assert.equal(plan.sourcePlanSha256, sha(readFileSync(path.join(repo(), 'docs/union-eyes/bootstrap-v2/UE_CANONICAL_SCHEMA_V2_SOURCE_PLAN.json'))), 'Current source-plan commitment required')
  assert.ok(Array.isArray(plan.messages) && plan.messages.length === 3)
  assert.deepEqual(plan.messages.map(value => value.messageClass).sort(), ['correspondence', 'invitation', 'reminder'])
  for (const entry of plan.messages) {
    assert.deepEqual(Object.keys(entry).sort(), ['messageClass', 'objectId'])
    assert.ok(uuid(entry.objectId) || entry.messageClass === 'invitation' && entry.objectId === null)
  }
  const config = JSON.parse(environment.UE_EMAIL_CANARY_CONFIGURATION)
  assert.deepEqual(Object.keys(config).sort(), ['schema', 'provider', 'syntheticRecipient', 'recipient', 'from', 'inboxProviderId', 'inboxOrigin', 'inboxPublicKey'].sort())
  const address = value => typeof value === 'string' && value.length <= 320 && /^[^\s<>@,]+@[^\s<>@,]+\.[^\s<>@,]+$/.test(value)
  assert.ok(config.schema === 'ue.email-canary.configuration.v1' && config.provider === 'resend' && config.syntheticRecipient === true
    && address(config.recipient) && /^ue-canary(?:[+._-][a-z0-9-]+)?@/.test(config.recipient)
    && address(config.from) && environment.RESEND_FROM_EMAIL === config.from
    && /^[a-z][a-z0-9_.-]{2,99}$/.test(config.inboxProviderId), 'Exact adopted synthetic recipient and sender required')
  const inbox = new URL(config.inboxOrigin)
  assert.ok(inbox.protocol === 'https:' && inbox.origin === config.inboxOrigin && !inbox.username && !inbox.password)
  assert.equal(createPublicKey(config.inboxPublicKey).asymmetricKeyType, 'ed25519', 'Independent adopted inbox identity required')
  assert.ok(environment.UE_EMAIL_CANARY_INBOX_TOKEN.length >= 32 && environment.UE_EMAIL_CANARY_INBOX_TOKEN.length <= 8192
    && !/[\r\n]/.test(environment.UE_EMAIL_CANARY_INBOX_TOKEN)
    && environment.RESEND_API_KEY.length >= 16 && environment.RESEND_API_KEY.length <= 8192 && !/[\r\n]/.test(environment.RESEND_API_KEY)
    && typeof environment.EVIDENCE_SEAL_KEY === 'string' && environment.EVIDENCE_SEAL_KEY.length >= 32,
  'Private adopted mail credentials required')
  return Object.fromEntries(PRIVATE_MAIL_KEYS.map(key => [key, environment[key]]))
}

/** Closed source-owned local configuration, not a qualification verdict. */
export function assertQualifiedServedEnvironment({ environment, stateDirectory, origin, operatorUrl }) {
  const required = { NODE_ENV: 'production', QA_TEST_ENV: 'true', UE_ENVIRONMENT: 'local', UE_CANONICAL_BOOTSTRAP_V2: '1',
    PLAYWRIGHT_TEST_AUTH: 'false', READY_REQUIRE_FIELD_ENCRYPTION: 'true', NODE_OPTIONS: '--max-old-space-size=6144',
    NAR_STORAGE_MODE: 'local_sandbox', NAR_SIGNING_KEY_ID: 'local-acceptance', UE_V2_LOCAL_VAULT_ALIAS: '1',
    UE_RUNTIME_STATE_DIR: stateDirectory, NEXT_PUBLIC_APP_URL: origin, PLAYWRIGHT_BASE_URL: origin,
    NODE_EXTRA_CA_CERTS: path.join(stateDirectory, 'owned-vault-public-ca.pem') }
  for (const [key, value] of Object.entries(required)) assert.equal(environment[key], value, 'Required qualified child configuration: ' + key)
  assert.ok(['true', 'false'].includes(environment.UE_DECISION_PROOF_RECOVERY_ENABLED), 'Explicit source-owned runtime profile required')
  const allowed = new Set([...Object.keys(required), 'DATABASE_URL', 'SYSTEM_DATABASE_URL', 'AUTH_DATABASE_URL', 'AUTH_SYSTEM_DATABASE_URL',
    'PLATFORM_DATABASE_URL', 'AUTH_MFA_ENCRYPTION_KEY', 'AUTH_SECRET', 'VOTING_SECRET', 'REDIS_URL', 'UE_RUNTIME_REDIS_CONTAINER',
    'NAR_SIGNING_SECRET', 'EVIDENCE_SEAL_KEY', 'NAR_LOCAL_SANDBOX_DIR', 'UE_DECISION_PROOF_RECOVERY_ENABLED',
    'AZURE_KEY_VAULT_URL', 'IDENTITY_ENDPOINT', 'IDENTITY_HEADER', 'UE_V2_LOCAL_PORTS',
    ...PRIVATE_MAIL_KEYS,
    'AZURE_STORAGE_ACCOUNT_NAME', 'AZURE_STORAGE_ACCOUNT_KEY', 'AZURE_STORAGE_BLOB_ENDPOINT', 'AZURE_BLOB_CONTAINER', 'CLAMAV_URL',
    'GITHUB_SHA', 'VERCEL_GIT_COMMIT_SHA', 'ARTIFACT_ID', 'RELEASE_ID'])
  for (const key of Object.keys(environment)) assert.ok(allowed.has(key), 'Unreviewed qualified child environment key: ' + key)
  if (PRIVATE_MAIL_KEYS.some(key => environment[key] !== undefined)) {
    assert.ok(environment.UE_MESSAGE_CLASS_QUALIFICATION_PLAN, 'Private owned-mail plan required before mail credentials')
    qualifiedMessageClassEnvironment({ enabled: true, environment, sourceSha: environment.GITHUB_SHA })
  }
  const target = new URL(operatorUrl)
  for (const [key, role] of Object.entries({ DATABASE_URL: 'ue_runtime_web', SYSTEM_DATABASE_URL: 'ue_runtime_system',
    AUTH_DATABASE_URL: 'ue_runtime_auth', AUTH_SYSTEM_DATABASE_URL: 'ue_runtime_auth_system' })) {
    const connection = new URL(environment[key])
    assert.ok(connection.protocol === target.protocol && connection.hostname === target.hostname && connection.port === target.port
      && connection.pathname === target.pathname && connection.username === role && connection.password, 'Child database differs from actual owned runtime')
  }
  const platform = new URL(environment.PLATFORM_DATABASE_URL)
  assert.ok(platform.protocol === target.protocol && platform.hostname === target.hostname && platform.port === target.port
    && platform.pathname === '/ue_platform_sandbox' && platform.username === 'ue_runtime_nar', 'Owned local sandbox ledger required')
  const vault = new URL(environment.AZURE_KEY_VAULT_URL), identity = new URL(environment.IDENTITY_ENDPOINT)
  assert.ok(vault.protocol === 'https:' && vault.hostname === 'vault.ue-v2.localhost' && Number(vault.port) > 1024 && vault.pathname === '/')
  assert.ok(identity.protocol === 'http:' && identity.hostname === '127.0.0.1' && Number(identity.port) > 1024
    && identity.pathname === '/metadata/identity/oauth2/token' && !identity.search && !identity.hash)
  assert.match(environment.IDENTITY_HEADER, /^[a-f0-9]{64}$/)
  const ports = String(environment.UE_V2_LOCAL_PORTS).split(',').map(Number)
  assert.ok(ports.every(port => Number.isSafeInteger(port) && port > 1024 && port <= 65535)
    && [Number(target.port), Number(new URL(origin).port), Number(vault.port), Number(identity.port)].every(port => ports.includes(port)))
  if (environment.REDIS_URL) { const redis = new URL(environment.REDIS_URL); assert.ok(redis.protocol === 'redis:' && redis.hostname === '127.0.0.1' && Number(redis.port) > 1024) }
  if (environment.AZURE_STORAGE_BLOB_ENDPOINT) {
    const blob = new URL(environment.AZURE_STORAGE_BLOB_ENDPOINT), scanner = new URL(environment.CLAMAV_URL)
    assert.ok(environment.AZURE_STORAGE_ACCOUNT_NAME === 'devstoreaccount1' && blob.protocol === 'http:' && blob.hostname === '127.0.0.1'
      && blob.pathname === '/devstoreaccount1' && scanner.protocol === 'http:' && scanner.hostname === '127.0.0.1', 'Owned Azurite/scanner endpoints required')
  } else assert.ok(!environment.AZURE_STORAGE_ACCOUNT_NAME && !environment.AZURE_STORAGE_ACCOUNT_KEY && !environment.AZURE_BLOB_CONTAINER && !environment.CLAMAV_URL)
}

export function startPreparedServedNext({ prepared, origin, environment, logFile }) {
  const context = preparedBuilds.get(prepared)
  assert.ok(context && !context.child, 'Fresh opaque prepared build required')
  const { root, app, stateDirectory, operatorUrl } = context, url = new URL(origin), target = new URL(operatorUrl)
  assert.ok(url.protocol === 'http:' && url.hostname === '127.0.0.1' && Number(url.port) > 1024)
  assert.ok(target.protocol === 'postgresql:' && target.hostname === '127.0.0.1' && target.pathname === '/ue_v2_clean_runtime' && target.username === 'uev2admin')
  assert.ok(!environment.UE_MESSAGE_CLASS_QUALIFICATION_PLAN || environment.GITHUB_SHA === prepared.sourceSha, 'Mail plan must name the actual prepared source')
  assertQualifiedServedEnvironment({ environment, stateDirectory, origin, operatorUrl })
  const vault = JSON.parse(privateFile(path.join(stateDirectory, 'runtime-vault.json')))
  for (const key of ['AZURE_KEY_VAULT_URL', 'IDENTITY_ENDPOINT', 'IDENTITY_HEADER', 'NODE_EXTRA_CA_CERTS', 'UE_V2_LOCAL_VAULT_ALIAS'])
    assert.equal(environment[key], vault.environment?.[key], 'Actual owned vault environment differs')
  for (const [key, role] of Object.entries({ DATABASE_URL: 'ue_runtime_web', SYSTEM_DATABASE_URL: 'ue_runtime_system',
    AUTH_DATABASE_URL: 'ue_runtime_auth', AUTH_SYSTEM_DATABASE_URL: 'ue_runtime_auth_system' })) {
    const connection = new URL(environment[key])
    assert.ok(connection.protocol === target.protocol && connection.hostname === target.hostname && connection.port === target.port
      && connection.pathname === target.pathname && connection.username === role, 'Child database differs from actual owned runtime')
  }
  for (const dotenv of ['.env', '.env.local', '.env.production', '.env.production.local'])
    assert.ok(!existsSync(path.join(app, dotenv)), 'Qualified child refuses ambient Next dotenv configuration')
  const home = path.join(stateDirectory, 'qualified-child-home'); mkdirSync(home, { recursive: true, mode: 0o700 })
  const next = createRequire(path.join(root, 'package.json')).resolve('next/dist/bin/next')
  const args = [next, 'start', '--hostname', '127.0.0.1', '--port', url.port]
  assert.ok(['true', 'false'].includes(environment.UE_DECISION_PROOF_RECOVERY_ENABLED), 'Explicit source-owned runtime profile required')
  const child = spawn(process.execPath, args, { cwd: app, detached: true,
    env: { PATH: process.env.PATH, ...environment, NODE_ENV: 'production', HOME: home, XDG_CONFIG_HOME: home,
      GITHUB_SHA: prepared.sourceSha, VERCEL_GIT_COMMIT_SHA: prepared.sourceSha,
      ARTIFACT_ID: 'ue-next-' + prepared.runtimeArtifact.buildArtifactDigest, RELEASE_ID: 'ue-owned-' + prepared.runtimeArtifact.executionId },
    stdio: ['ignore', openSync(logFile, 'a', 0o600), openSync(logFile, 'a', 0o600)] })
  context.child = child
  context.runtimeProfile = environment.UE_DECISION_PROOF_RECOVERY_ENABLED === 'true' ? 'proof-recovery-enabled' : 'default-off'
  context.launchArgumentsSha256 = sha(JSON.stringify([process.execPath, ...args]))
  child.unref()
  return child.pid
}

function actualProcess(root, pid, origin) {
  assert.ok(Number.isSafeInteger(pid) && pid > 0)
  process.kill(pid, 0)
  const url = new URL(origin)
  assert.ok(url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.pathname === '/' && !url.username && !url.password && !url.search && !url.hash && Number(url.port) > 1024)
  const app = path.join(root, 'apps/union-eyes'), next = createRequire(path.join(root, 'package.json')).resolve('next/dist/bin/next')
  const argv = [process.execPath, next, 'start', '--hostname', '127.0.0.1', '--port', url.port]
  let cwd, command
  if (process.platform === 'linux') {
    cwd = realpathSync(`/proc/${pid}/cwd`)
    const actual = readFileSync(`/proc/${pid}/cmdline`).toString().split('\0').filter(Boolean)
    assert.equal(realpathSync(`/proc/${pid}/exe`), realpathSync(process.execPath), 'Actual child executable differs')
    assert.ok(same(actual, argv) || (actual.length === 1 && /^next-server \(v[0-9.]+\)$/.test(actual[0])), 'Actual process is not the owned Next server')
    command = actual.join('\0')
    const sockets = new Set(readdirSync(`/proc/${pid}/fd`).flatMap(fd => {
      try { const target = readlinkSync(`/proc/${pid}/fd/${fd}`), match = /^socket:\[(\d+)\]$/.exec(target); return match ? [match[1]] : [] }
      catch (error) { if (error.code === 'ENOENT') return []; throw error }
    }))
    const listening = readFileSync(`/proc/${pid}/net/tcp`, 'utf8').trim().split('\n').slice(1).map(line => line.trim().split(/\s+/))
      .filter(row => row[3] === '0A' && sockets.has(row[9]) && Number.parseInt(row[1].split(':')[1], 16) === Number(url.port))
    assert.ok(listening.length === 1 && listening[0][1].split(':')[0] === '0100007F', 'Actual child does not own the exact loopback serving socket')
  } else if (process.platform === 'darwin') {
    command = execFileSync('ps', ['-ww', '-p', String(pid), '-o', 'command='], { encoding: 'utf8' }).trim()
    assert.ok(command === argv.join(' ') || /^next-server \(v[0-9.]+\)$/.test(command), 'Actual process is not the owned Next server')
    const observed = execFileSync('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], { encoding: 'utf8' }).split('\n').filter(line => line.startsWith('n'))
    assert.equal(observed.length, 1); cwd = realpathSync(observed[0].slice(1))
    const executables = execFileSync('lsof', ['-a', '-p', String(pid), '-d', 'txt', '-Fn'], { encoding: 'utf8' }).split('\n').filter(line => line.startsWith('n'))
    assert.ok(executables.some(line => existsSync(line.slice(1)) && realpathSync(line.slice(1)) === realpathSync(process.execPath)), 'Actual child executable differs')
    const listeners = execFileSync('lsof', ['-nP', '-a', '-p', String(pid), '-iTCP:' + url.port, '-sTCP:LISTEN', '-Fn'], { encoding: 'utf8' }).split('\n').filter(line => line.startsWith('n'))
    assert.deepEqual(listeners, ['n127.0.0.1:' + url.port], 'Actual child does not own the exact loopback serving socket')
  } else assert.fail('Actual owned process observation unsupported on this platform')
  assert.equal(cwd, realpathSync(app), 'Next process uses a different build directory')
  const startedAt = execFileSync('ps', ['-p', String(pid), '-o', 'lstart='], { encoding: 'utf8' }).trim()
  const processGroup = Number(execFileSync('ps', ['-p', String(pid), '-o', 'pgid='], { encoding: 'utf8' }).trim())
  assert.equal(processGroup, pid, 'Owned detached child process group required')
  assert.ok(startedAt.length > 10)
  return { pid, startedAt, cwd, commandSha256: sha(command), nextCliSha256: sha(readFileSync(next)), platform: process.platform,
    nodeVersion: process.version, processGroup, listening: { host: '127.0.0.1', port: Number(url.port) } }
}
function actualNative(root, stateDirectory, runtimeId, operatorUrl = process.env.UE_RUNTIME_OPERATOR_DATABASE_URL) {
  const file = path.join(stateDirectory, 'served-native-observation-' + randomUUID() + '.json')
  assert.ok(operatorUrl, 'Explicit private runtime operator required')
  execFileSync(process.execPath, ['--import', 'tsx', path.join(root, 'tooling/scripts/capture-ue-native-admission.mts'),
    '--out', file, ...(runtimeId ? ['--runtime-id', runtimeId] : [])], { cwd: root, timeout: 120_000, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, TSX_TSCONFIG_PATH: path.join(root, 'apps/union-eyes/tsconfig.json'), UE_NATIVE_TEMPLATE_URL: operatorUrl } })
  return JSON.parse(privateFile(file))
}
function nativeIdentity(observation) { return { source: observation.source, target: observation.target, docker: observation.docker,
  postgres: observation.postgres, sourceInputsDigest: observation.witness?.sourceInputsDigest, geometryProfileDigest: observation.witness?.geometryProfileDigest } }

export function evaluateOwnedServedRuntimeAdmission({ binding, engineeringReceipt, sourceSha, sourcePlanDigest, sourcePlanFileSha256,
  producerSha256, engineeringIndexSha256, retainedManifestSha256, nativeObservationBindings }) {
  const problems = [], require = (value, message) => { if (!value) problems.push(message) }
  require(binding?.schema === OWNED_SERVED_RUNTIME_SCHEMA && binding?.sourceSha === sourceSha, 'Measured current runtime binding required')
  require(binding?.sourcePlanDigest === sourcePlanDigest && binding?.sourcePlanFileSha256 === sourcePlanFileSha256
    && binding?.producerSha256 === producerSha256 && hash(producerSha256), 'Runtime source plan and producer must match candidate')
  require(same(binding?.runtimeArtifact, Object.fromEntries(['executionId', 'buildArtifactDigest', 'sourceSnapshotDigest'].map(key => [key, engineeringReceipt?.[key]])))
    && uuid(binding?.runtimeArtifact?.executionId) && hash(binding?.runtimeArtifact?.buildArtifactDigest) && hash(binding?.runtimeArtifact?.sourceSnapshotDigest), 'Same fully qualified engineering build required')
  require(hash(binding?.engineeringIndexSha256) && hash(binding?.retainedManifestSha256) && hash(binding?.servingDigest)
    && hash(binding?.ownerSha256) && binding?.buildId, 'Measured build and ownership commitments required')
  require(hash(engineeringIndexSha256) && binding?.engineeringIndexSha256 === engineeringIndexSha256
    && hash(retainedManifestSha256) && binding?.retainedManifestSha256 === retainedManifestSha256,
  'Actual raw engineering index and retained manifest digests must match')
  require(binding?.servedBuild?.app === 'union-eyes' && binding?.servedBuild?.gitSha === sourceSha
    && binding?.servedBuild?.artifactId === 'ue-next-' + engineeringReceipt?.buildArtifactDigest,
  'Actual served build identity differs from qualified artifact')
  require(hash(binding?.launchArgumentsSha256), 'Actual opaque child launch observation required')
  require(['default-off', 'proof-recovery-enabled'].includes(binding?.runtimeProfile), 'Actual source-owned runtime profile required')
  const child = binding?.process
  require(Number.isSafeInteger(child?.pid) && child.pid > 0 && typeof child?.startedAt === 'string' && child.startedAt.length > 10
    && child?.processGroup === child?.pid && hash(child?.commandSha256) && hash(child?.nextCliSha256) && ['linux', 'darwin'].includes(child?.platform), 'Actual owned Next process observation required')
  let origin
  try { origin = new URL(binding?.origin) } catch { /* Invalid data remains a refusal below. */ }
  require(origin?.protocol === 'http:' && origin?.hostname === '127.0.0.1' && Number(origin?.port) > 1024
    && !origin?.username && !origin?.password && origin?.pathname === '/' && !origin?.search && !origin?.hash
    && child?.listening?.host === '127.0.0.1' && child?.listening?.port === Number(origin?.port), 'Actual owned loopback serving socket required')
  const native = binding?.nativeAdmission
  problems.push(...evaluateNativeObservation({ observation: native, ...nativeObservationBindings,
    sourceSha, sourcePlanDigest, sourcePlanFileSha256 }).problems)
  require(native?.schema === 'UE_NATIVE_CURRENT_ADMISSION/1' && native?.source?.sha === sourceSha
    && native?.source?.sourcePlanDigest === sourcePlanDigest && native?.source?.sourcePlanFileSha256 === sourcePlanFileSha256
    && native?.target?.database === 'ue_v2_clean_runtime' && Math.floor(native?.target?.serverVersion / 10000) === 16
    && native?.docker?.ownerSha256 === binding?.ownerSha256 && native?.docker?.hostIp === '127.0.0.1'
    && native?.docker?.running === true && native?.docker?.oomKilled === false
    && native?.witness?.mode === 'CANONICAL_FRESH_CURRENT' && native?.witness?.sourcePlanDigest === sourcePlanDigest,
  'Fresh actual owned canonical native admission required')
  require(binding?.databaseFingerprint === sha('127.0.0.1:' + native?.target?.port + '/' + native?.target?.database), 'Actual fixture database fingerprint differs')
  return { problems, independentlyVerifiedHostedProvenance: false }
}

export async function writeOwnedServedRuntimeAdmission({ prepared, pid, origin }) {
  const context = preparedBuilds.get(prepared)
  assert.ok(context, 'Opaque actual prepared build required')
  const { root, installed, owner, stateDirectory, artifact } = context
  assert.ok(context.child?.pid === pid && context.child.exitCode === null && !context.child.signalCode, 'Issuer requires its actual live launched child')
  const source = sourceBindings(root, prepared.sourceSha), measured = measureNextBuild(installed)
  assert.equal(measured.servingDigest, artifact.manifest.servingDigest, 'Serving build changed')
  const child = actualProcess(root, pid, origin)
  const nativeAdmission = actualNative(root, stateDirectory, owner.runtimeId, context.operatorUrl)
  const version = await fetch(new URL('/api/version', origin), { headers: { connection: 'close' }, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10_000) })
  const identity = await version.json()
  assert.ok(version.ok && identity.app === 'union-eyes' && identity.gitSha === source.sourceSha)
  assert.equal(identity.artifactId, 'ue-next-' + prepared.runtimeArtifact.buildArtifactDigest)
  assert.deepEqual(actualProcess(root, pid, origin), child, 'Owned process changed during admission')
  assert.equal(measureNextBuild(installed).servingDigest, measured.servingDigest)
  const binding = { schema: OWNED_SERVED_RUNTIME_SCHEMA, ...source, runtimeArtifact: prepared.runtimeArtifact,
    origin: new URL(origin).origin, buildId: measured.buildId, servingDigest: measured.servingDigest,
    engineeringDirectory: artifact.directory, engineeringIndexSha256: artifact.engineeringIndexSha256,
    retainedManifestSha256: artifact.manifestSha256, ownerSha256: owner.ownerSha256,
    process: child, launchArgumentsSha256: context.launchArgumentsSha256, runtimeProfile: context.runtimeProfile,
    databaseFingerprint: sha('127.0.0.1:' + nativeAdmission.target.port + '/' + nativeAdmission.target.database),
    nativeAdmission, servedBuild: identity }
  assert.deepEqual(evaluateOwnedServedRuntimeAdmission({ binding, engineeringReceipt: artifact.receipt, ...source,
    engineeringIndexSha256: artifact.engineeringIndexSha256, retainedManifestSha256: artifact.manifestSha256 }).problems, [])
  const filename = 'served-runtime-admission-' + randomUUID() + '.json', file = path.join(stateDirectory, filename)
  writePrivate(file, binding)
  const pointer = path.join(stateDirectory, 'served-runtime-current.json'), pending = pointer + '.' + randomUUID()
  writePrivate(pending, { file: filename, sha256: sha(readFileSync(file)) }); renameSync(pending, pointer)
  return readOwnedServedRuntimeAdmission({ stateDirectory, sourceSha: source.sourceSha, origin, operatorUrl: context.operatorUrl })
}
export async function readOwnedServedRuntimeAdmission({ stateDirectory, sourceSha, origin, operatorUrl }) {
  const root = repo(), owner = ownedState(root, stateDirectory), source = sourceBindings(root, sourceSha)
  const pointer = JSON.parse(privateFile(path.join(stateDirectory, 'served-runtime-current.json')))
  assert.match(pointer.file, /^served-runtime-admission-[a-f0-9-]{36}\.json$/)
  const file = path.join(stateDirectory, pointer.file), bytes = privateFile(file), binding = JSON.parse(bytes)
  assert.equal(sha(bytes), pointer.sha256, 'Runtime binding bytes changed')
  const artifact = await qualifiedArtifact(root, binding.engineeringDirectory, sourceSha)
  assert.deepEqual(evaluateOwnedServedRuntimeAdmission({ binding, engineeringReceipt: artifact.receipt, ...source,
    engineeringIndexSha256: artifact.engineeringIndexSha256, retainedManifestSha256: artifact.manifestSha256 }).problems, [])
  assert.equal(binding.origin, new URL(origin).origin); assert.equal(binding.ownerSha256, owner.ownerSha256)
  assert.equal(binding.engineeringIndexSha256, artifact.engineeringIndexSha256)
  assert.equal(binding.retainedManifestSha256, artifact.manifestSha256)
  assert.deepEqual(actualProcess(root, binding.process.pid, origin), binding.process, 'Actual process no longer matches admitted build')
  const measured = measureNextBuild(path.join(root, 'apps/union-eyes/.next'))
  assert.equal(measured.buildId, binding.buildId); assert.equal(measured.servingDigest, binding.servingDigest)
  assert.deepEqual(nativeIdentity(actualNative(root, stateDirectory, owner.runtimeId, operatorUrl)), nativeIdentity(binding.nativeAdmission), 'Actual native target changed')
  const handle = Object.freeze({ runtimeArtifact: Object.freeze({ ...binding.runtimeArtifact }), runtimeBinding: freeze(binding),
    bindingFile: Object.freeze({ path: file, sha256: sha(bytes) }) })
  handles.set(handle, { stateDirectory, sourceSha, origin, operatorUrl })
  return handle
}
export function assertOwnedServedRuntimeAdmission(handle) { assert.ok(handles.has(handle), 'Opaque measured served runtime handle required') }

function processExited(pid) {
  try { process.kill(pid, 0); return false }
  catch (error) { if (error.code === 'ESRCH') return true; throw error }
}
async function restartPreparation({ stateDirectory, sourceSha }, beforeRuntimeBindingFile) {
  const root = repo(), manifestText = readFileSync(path.join(root, 'apps/union-eyes/e2e/helpers/served-phase-manifest.json'), 'utf8')
  const manifest = JSON.parse(manifestText)
  const { evaluateServedPhaseAdmission } = await import(pathToFileURL(path.join(root, 'apps/union-eyes/e2e/helpers/served-phase-admission.mjs')).href)
  const artifacts = RESTART_PREPARATION_FILES.map(file => {
    const full = path.join(stateDirectory, file), stat = lstatSync(full)
    // The enclosing owned directory is private. The older triage/finance
    // writers do not request a per-file mode, so preserve their actual files.
    assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.size <= 32 * 1024 ** 2, 'Actual bounded restart preparation artifact required')
    const bytes = readFileSync(full)
    JSON.parse(bytes)
    return { file, bytes: bytes.length, sha256: sha(bytes) }
  })
  for (const [phaseId, stage] of [['restart-pre-case', 'prepare-filing'], ['restart-pre-mandates', 'prepare-mandates']]) {
    assert.equal(manifest.phases?.[phaseId]?.orchestration, 'restart')
    assert.equal(manifest.phases?.[phaseId]?.restartStage, stage)
    const resultBytes = readFileSync(path.join(stateDirectory, `served-phase-${phaseId}.json`))
    const receipt = JSON.parse(privateFile(path.join(stateDirectory, `served-phase-${phaseId}.receipt.json`)))
    assert.deepEqual(receipt.runtimeBindingFile, beforeRuntimeBindingFile, 'Preparation did not execute on the original measured child')
    assert.deepEqual(evaluateServedPhaseAdmission({ receipt, sourceSha, manifestText, manifestSha256: sha(manifestText), phaseId,
      resultsSha256: sha(resultBytes), report: JSON.parse(resultBytes) }).problems, [], 'Actual fresh filing/triage preparation did not qualify')
  }
  const { requireRestartCaseHandoff } = await import('./ue-runtime-restart-handoff.mjs')
  requireRestartCaseHandoff(path.join(stateDirectory, 'journey-a-state.json'))
  return freeze({ schema: 'UE_SERVED_RESTART_PREPARATION/1', manifestSha256: sha(manifestText), artifacts })
}
export async function stopOwnedServedRuntimeForRestart({ admission }) {
  assertOwnedServedRuntimeAdmission(admission)
  const context = handles.get(admission), current = await readOwnedServedRuntimeAdmission(context)
  assert.deepEqual(current.bindingFile, admission.bindingFile, 'Runtime changed before restart')
  const preparation = await restartPreparation(context, current.bindingFile)
  const pid = current.runtimeBinding.process.pid
  // actualProcess verified this precise process, executable, source cwd and
  // detached process group immediately before this owned fixture operation.
  assert.equal(current.runtimeBinding.process.processGroup, pid)
  process.kill(-pid, 'SIGTERM')
  let signal = 'SIGTERM'
  const started = Date.now()
  while (!processExited(pid) && Date.now() - started < 30_000) {
    if (Date.now() - started >= 10_000 && signal !== 'SIGKILL') { process.kill(-pid, 'SIGKILL'); signal = 'SIGKILL' }
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  assert.ok(processExited(pid), 'Original owned Next child did not exit')
  const lease = Object.freeze({ beforeRuntimeBindingFile: current.bindingFile, preparation,
    oldProcessExit: freeze({ pid, processGroup: pid, signal, observedAt: new Date().toISOString(), observation: 'PROCESS_KILL_ZERO_ESRCH' }) })
  restartLeases.set(lease, { context, before: current })
  return lease
}
export function evaluateOwnedServedRestart({ receipt, beforeBinding, afterBinding, sourceSha, beforeSha256, afterSha256, preparationDigests }) {
  const problems = [], require = (value, message) => { if (!value) problems.push(message) }
  require(receipt?.schema === 'UE_OWNED_SERVED_RESTART/1' && receipt?.sourceSha === sourceSha
    && beforeBinding?.sourceSha === sourceSha && afterBinding?.sourceSha === sourceSha, 'Exact source-bound restart required')
  require(hash(beforeSha256) && hash(afterSha256) && receipt?.beforeRuntimeBindingFile?.sha256 === beforeSha256
    && receipt?.afterRuntimeBindingFile?.sha256 === afterSha256 && beforeSha256 !== afterSha256, 'Both raw measured runtime bindings required')
  require(same(receipt?.runtimeArtifact, beforeBinding?.runtimeArtifact) && same(beforeBinding?.runtimeArtifact, afterBinding?.runtimeArtifact)
    && hash(receipt?.runtimeArtifact?.buildArtifactDigest), 'Restart must serve the same qualified artifact')
  require(beforeBinding?.process?.pid !== afterBinding?.process?.pid && Number.isSafeInteger(beforeBinding?.process?.pid)
    && Number.isSafeInteger(afterBinding?.process?.pid) && beforeBinding.process.pid > 0 && afterBinding.process.pid > 0
    && typeof beforeBinding?.process?.startedAt === 'string' && typeof afterBinding?.process?.startedAt === 'string', 'Distinct measured Next children required')
  require(receipt?.oldProcessExit?.pid === beforeBinding?.process?.pid && receipt?.oldProcessExit?.processGroup === beforeBinding?.process?.pid
    && receipt?.oldProcessExit?.observation === 'PROCESS_KILL_ZERO_ESRCH' && ['SIGTERM', 'SIGKILL'].includes(receipt?.oldProcessExit?.signal)
    && typeof receipt?.oldProcessExit?.observedAt === 'string', 'Positively observed original child exit required')
  require(same(receipt?.beforeProcess, beforeBinding?.process) && same(receipt?.afterProcess, afterBinding?.process), 'Restart process observations changed')
  require(hash(beforeBinding?.databaseFingerprint) && beforeBinding.databaseFingerprint === afterBinding?.databaseFingerprint
    && same(nativeIdentity(beforeBinding?.nativeAdmission ?? {}), nativeIdentity(afterBinding?.nativeAdmission ?? {}))
    && beforeBinding?.origin === afterBinding?.origin && beforeBinding?.ownerSha256 === afterBinding?.ownerSha256,
  'Restart must preserve the same owned canonical database and origin')
  require(beforeBinding?.runtimeProfile === afterBinding?.runtimeProfile && hash(beforeBinding?.servingDigest)
    && beforeBinding.servingDigest === afterBinding?.servingDigest && beforeBinding?.buildId === afterBinding?.buildId,
  'Restart cannot change serving code or runtime profile')
  const preparation = receipt?.preparation
  require(preparation?.schema === 'UE_SERVED_RESTART_PREPARATION/1' && hash(preparation?.manifestSha256)
    && same(preparation?.artifacts?.map(row => row.file), RESTART_PREPARATION_FILES)
    && same(Object.keys(preparationDigests ?? {}).sort(), [...RESTART_PREPARATION_FILES].sort())
    && RESTART_PREPARATION_FILES.every(file => hash(preparationDigests?.[file])
      && preparation?.artifacts?.find(row => row.file === file)?.sha256 === preparationDigests[file]),
  'Actual pre-restart filing, triage and finance raw preparation lineage required')
  return { problems, independentlyVerifiedHostedProvenance: false }
}
export async function finishOwnedServedRestart({ lease, admission }) {
  const previous = restartLeases.get(lease)
  assert.ok(previous, 'Opaque actual stopped-child lease required')
  assertOwnedServedRuntimeAdmission(admission)
  const after = await readOwnedServedRuntimeAdmission(handles.get(admission)), before = previous.before
  assert.deepEqual(after.bindingFile, admission.bindingFile)
  assert.ok(processExited(before.runtimeBinding.process.pid), 'Original process resumed or PID was reused')
  const receipt = { schema: 'UE_OWNED_SERVED_RESTART/1', sourceSha: previous.context.sourceSha,
    runtimeArtifact: before.runtimeArtifact, beforeRuntimeBindingFile: before.bindingFile, afterRuntimeBindingFile: after.bindingFile,
    beforeProcess: before.runtimeBinding.process, afterProcess: after.runtimeBinding.process, oldProcessExit: lease.oldProcessExit,
    preparation: lease.preparation }
  const preparation = await restartPreparation(previous.context, before.bindingFile)
  assert.deepEqual(preparation, lease.preparation, 'Actual restart preparation changed during restart')
  assert.deepEqual(evaluateOwnedServedRestart({ receipt, beforeBinding: before.runtimeBinding, afterBinding: after.runtimeBinding,
    sourceSha: previous.context.sourceSha, beforeSha256: before.bindingFile.sha256, afterSha256: after.bindingFile.sha256,
    preparationDigests: Object.fromEntries(preparation.artifacts.map(row => [row.file, row.sha256])) }).problems, [])
  const file = path.join(previous.context.stateDirectory, 'served-restart-' + randomUUID() + '.json')
  writePrivate(file, receipt)
  const pointer = path.join(previous.context.stateDirectory, 'served-restart-current.json'), pending = pointer + '.' + randomUUID()
  writePrivate(pending, { file: path.basename(file), sha256: sha(readFileSync(file)) }); renameSync(pending, pointer)
  restartLeases.delete(lease)
  return readOwnedServedRestart(previous.context)
}
export async function readOwnedServedRestart(options) {
  const current = await readOwnedServedRuntimeAdmission(options), { stateDirectory, sourceSha } = options
  const pointer = JSON.parse(privateFile(path.join(stateDirectory, 'served-restart-current.json')))
  assert.match(pointer.file, /^served-restart-[a-f0-9-]{36}\.json$/)
  const file = path.join(stateDirectory, pointer.file), bytes = privateFile(file), receipt = JSON.parse(bytes)
  assert.equal(sha(bytes), pointer.sha256)
  for (const descriptor of [receipt.beforeRuntimeBindingFile, receipt.afterRuntimeBindingFile]) {
    assert.equal(path.dirname(descriptor.path), stateDirectory)
    assert.match(path.basename(descriptor.path), /^served-runtime-admission-[a-f0-9-]{36}\.json$/)
    assert.equal(sha(privateFile(descriptor.path)), descriptor.sha256)
  }
  const before = JSON.parse(privateFile(receipt.beforeRuntimeBindingFile.path)), after = JSON.parse(privateFile(receipt.afterRuntimeBindingFile.path))
  const preparation = await restartPreparation(options, receipt.beforeRuntimeBindingFile)
  assert.deepEqual(preparation, receipt.preparation, 'Restart preparation files changed after the original child stopped')
  assert.deepEqual(receipt.afterRuntimeBindingFile, current.bindingFile)
  assert.deepEqual(evaluateOwnedServedRestart({ receipt, beforeBinding: before, afterBinding: after, sourceSha,
    beforeSha256: sha(privateFile(receipt.beforeRuntimeBindingFile.path)), afterSha256: sha(privateFile(receipt.afterRuntimeBindingFile.path)),
    preparationDigests: Object.fromEntries(preparation.artifacts.map(row => [row.file, row.sha256])) }).problems, [])
  assert.ok(processExited(before.process.pid), 'Original child is not confirmed exited')
  return freeze({ restartProof: receipt, restartProofFile: { path: file, sha256: sha(bytes) } })
}
