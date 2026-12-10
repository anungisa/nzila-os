import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { AZURITE_FIXTURE_KEY } from '../ue-runtime-up.mjs'
import { CANONICAL_RUNTIME_DATABASE, LEGACY_RUNTIME_DATABASE } from './ue-runtime-canonical-auth.mjs'
import {
  E2E_CONTRACT_FIELDS,
  E2E_CONTRACT_SECRETS,
  assertOwnedServiceBindings,
  contractProbePorts,
  contractEnvFromRuntime,
  validateE2eRuntimeContract,
} from './ue-e2e-runtime-contract.mjs'

const hex = (size, seed) => seed.repeat(size).slice(0, size)
const VAULT_PORT = 54444
const IDENTITY_PORT = 54443
const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const LOCAL_VAULT_SCRIPT = fileURLToPath(new URL('../ue-local-vault-fixture-server.mjs', import.meta.url))

function sample(dir = '/tmp/ue-contract') {
  const url = (user, password, database) => {
    const value = new URL('http://127.0.0.1')
    value.username = user
    value.password = password
    value.port = '55430'
    value.pathname = `/${database}`
    return value.toString().replace(/^http:/, 'postgresql:')
  }
  return {
    QA_TEST_ENV: 'true',
    UE_CANONICAL_BOOTSTRAP_V2: '1',
    UE_ENVIRONMENT: 'local',
    PLAYWRIGHT_TEST_AUTH: 'false',
    PLAYWRIGHT_BASE_URL: 'http://127.0.0.1:3002',
    UE_RUNTIME_STATE_DIR: dir,
    DATABASE_URL: url('uev2admin', hex(48, 'a'), CANONICAL_RUNTIME_DATABASE),
    UE_RUNTIME_OPERATOR_DATABASE_URL: url('uev2admin', hex(48, 'a'), CANONICAL_RUNTIME_DATABASE),
    UE_RUNTIME_DATABASE_URL: url('ue_runtime_web', hex(64, 'b'), CANONICAL_RUNTIME_DATABASE),
    SYSTEM_DATABASE_URL: url('ue_runtime_system', hex(64, 'c'), CANONICAL_RUNTIME_DATABASE),
    PLATFORM_DATABASE_URL: url('ue_runtime_nar', hex(64, 'd'), 'ue_platform_sandbox'),
    AUTH_DATABASE_URL: url('ue_runtime_auth', hex(64, 'e'), CANONICAL_RUNTIME_DATABASE),
    AUTH_SYSTEM_DATABASE_URL: url('ue_runtime_auth_system', hex(64, 'f'), CANONICAL_RUNTIME_DATABASE),
    AUTH_MFA_ENCRYPTION_KEY: hex(64, '1'),
    EVIDENCE_SEAL_KEY: hex(48, '2'),
    REDIS_URL: 'redis://127.0.0.1:56379',
    UE_RUNTIME_REDIS_CONTAINER: 'ue-runtime-redis',
    AZURE_STORAGE_ACCOUNT_NAME: 'devstoreaccount1',
    AZURE_STORAGE_ACCOUNT_KEY: AZURITE_FIXTURE_KEY,
    AZURE_STORAGE_BLOB_ENDPOINT: 'http://127.0.0.1:10000/devstoreaccount1',
    AZURE_BLOB_CONTAINER: 'union-eyes',
    CLAMAV_URL: 'http://127.0.0.1:18080',
    AZURE_KEY_VAULT_URL: `https://vault.ue-v2.localhost:${VAULT_PORT}`,
    IDENTITY_ENDPOINT: `http://127.0.0.1:${IDENTITY_PORT}/metadata/identity/oauth2/token`,
    IDENTITY_HEADER: hex(64, '3'),
    NODE_EXTRA_CA_CERTS: resolve(dir, 'owned-vault-public-ca.pem'),
    UE_V2_LOCAL_VAULT_ALIAS: '1',
    UE_V2_LOCAL_PORTS: `3002,55430,56379,10000,3310,18080,${IDENTITY_PORT},${VAULT_PORT}`,
  }
}

