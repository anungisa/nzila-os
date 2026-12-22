/** Real filesystem producer checks and refusal controls only. Tiny build files
 * are unit fixtures, never a real Next build, browser, PostgreSQL or CI proof. */
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'
import { measureNextBuild, retainNextBuildArtifact, startPreparedServedNext, writeOwnedServedRuntimeAdmission,
  assertOwnedServedRuntimeAdmission, evaluateOwnedServedRuntimeAdmission, assertQualifiedServedEnvironment, qualifiedMessageClassEnvironment,
  stopOwnedServedRuntimeForRestart, finishOwnedServedRestart, evaluateOwnedServedRestart, RESTART_PREPARATION_FILES } from './ue-served-runtime-admission.mjs'
const sha = value => createHash('sha256').update(value).digest('hex')
const source = 'a'.repeat(40), digest = 'b'.repeat(64), executionId = '11111111-1111-4111-8111-111111111111'
function fixture(run) {
  const root = mkdtempSync(path.join(tmpdir(), 'ue-build-producer-unit-')), build = path.join(root, 'built-next')
  mkdirSync(path.join(build, 'server'), { recursive: true }); mkdirSync(path.join(build, 'cache'))
  writeFileSync(path.join(build, 'BUILD_ID'), 'unit-fixture-build\n')
  writeFileSync(path.join(build, 'server/index.js'), 'process.stdout.write("unit fixture")\n')
  writeFileSync(path.join(build, 'cache/unit'), 'cache data\n')
  try { return run({ root, build, exported: path.join(root, 'retained') }) }
  finally { rmSync(root, { recursive: true, force: true }) }
}
function oldRegularFileDigest(directory) {
  const digest = createHash('sha256')
  const visit = current => {
    for (const entry of readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(current, entry.name)
      if (entry.name === '.runtime-state' || entry.name === 'next-process.log') continue
      if (entry.isDirectory()) visit(file)
      else if (entry.isFile()) { digest.update(path.relative(directory, file).replaceAll('\\', '/')); digest.update(readFileSync(file)) }
    }
  }
  visit(directory); return digest.digest('hex')
}
const retain = ({ build, exported }, override = {}) => retainNextBuildArtifact({ buildDirectory: build, exportDirectory: exported,
  sourceSha: source, executionId, sourceSnapshotDigest: digest, sourcePlanDigest: digest,
  sourcePlanFileSha256: digest, boundarySourceDigest: digest, buildArtifactDigest: oldRegularFileDigest(build), ...override })

describe('actual retained build filesystem producer (unit fixtures only)', () => {
  it('preserves the existing engineering digest and physically copies exact bytes with private metadata', () => fixture(context => {
    const before = measureNextBuild(context.build), manifest = retain(context)
    assert.equal(before.buildArtifactDigest, oldRegularFileDigest(context.build))
    assert.deepEqual(measureNextBuild(path.join(context.exported, '.next')), before)
    assert.equal(manifest.buildArtifactDigest, before.buildArtifactDigest)
    assert.equal(manifest.qualification, 'PRESERVED_BUILD_BYTES_ONLY_FULL_ENGINEERING_PROOF_REQUIRED')
    assert.equal(statSync(context.exported).mode & 0o077, 0)
    assert.equal(statSync(path.join(context.exported, 'manifest.json')).mode & 0o077, 0)
    assert.throws(() => retain(context), /Fresh private/)
  }))
  it('refuses transplanted claimed bytes and detects changed executable content', () => fixture(context => {
    assert.throws(() => retain(context, { buildArtifactDigest: 'c'.repeat(64) }), /changed before retention/)
    const initial = measureNextBuild(context.build)
    writeFileSync(path.join(context.build, 'server/index.js'), 'changed executable\n')
    const changed = measureNextBuild(context.build)
    assert.notEqual(changed.buildArtifactDigest, initial.buildArtifactDigest)
    assert.notEqual(changed.servingDigest, initial.servingDigest)
  }))
  it('distinguishes declared mutable cache from serving bytes without changing the full artifact digest protocol', () => fixture(context => {
    const initial = measureNextBuild(context.build)
    writeFileSync(path.join(context.build, 'cache/unit'), 'new runtime cache\n')
    const after = measureNextBuild(context.build)
    assert.notEqual(after.buildArtifactDigest, initial.buildArtifactDigest)
    assert.notEqual(after.inventoryDigest, initial.inventoryDigest)
    assert.equal(after.servingDigest, initial.servingDigest)
  }))
  it('preserves internal link identity and refuses a link that escapes the actual artifact', () => fixture(context => {
    symlinkSync('../BUILD_ID', path.join(context.build, 'server/build-id-link'))
    const manifest = retain(context)
    assert.equal(measureNextBuild(path.join(context.exported, '.next')).inventoryDigest, manifest.inventoryDigest)
    symlinkSync(context.root, path.join(context.build, 'outside'))
    assert.throws(() => measureNextBuild(context.build), /escapes/)
  }))
  it('refuses executable bytes hidden beneath names excluded by the historical snapshot digest', () => fixture(context => {
    const state = path.join(context.build, 'server/.runtime-state')
    mkdirSync(state); writeFileSync(path.join(state, 'payload.js'), 'hidden executable')
    assert.throws(() => measureNextBuild(context.build), /Unexpected runtime state/)
    rmSync(state, { recursive: true })
    writeFileSync(path.join(context.build, 'server/next-process.log'), 'hidden executable')
    assert.throws(() => measureNextBuild(context.build), /Unexpected runtime state/)
  }))
})

