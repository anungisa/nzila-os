/** Reclaim only unused SDKs on the authenticated disposable Ubuntu CI runner.
 * This measures capacity admission only; it is never qualification evidence.
 */
import assert from 'node:assert/strict'
import { createPublicKey, verify } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { userInfo } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { storageHealth } from './development-storage-health.mjs'
import { requirePrivateQualificationEnvironment } from './lib/ue-private-qualification-environment.cjs'

const GiB = 1024 ** 3
export const CAPACITY_GUARD_BYTES = 20.5 * GiB
export const UNUSED_HOSTED_SDKS = Object.freeze(['/usr/local/lib/android', '/usr/share/dotnet', '/opt/ghc'])
const ISSUER = 'https://token.actions.githubusercontent.com'
const AUDIENCE = 'urn:nzila:union-eyes:hosted-capacity'
const WORKSPACE = '/home/runner/work/nzila-os/nzila-os'
const SCRATCH = '/home/runner/work/_temp'
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

export function verifyHostedToken(token, jwks, env, nowSeconds = Date.now() / 1000) {
  assert.equal(typeof token, 'string')
  assert.ok(token.length < 24000)
  const parts = token.split('.')
  assert.equal(parts.length, 3, 'Expected the actual Actions OIDC JWT')
  assert.ok(parts.every(part => /^[A-Za-z0-9_-]+$/.test(part)))
  const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'))
  assert.equal(header.alg, 'RS256')
  assert.equal(header.typ, 'JWT')
  assert.ok(typeof header.kid === 'string' && header.kid.length > 0)
  const keys = jwks?.keys?.filter(key => key.kid === header.kid && key.kty === 'RSA' && key.use === 'sig' && key.alg === 'RS256')
  assert.equal(keys?.length, 1, 'Exactly one official issuer signing key must match')
  const publicKey = createPublicKey({ key: keys[0], format: 'jwk' })
  assert.equal(verify('RSA-SHA256', Buffer.from(parts.slice(0, 2).join('.')), publicKey, Buffer.from(parts[2], 'base64url')), true, 'Actions OIDC signature is invalid')
  const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
  assert.equal(claims.iss, ISSUER)
  assert.equal(claims.aud, AUDIENCE)
  assert.equal(claims.repository, 'anungisa/nzila-os')
  assert.equal(claims.repository_owner, 'anungisa')
  assert.equal(claims.runner_environment, 'github-hosted')
  assert.ok(['workflow_dispatch', 'pull_request', 'push'].includes(claims.event_name))
  assert.equal(claims.event_name, env.GITHUB_EVENT_NAME)
  assert.match(claims.workflow_ref, /^anungisa\/nzila-os\/\.github\/workflows\/(?:ue-native-postgres|ue-http-runtime|ue-bootstrap-v2-provenance|ue-full-regression)\.yml@refs\//)
  for (const [claim, variable] of [['workflow_ref', 'GITHUB_WORKFLOW_REF'], ['workflow_sha', 'GITHUB_WORKFLOW_SHA'], ['sha', 'GITHUB_SHA'], ['run_id', 'GITHUB_RUN_ID'], ['run_attempt', 'GITHUB_RUN_ATTEMPT']]) {
    assert.ok(typeof env[variable] === 'string' && env[variable].length > 0, `Missing ${variable}`)
    assert.equal(claims[claim], env[variable], `${claim} differs from this Actions job`)
  }
  assert.match(claims.workflow_sha, /^[0-9a-f]{40}$/)
  assert.match(claims.sha, /^[0-9a-f]{40}$/)
  assert.match(claims.run_id, /^[1-9][0-9]*$/)
  assert.match(claims.run_attempt, /^[1-9][0-9]*$/)
  assert.ok([claims.iat, claims.nbf, claims.exp].every(Number.isSafeInteger))
  assert.ok(claims.nbf <= nowSeconds && claims.iat <= nowSeconds && claims.exp > nowSeconds, 'Actions OIDC token is not currently valid')
  assert.ok(nowSeconds - claims.iat <= 120 && claims.exp - claims.iat <= 900, 'Actions OIDC token is not freshly issued')
  return Object.fromEntries(['iss', 'aud', 'repository', 'runner_environment', 'workflow_ref', 'workflow_sha', 'sha', 'run_id', 'run_attempt', 'event_name'].map(key => [key, claims[key]]))
}

async function boundedJson(url, options = {}) {
  const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(15000) })
  assert.equal(response.status, 200, 'Official OIDC endpoint did not succeed')
  const reader = response.body.getReader()
  const chunks = []
  let bytes = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.length
      assert.ok(bytes <= 65536, 'OIDC response exceeds its bound')
      chunks.push(Buffer.from(value))
    }
  } finally { await reader.cancel() }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