function writePrivateVaultFixture(dir, env) {
  const environment = Object.fromEntries(
    ['AZURE_KEY_VAULT_URL', 'IDENTITY_ENDPOINT', 'IDENTITY_HEADER', 'NODE_EXTRA_CA_CERTS', 'UE_V2_LOCAL_VAULT_ALIAS']
      .map((name) => [name, env[name]]),
  )
  writeFileSync(env.NODE_EXTRA_CA_CERTS, 'synthetic local CA\n', { mode: 0o600 })
  writeFileSync(
    join(dir, 'runtime-vault.json'),
    JSON.stringify({ environment, ports: [IDENTITY_PORT, VAULT_PORT] }),
    { mode: 0o600 },
  )
  chmodSync(join(dir, 'runtime-vault.json'), 0o600)
}

function writePrivateRuntimeFixture(dir, env) {
  writeFileSync(join(dir, 'fixture-auth.json'), '{}\n', { mode: 0o600 })
  chmodSync(join(dir, 'fixture-auth.json'), 0o600)
  writePrivateVaultFixture(dir, env)
}

test('accepts one complete loopback contract', () => {
  const env = sample()
  assert.equal(validateE2eRuntimeContract(env, { azuriteKey: AZURITE_FIXTURE_KEY }), true)
  assert.deepEqual(Object.keys(env).sort(), [...E2E_CONTRACT_FIELDS].sort())
  assert.deepEqual(contractProbePorts(env), [3002, 55430, 56379, 10000, 3310, 18080, IDENTITY_PORT, VAULT_PORT])
  assert.ok(E2E_CONTRACT_SECRETS.includes('IDENTITY_HEADER'))
})

test('refuses the legacy bootstrap database: the E2E runtime is canonical-current only', () => {
  const legacy = sample()
  for (const name of ['DATABASE_URL', 'UE_RUNTIME_OPERATOR_DATABASE_URL', 'UE_RUNTIME_DATABASE_URL', 'SYSTEM_DATABASE_URL', 'AUTH_DATABASE_URL', 'AUTH_SYSTEM_DATABASE_URL']) {
    legacy[name] = legacy[name].replace(`/${CANONICAL_RUNTIME_DATABASE}`, `/${LEGACY_RUNTIME_DATABASE}`)
  }
  assert.throws(() => validateE2eRuntimeContract(legacy), /rejected DATABASE_URL/)
})

test('names every binding that disappears', () => {
  for (const name of E2E_CONTRACT_FIELDS) {
    const env = sample()
    delete env[name]
    assert.throws(() => validateE2eRuntimeContract(env), new RegExp(`missing ${name}`))
  }
})

test('refuses a production host, a shared password, a short seal, and test-auth mode', () => {
  const remote = sample()
  remote.DATABASE_URL = remote.DATABASE_URL.replace('127.0.0.1', 'db.example.com')
  remote.UE_RUNTIME_OPERATOR_DATABASE_URL = remote.DATABASE_URL
  assert.throws(() => validateE2eRuntimeContract(remote), /rejected DATABASE_URL/)
  const shared = sample()
  shared.AUTH_SYSTEM_DATABASE_URL = shared.AUTH_SYSTEM_DATABASE_URL.replace(hex(64, 'f'), hex(64, 'e'))
  assert.throws(() => validateE2eRuntimeContract(shared), /rejected database credentials/)
  const seal = sample()
  seal.EVIDENCE_SEAL_KEY = 'short'
  assert.throws(() => validateE2eRuntimeContract(seal), /rejected EVIDENCE_SEAL_KEY/)
  const bypass = sample()
  bypass.PLAYWRIGHT_TEST_AUTH = 'true'
  assert.throws(() => validateE2eRuntimeContract(bypass), /rejected PLAYWRIGHT_TEST_AUTH/)
  const redis = sample()
  redis.REDIS_URL = 'redis://:secret@127.0.0.1:56379'
  assert.throws(() => validateE2eRuntimeContract(redis), /rejected REDIS_URL/)
  const cloud = sample()
  cloud.AZURE_STORAGE_ACCOUNT_NAME = 'productionstore'
  assert.throws(() => validateE2eRuntimeContract(cloud), /rejected AZURE_STORAGE_ACCOUNT_NAME/)
  const remoteVault = sample()
  remoteVault.AZURE_KEY_VAULT_URL = `https://vault.example.com:${VAULT_PORT}`
  assert.throws(() => validateE2eRuntimeContract(remoteVault), /rejected AZURE_KEY_VAULT_URL/)
  const remoteIdentity = sample()
  remoteIdentity.IDENTITY_ENDPOINT = `http://localhost:${IDENTITY_PORT}/metadata/identity/oauth2/token`
  assert.throws(() => validateE2eRuntimeContract(remoteIdentity), /rejected IDENTITY_ENDPOINT/)
  const missingVaultPort = sample()
  missingVaultPort.UE_V2_LOCAL_PORTS = missingVaultPort.UE_V2_LOCAL_PORTS.replace(`,${VAULT_PORT}`, '')
  assert.throws(() => validateE2eRuntimeContract(missingVaultPort), /rejected UE_V2_LOCAL_PORTS/)
})