function localEnvironment() {
  const stateDirectory = '/tmp/unit-owned-state', origin = 'http://127.0.0.1:3002'
  const endpoint = new URL('postgresql://127.0.0.1:55430/ue_v2_clean_runtime')
  endpoint.username = 'uev2admin'; endpoint.password = randomUUID()
  const operatorUrl = endpoint.toString()
  const connection = role => operatorUrl.replace('uev2admin:', role + ':')
  return { stateDirectory, origin, operatorUrl, environment: {
    NODE_ENV: 'production', QA_TEST_ENV: 'true', UE_ENVIRONMENT: 'local', UE_CANONICAL_BOOTSTRAP_V2: '1', PLAYWRIGHT_TEST_AUTH: 'false',
    READY_REQUIRE_FIELD_ENCRYPTION: 'true', NODE_OPTIONS: '--max-old-space-size=6144', NAR_STORAGE_MODE: 'local_sandbox', NAR_SIGNING_KEY_ID: 'local-acceptance',
    UE_V2_LOCAL_VAULT_ALIAS: '1', UE_RUNTIME_STATE_DIR: stateDirectory, NEXT_PUBLIC_APP_URL: origin, PLAYWRIGHT_BASE_URL: origin,
    NODE_EXTRA_CA_CERTS: path.join(stateDirectory, 'owned-vault-public-ca.pem'), UE_DECISION_PROOF_RECOVERY_ENABLED: 'false',
    DATABASE_URL: connection('ue_runtime_web'), SYSTEM_DATABASE_URL: connection('ue_runtime_system'), AUTH_DATABASE_URL: connection('ue_runtime_auth'), AUTH_SYSTEM_DATABASE_URL: connection('ue_runtime_auth_system'),
    PLATFORM_DATABASE_URL: connection('ue_runtime_nar').replace('/ue_v2_clean_runtime', '/ue_platform_sandbox'),
    AZURE_KEY_VAULT_URL: 'https://vault.ue-v2.localhost:54001', IDENTITY_ENDPOINT: 'http://127.0.0.1:54002/metadata/identity/oauth2/token',
    IDENTITY_HEADER: 'e'.repeat(64), UE_V2_LOCAL_PORTS: '55430,3002,54001,54002',
  } }
}
describe('served runtime issuer refusal (no live acceptance claim)', () => {
  it('admits only the closed local configuration and refuses loaders, TLS weakening, external vaults and auth bypasses', () => {
    assert.doesNotThrow(() => assertQualifiedServedEnvironment(localEnvironment()))
    for (const delta of [{ NODE_OPTIONS: '--require /tmp/evil.js' }, { NODE_PATH: '/tmp/override' }, { NODE_TLS_REJECT_UNAUTHORIZED: '0' },
      { PLAYWRIGHT_TEST_AUTH: 'true' }, { UE_CANONICAL_BOOTSTRAP_V2: '0' }, { QA_TEST_ENV: 'false' }, { AZURE_CLIENT_SECRET: 'ambient-provider-secret' },
      { AZURE_KEY_VAULT_URL: 'https://external.vault.azure.net' }]) {
      const input = localEnvironment(); Object.assign(input.environment, delta)
      assert.throws(() => assertQualifiedServedEnvironment(input))
    }
  })
  it('refuses caller-made prepared metadata before spawning any process or querying PostgreSQL', async () => {
    const prepared = { sourceSha: source, runtimeArtifact: { executionId, buildArtifactDigest: digest, sourceSnapshotDigest: digest } }
    assert.throws(() => startPreparedServedNext({ prepared, origin: 'http://127.0.0.1:3002', environment: {}, logFile: '/tmp/unused-ue-log' }), /opaque prepared/)
    await assert.rejects(writeOwnedServedRuntimeAdmission({ prepared, pid: process.pid, origin: 'http://127.0.0.1:3002' }), /Opaque actual/)
    assert.throws(() => assertOwnedServedRuntimeAdmission({ runtimeArtifact: prepared.runtimeArtifact }), /Opaque measured/)
    await assert.rejects(stopOwnedServedRuntimeForRestart({ admission: {} }), /Opaque measured/)
    await assert.rejects(finishOwnedServedRestart({ lease: {}, admission: {} }), /Opaque actual stopped/)
  })
  it('refuses sourceSHA, release label, successful Boolean and PID without measured source/build/native bindings', () => {
    const result = evaluateOwnedServedRuntimeAdmission({ binding: { sourceSha: source, status: 'PASS', pid: process.pid,
      servedBuild: { app: 'union-eyes', gitSha: source, artifactId: digest } }, engineeringReceipt: {}, sourceSha: source,
      sourcePlanDigest: digest, sourcePlanFileSha256: digest, producerSha256: digest,
      engineeringIndexSha256: digest, retainedManifestSha256: digest, nativeObservationBindings: {} })
    assert.ok(result.problems.length >= 8)
    assert.equal(result.independentlyVerifiedHostedProvenance, false)
    assert.ok(result.problems.some(problem => problem.includes('source-pinned native image')))
  })
  it('refuses restart metadata without actual distinct children, raw bindings and a positively observed exit', () => {
    const verdict = evaluateOwnedServedRestart({ receipt: { sourceSha: source, restarted: true }, beforeBinding: {}, afterBinding: {}, sourceSha: source,
      beforeSha256: digest, afterSha256: digest })
    assert.ok(verdict.problems.some(problem => problem.includes('Distinct measured')))
    assert.ok(verdict.problems.some(problem => problem.includes('Positively observed')))
    assert.ok(verdict.problems.some(problem => problem.includes('raw measured')))
    assert.equal(verdict.independentlyVerifiedHostedProvenance, false)
  })
  it('binds every raw preparation artifact and refuses crediting a later filing to an earlier restart (synthetic validator inputs)', () => {
    const before = { sourceSha: source, runtimeArtifact: { executionId, buildArtifactDigest: digest, sourceSnapshotDigest: digest },
      process: { pid: 100, startedAt: 'synthetic-start-one' }, databaseFingerprint: digest, nativeAdmission: {}, origin: 'http://127.0.0.1:3002',
      ownerSha256: digest, runtimeProfile: 'default-off', servingDigest: digest, buildId: 'unit' }
    const after = { ...before, process: { pid: 200, startedAt: 'synthetic-start-two' } }
    const preparationDigests = Object.fromEntries(RESTART_PREPARATION_FILES.map((file, index) => [file, sha('synthetic-unit-' + index)]))
    const receipt = { schema: 'UE_OWNED_SERVED_RESTART/1', sourceSha: source, runtimeArtifact: before.runtimeArtifact,
      beforeRuntimeBindingFile: { sha256: '1'.repeat(64) }, afterRuntimeBindingFile: { sha256: '2'.repeat(64) },
      beforeProcess: before.process, afterProcess: after.process,
      oldProcessExit: { pid: 100, processGroup: 100, signal: 'SIGTERM', observedAt: 'synthetic-unit-observation', observation: 'PROCESS_KILL_ZERO_ESRCH' },
      preparation: { schema: 'UE_SERVED_RESTART_PREPARATION/1', manifestSha256: digest,
        artifacts: RESTART_PREPARATION_FILES.map(file => ({ file, sha256: preparationDigests[file] })) } }
    const input = { receipt, beforeBinding: before, afterBinding: after, sourceSha: source,
      beforeSha256: '1'.repeat(64), afterSha256: '2'.repeat(64), preparationDigests }
    assert.deepEqual(evaluateOwnedServedRestart(input).problems, [])
    assert.equal(evaluateOwnedServedRestart(input).independentlyVerifiedHostedProvenance, false)
    for (const file of RESTART_PREPARATION_FILES) {
      const changed = { ...input, preparationDigests: { ...preparationDigests, [file]: 'f'.repeat(64) } }
      assert.ok(evaluateOwnedServedRestart(changed).problems.some(problem => problem.includes('preparation lineage')))
    }
  })
})