/** The request endpoint is supplied by the runner and lives under GitHub's
 * documented OIDC transport namespace. The signed token issuer stays fixed.
 * https://docs.github.com/en/actions/reference/runners/github-hosted-runners#communication-requirements-for-github-hosted-runners */
export function hostedTokenRequestUrl(value) {
  assert.ok(typeof value === 'string' && value.trim() === value && !/\s/.test(value), 'Canonical runner token URL required')
  const request = new URL(value)
  assert.equal(request.protocol, 'https:')
  assert.match(request.hostname, /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.actions\.githubusercontent\.com$/, 'Runner token URL must remain in the official GitHub Actions namespace')
  assert.equal(request.port, '')
  assert.equal(request.username, '')
  assert.equal(request.password, '')
  assert.equal(request.hash, '')
  return request
}

async function authenticatedHostedIdentity(env) {
  assert.equal(process.platform, 'linux', 'SDK cleanup is restricted to the disposable Linux runner')
  assert.equal(process.arch, 'x64')
  assert.equal(env.GITHUB_ACTIONS, 'true')
  assert.equal(env.RUNNER_ENVIRONMENT, 'github-hosted')
  assert.equal(env.RUNNER_OS, 'Linux')
  assert.equal(env.GITHUB_REPOSITORY, 'anungisa/nzila-os')
  assert.ok(!env.NODE_TLS_REJECT_UNAUTHORIZED || env.NODE_TLS_REJECT_UNAUTHORIZED === '1', 'TLS verification must remain enabled')
  assert.ok(!env.NODE_EXTRA_CA_CERTS && !env.NODE_USE_SYSTEM_CA, 'OIDC verification uses the default trusted issuer transport')
  assert.equal(env.GITHUB_WORKSPACE, WORKSPACE)
  assert.equal(realpathSync(ROOT), WORKSPACE)
  assert.equal(env.RUNNER_TEMP, SCRATCH)
  assert.equal(realpathSync(SCRATCH), SCRATCH)
  const user = userInfo()
  assert.equal(user.username, 'runner')
  assert.equal(user.homedir, '/home/runner')
  assert.ok(user.uid > 0)
  const release = readFileSync('/etc/os-release', 'utf8')
  assert.match(release, /^ID=ubuntu$/m)
  assert.match(release, /^VERSION_ID="24\.04"$/m)
  assert.ok(typeof env.ACTIONS_ID_TOKEN_REQUEST_TOKEN === 'string' && env.ACTIONS_ID_TOKEN_REQUEST_TOKEN.length > 0, 'This job requires id-token:write for the hosted identity check')
  const request = hostedTokenRequestUrl(env.ACTIONS_ID_TOKEN_REQUEST_URL)
  request.searchParams.set('audience', AUDIENCE)
  const actual = await boundedJson(request, { headers: { Authorization: `bearer ${env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` } })
  const jwks = await boundedJson(`${ISSUER}/.well-known/jwks`)
  return verifyHostedToken(actual.value, jwks, env)
}