test('refuses an unowned or non-loopback container', () => {
  const token = 'a'.repeat(32)
  const labels = { 'nzila.mission': 'UE_DISPOSABLE_LOCAL_RUNTIME', 'nzila.qualification-owner': token }
  const bindings = {
    'ue-runtime-pg': { binding: '127.0.0.1:55430', labels },
    'ue-runtime-redis': { binding: '127.0.0.1:56379', labels },
    'ue-runtime-azurite': { binding: '127.0.0.1:10000', labels },
    'ue-runtime-clamav': { binding: '127.0.0.1:3310', labels },
  }
  assert.doesNotThrow(() => assertOwnedServiceBindings(bindings, token))
  assert.throws(() => assertOwnedServiceBindings({ ...bindings, 'ue-runtime-redis': { binding: '0.0.0.0:56379', labels } }, token), /ue-runtime-redis/)
  assert.throws(() => assertOwnedServiceBindings(bindings, 'b'.repeat(32)), /ue-runtime-pg/)
})

test('builds the Playwright environment from the provisioner without a second list', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ue-contract-'))
  const values = sample(dir)
  writePrivateRuntimeFixture(dir, values)
  const runtime = {
    PLAYWRIGHT_BASE_URL: values.PLAYWRIGHT_BASE_URL,
    UE_RUNTIME_STATE_DIR: dir,
    DATABASE_URL: values.UE_RUNTIME_DATABASE_URL,
    SYSTEM_DATABASE_URL: values.SYSTEM_DATABASE_URL,
    PLATFORM_DATABASE_URL: values.PLATFORM_DATABASE_URL,
    AUTH_DATABASE_URL: values.AUTH_DATABASE_URL,
    AUTH_SYSTEM_DATABASE_URL: values.AUTH_SYSTEM_DATABASE_URL,
    AUTH_MFA_ENCRYPTION_KEY: values.AUTH_MFA_ENCRYPTION_KEY,
    EVIDENCE_SEAL_KEY: values.EVIDENCE_SEAL_KEY,
    AZURE_KEY_VAULT_URL: values.AZURE_KEY_VAULT_URL,
    IDENTITY_ENDPOINT: values.IDENTITY_ENDPOINT,
    IDENTITY_HEADER: values.IDENTITY_HEADER,
    NODE_EXTRA_CA_CERTS: values.NODE_EXTRA_CA_CERTS,
    UE_V2_LOCAL_VAULT_ALIAS: values.UE_V2_LOCAL_VAULT_ALIAS,
    UE_V2_LOCAL_PORTS: `3002,55430,${IDENTITY_PORT},${VAULT_PORT}`,
  }
  const built = contractEnvFromRuntime(runtime, values.DATABASE_URL, AZURITE_FIXTURE_KEY)
  assert.equal(built.UE_ENVIRONMENT, 'local')
  assert.equal(built.PLATFORM_DATABASE_URL, values.PLATFORM_DATABASE_URL)
  assert.equal(built.UE_RUNTIME_REDIS_CONTAINER, 'ue-runtime-redis')
  assert.equal(built.EVIDENCE_SEAL_KEY, values.EVIDENCE_SEAL_KEY)
  assert.equal(built.IDENTITY_HEADER, values.IDENTITY_HEADER)
  assert.deepEqual(contractProbePorts(built), [3002, 55430, 56379, 10000, 3310, 18080, IDENTITY_PORT, VAULT_PORT])
  const workflow = readFileSync(new URL('../../../.github/workflows/e2e.yml', import.meta.url), 'utf8')
  assert.equal(workflow.match(/ue-e2e-runtime-contract\.mjs export/g)?.length, 2)
  assert.equal(workflow.match(/ue-e2e-runtime-contract\.mjs check/g)?.length, 2)
  assert.equal(workflow.includes('EVIDENCE_SEAL_KEY='), false)
  assert.equal(workflow.includes("lines.push('REDIS_URL="), false)
})