describe('explicit owned synthetic mail environment (no provider I/O)', () => {
  const profile = (root) => {
    const key = generateKeyPairSync('ed25519'), filename = path.join(root, 'mail-plan.json')
    const sourcePlan = new URL('../../../docs/union-eyes/bootstrap-v2/UE_CANONICAL_SCHEMA_V2_SOURCE_PLAN.json', import.meta.url)
    const plan = { schema: 'ue.message-class-qualification-plan.v1', candidate: source, sourcePlanSha256: sha(readFileSync(sourcePlan)),
      authorizationReference: 'SYNTHETIC UNIT AUTHORIZATION ONLY', syntheticRecipient: true, expiresAt: new Date(Date.now() + 3600000).toISOString(),
      messages: [{ messageClass: 'invitation', objectId: null }, { messageClass: 'correspondence', objectId: randomUUID() }, { messageClass: 'reminder', objectId: randomUUID() }] }
    writeFileSync(filename, JSON.stringify(plan), { mode: 0o600 })
    const environment = { UE_MESSAGE_CLASS_QUALIFICATION_PLAN: realpathSync(filename), UE_EMAIL_CANARY_CONFIGURATION: JSON.stringify({
      schema: 'ue.email-canary.configuration.v1', provider: 'resend', syntheticRecipient: true, recipient: 'ue-canary@owned.invalid',
      from: 'sender@owned.invalid', inboxProviderId: 'independent.unit', inboxOrigin: 'https://inbox.invalid',
      inboxPublicKey: key.publicKey.export({ type: 'spki', format: 'pem' }).toString() }), UE_EMAIL_CANARY_INBOX_TOKEN: 'unit-inbox-'.repeat(4),
      RESEND_API_KEY: 'synthetic-unit-key-no-provider', RESEND_FROM_EMAIL: 'sender@owned.invalid', EVIDENCE_SEAL_KEY: 'unit-seal-'.repeat(4) }
    return { environment, plan, filename }
  }
  it('passes exactly five adopted private values only under a current complete source-bound plan', () => fixture(({ root }) => {
    const input = profile(root), result = qualifiedMessageClassEnvironment({ enabled: true, environment: input.environment, sourceSha: source })
    assert.deepEqual(Object.keys(result).sort(), ['RESEND_API_KEY', 'RESEND_FROM_EMAIL', 'UE_EMAIL_CANARY_CONFIGURATION', 'UE_EMAIL_CANARY_INBOX_TOKEN', 'UE_MESSAGE_CLASS_QUALIFICATION_PLAN'])
    assert.equal(result.RESEND_API_KEY, input.environment.RESEND_API_KEY)
    const local = localEnvironment(); Object.assign(local.environment, input.environment, { GITHUB_SHA: source })
    assert.doesNotThrow(() => assertQualifiedServedEnvironment(local))
  }))
  it('drops ambient provider values without explicit qualified plan activation and rejects credential injection into the closed child', () => {
    assert.deepEqual(qualifiedMessageClassEnvironment({ enabled: false, environment: { UE_MESSAGE_CLASS_QUALIFICATION_PLAN: '/unread/not-loaded', RESEND_API_KEY: 'ambient' } }), {})
    assert.deepEqual(qualifiedMessageClassEnvironment({ enabled: true, environment: { RESEND_API_KEY: 'ambient' }, sourceSha: source }), {})
    const local = localEnvironment(); local.environment.RESEND_API_KEY = 'ambient'
    assert.throws(() => assertQualifiedServedEnvironment(local), /owned-mail plan required/)
  })
  for (const changed of ['missing-key', 'wrong-source', 'expired', 'wrong-plan', 'duplicate-class', 'unknown-class', 'wrong-sender', 'non-synthetic-recipient', 'http-inbox', 'bad-inbox-identity', 'token-newline']) {
    it('refuses private mail profile: ' + changed, () => fixture(({ root }) => {
      const input = profile(root); let sourceSha = source
      if (changed === 'missing-key') delete input.environment.RESEND_API_KEY
      if (changed === 'wrong-source') sourceSha = 'c'.repeat(40)
      if (changed === 'expired') input.plan.expiresAt = new Date(Date.now() - 1000).toISOString()
      if (changed === 'wrong-plan') input.plan.sourcePlanSha256 = 'd'.repeat(64)
      if (changed === 'duplicate-class') input.plan.messages[2].messageClass = 'invitation'
      if (changed === 'unknown-class') input.plan.messages[2].messageClass = 'other'
      if (changed === 'wrong-sender') input.environment.RESEND_FROM_EMAIL = 'another@owned.invalid'
      const config = JSON.parse(input.environment.UE_EMAIL_CANARY_CONFIGURATION)
      if (changed === 'non-synthetic-recipient') config.recipient = 'member@owned.invalid'
      if (changed === 'http-inbox') config.inboxOrigin = 'http://inbox.invalid'
      if (changed === 'bad-inbox-identity') config.inboxPublicKey = generateKeyPairSync('rsa', { modulusLength: 1024 }).publicKey.export({ type: 'spki', format: 'pem' }).toString()
      if (changed === 'token-newline') input.environment.UE_EMAIL_CANARY_INBOX_TOKEN += '\n'
      input.environment.UE_EMAIL_CANARY_CONFIGURATION = JSON.stringify(config)
      writeFileSync(input.filename, JSON.stringify(input.plan))
      assert.throws(() => qualifiedMessageClassEnvironment({ enabled: true, environment: input.environment, sourceSha }))
    }))
  }
})