export function inspectUnusedSdk(path, device, stat = lstatSync, canonical = realpathSync) {
  assert.ok(UNUSED_HOSTED_SDKS.includes(path), 'SDK path is outside the fixed allowlist')
  for (let current = path;; current = dirname(current)) {
    const info = stat(current)
    assert.ok(info.isDirectory() && !info.isSymbolicLink(), `SDK path component is not a plain directory: ${current}`)
    assert.equal(canonical(current), current, 'SDK path must be canonical')
    assert.equal(info.uid, 0, 'SDK path components must be owned by root')
    assert.equal(info.mode & 0o022, 0, 'SDK path components must not be writable by another user')
    assert.equal(info.dev, device, 'SDK cleanup must stay on the measured runner allocation')
    if (current === '/') break
  }
}

export function assertNoSdkMount(path, mountInfo) {
  assert.ok(UNUSED_HOSTED_SDKS.includes(path))
  const mounts = mountInfo.trim().split('\n').map(line => line.split(' ')[4])
  assert.ok(!mounts.some(mount => mount === path || mount?.startsWith(`${path}/`)), 'SDK cleanup must not traverse a mounted volume')
}

export async function prepareHostedCapacity({ apply = false, env = process.env } = {}, deps = {}) {
  requirePrivateQualificationEnvironment(process.env)
  requirePrivateQualificationEnvironment(env)
  const identity = await (deps.identity ?? authenticatedHostedIdentity)(env)
  const measure = deps.measure ?? (() => storageHealth([WORKSPACE, SCRATCH], 'full-qualification'))
  const inspect = deps.inspect ?? (path => inspectUnusedSdk(path, lstatSync(WORKSPACE).dev))
  const remove = deps.remove ?? (path => {
    assertNoSdkMount(path, readFileSync('/proc/self/mountinfo', 'utf8'))
    execFileSync('/usr/bin/sudo', ['-n', '/usr/bin/rm', '-rf', '--one-file-system', '--preserve-root=all', '--', path], { stdio: ['ignore', 'ignore', 'pipe'], timeout: 120000 })
  })
  const inventory = deps.inventory ?? (path => Number(execFileSync('/usr/bin/du', ['--summarize', '--block-size=1', '--no-dereference', '--', path], { encoding: 'utf8', timeout: 30000 }).trim().split(/\s+/)[0]))
  const record = { version: 'UE_AUTHENTICATED_HOSTED_CAPACITY/1', observedAt: new Date().toISOString(), identity, qualificationExecuted: false, requiredFreeBytes: 20 * GiB, cleanupGuardBytes: CAPACITY_GUARD_BYTES, cleanupAuthorized: apply, cleanupExecuted: false, actions: [], before: measure() }
  const sufficient = health => health.volumes.every(volume => volume.freeBytes >= CAPACITY_GUARD_BYTES)
  let actual = record.before
  for (const path of UNUSED_HOSTED_SDKS) {
    if (sufficient(actual) || !apply) break
    try { inspect(path) }
    catch (error) {
      if (error?.code === 'ENOENT') { record.actions.push({ path, disposition: 'ABSENT' }); continue }
      throw error
    }
    const measuredBytes = inventory(path)
    assert.ok(Number.isSafeInteger(measuredBytes) && measuredBytes >= 0, 'SDK inventory measurement failed')
    // Recheck the complete root-owned canonical path immediately before deletion.
    inspect(path)
    remove(path)
    record.cleanupExecuted = true
    actual = measure()
    record.actions.push({ path, disposition: 'REMOVED_UNUSED_HOSTED_SDK', measuredBytes, after: actual })
  }
  record.after = measure()
  record.admitsCapacity = record.after.admitsWorkload
  record.guardSatisfied = sufficient(record.after)
  return record
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    assert.ok(process.argv.slice(2).length <= 1 && (!process.argv[2] || process.argv[2] === '--apply'), 'Only the explicit --apply option is supported')
    const result = await prepareHostedCapacity({ apply: process.argv[2] === '--apply' })
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
    process.exitCode = result.guardSatisfied ? 0 : 1
  } catch (error) {
    process.stdout.write(`${JSON.stringify({ version: 'UE_AUTHENTICATED_HOSTED_CAPACITY/1', status: 'REFUSED', error: error instanceof Error ? error.message : 'Capacity admission failed', qualificationExecuted: false })}\n`)
    process.exitCode = 2
  }
}