test('requires a private local-vault manifest and matching CA binding', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ue-contract-vault-'))
  try {
    const env = sample(dir)
    writePrivateRuntimeFixture(dir, env)
    assert.equal(
      validateE2eRuntimeContract(env, { azuriteKey: AZURITE_FIXTURE_KEY, requireFixture: true }),
      true,
    )

    const manifest = join(dir, 'runtime-vault.json')
    chmodSync(manifest, 0o644)
    assert.throws(
      () => validateE2eRuntimeContract(env, { azuriteKey: AZURITE_FIXTURE_KEY, requireFixture: true }),
      /local vault fixture record/,
    )
    chmodSync(manifest, 0o600)

    const fixture = JSON.parse(readFileSync(manifest, 'utf8'))
    fixture.ports = [IDENTITY_PORT]
    writeFileSync(manifest, JSON.stringify(fixture), { mode: 0o600 })
    chmodSync(manifest, 0o600)
    assert.throws(
      () => validateE2eRuntimeContract(env, { azuriteKey: AZURITE_FIXTURE_KEY, requireFixture: true }),
      /local vault fixture ports/,
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('starts and stops the owned local-vault sidecar with private state', { timeout: 45_000 }, async () => {
  const stateRoot = join(ROOT, '.ue-runtime')
  mkdirSync(stateRoot, { recursive: true, mode: 0o700 })
  const statePath = join(stateRoot, `local-vault-contract-${randomUUID()}`)
  const manifestPath = join(statePath, 'runtime-vault.json')
  const caPath = join(statePath, 'owned-vault-public-ca.pem')
  let stderr = ''
  const child = spawn(process.execPath, ['--import', 'tsx', LOCAL_VAULT_SCRIPT, statePath], {
    cwd: ROOT,
    env: { ...process.env, TSX_TSCONFIG_PATH: join(ROOT, 'apps/union-eyes/tsconfig.json') },
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk) => { stderr += chunk })

  try {
    const until = Date.now() + 30_000
    while (!existsSync(manifestPath) && Date.now() < until) {
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(stderr || 'Local-vault sidecar exited before writing its manifest')
      }
      await new Promise((resolveWait) => setTimeout(resolveWait, 100))
    }
    assert.ok(existsSync(manifestPath), stderr || 'Local-vault sidecar did not become ready')
    assert.equal(statSync(manifestPath).mode & 0o077, 0)
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    assert.equal(manifest.environment.UE_V2_LOCAL_VAULT_ALIAS, '1')
    assert.equal(manifest.ports.length, 2)

    child.kill('SIGTERM')
    const [code, signal] = child.exitCode !== null || child.signalCode !== null
      ? [child.exitCode, child.signalCode]
      : await once(child, 'exit')
    assert.equal(code, 0, stderr)
    assert.equal(signal, null)
    assert.equal(existsSync(manifestPath), false)
    assert.equal(existsSync(caPath), false)
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM')
      const exited = await Promise.race([
        once(child, 'exit').then(() => true),
        new Promise((resolveWait) => setTimeout(() => resolveWait(false), 5_000)),
      ])
      if (!exited) throw new Error('Owned local-vault test sidecar failed to stop')
    }
    rmSync(statePath, { recursive: true, force: true })
  }
})
