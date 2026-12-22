import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { describe, it } from 'node:test'
import { CAPACITY_GUARD_BYTES, UNUSED_HOSTED_SDKS, assertNoSdkMount, inspectUnusedSdk, prepareHostedCapacity, verifyHostedToken, hostedTokenRequestUrl } from './prepare-ue-hosted-capacity.mjs'

const GiB = 1024 ** 3
const env = { GITHUB_WORKFLOW_REF: 'anungisa/nzila-os/.github/workflows/ue-native-postgres.yml@refs/heads/integration/ue-s2-source-20261221', GITHUB_WORKFLOW_SHA: 'a'.repeat(40), GITHUB_SHA: 'b'.repeat(40), GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '1', GITHUB_EVENT_NAME: 'workflow_dispatch' }
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const jwks = { keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'test-signing-key', use: 'sig', alg: 'RS256' }] }
const claims = { iss: 'https://token.actions.githubusercontent.com', aud: 'urn:nzila:union-eyes:hosted-capacity', repository: 'anungisa/nzila-os', repository_owner: 'anungisa', runner_environment: 'github-hosted', workflow_ref: env.GITHUB_WORKFLOW_REF, workflow_sha: env.GITHUB_WORKFLOW_SHA, sha: env.GITHUB_SHA, run_id: '123', run_attempt: '1', event_name: 'workflow_dispatch', iat: 1000, nbf: 1000, exp: 1300 }
function token(body = claims, header = { alg: 'RS256', typ: 'JWT', kid: 'test-signing-key' }) {
  const encoded = [header, body].map(value => Buffer.from(JSON.stringify(value)).toString('base64url')).join('.')
  return `${encoded}.${sign('RSA-SHA256', Buffer.from(encoded), privateKey).toString('base64url')}`
}
const health = bytes => ({ workload: 'full-qualification', requiredFreeBytes: 20 * GiB, volumes: [{ paths: ['/checkout', '/scratch'], freeBytes: bytes, admitsWorkload: bytes >= 20 * GiB }], admitsWorkload: bytes >= 20 * GiB, cleanupExecuted: false })

describe('authenticated hosted capacity preparation', () => {
  it('accepts actual regional and legacy GitHub OIDC request endpoints while rejecting alternate destinations', () => {
    for (const hostname of ['vstoken.actions.githubusercontent.com', 'run-actions-3-azure-eastus.actions.githubusercontent.com']) {
      const request = hostedTokenRequestUrl(`https://${hostname}/job/token?api-version=2.0`)
      assert.equal(request.hostname, hostname)
      assert.equal(request.searchParams.get('api-version'), '2.0')
    }
    for (const value of [
      'https://actions.githubusercontent.com/token', 'https://vstoken.actions.githubusercontent.com.evil.invalid/token',
      'https://evil-actions.githubusercontent.com/token', 'https://githubusercontent.com/token',
      'http://vstoken.actions.githubusercontent.com/token', 'https://127.0.0.1/token',
      'https://user:password@vstoken.actions.githubusercontent.com/token',
      'https://vstoken.actions.githubusercontent.com:8443/token',
      'https://vstoken.actions.githubusercontent.com/token#fragment',
      ' https://vstoken.actions.githubusercontent.com/token',
      'https://vstoken.actions.githubusercontent.com/to\tken',
    ]) assert.throws(() => hostedTokenRequestUrl(value))
  })

  it('requires a valid official issuer signature and exact hosted job claims', () => {
    assert.equal(verifyHostedToken(token(), jwks, env, 1020).repository, 'anungisa/nzila-os')
    const repositoryChecks = { ...env, GITHUB_WORKFLOW_REF: env.GITHUB_WORKFLOW_REF.replace('ue-native-postgres', 'ue-full-regression') }
    const repositoryClaims = { ...claims, workflow_ref: repositoryChecks.GITHUB_WORKFLOW_REF }
    assert.equal(verifyHostedToken(token(repositoryClaims), jwks, repositoryChecks, 1020).workflow_ref, repositoryChecks.GITHUB_WORKFLOW_REF)
    assert.throws(() => verifyHostedToken(token(repositoryClaims), jwks, env, 1020), /workflow_ref differs from this Actions job/)
    for (const changed of [{ runner_environment: 'self-hosted' }, { repository: 'anungis437/nzila-os' }, { aud: 'other' }, { run_id: '124' }, { sha: 'c'.repeat(40) }, { workflow_ref: 'anungisa/nzila-os/.github/workflows/other.yml@refs/heads/main' }, { iat: 1, nbf: 1 }, { exp: 1020 }]) {
      assert.throws(() => verifyHostedToken(token({ ...claims, ...changed }), jwks, env, 1020))
    }
    const split = token().split('.')
    split[1] = Buffer.from(JSON.stringify({ ...claims, runner_environment: 'self-hosted' })).toString('base64url')
    assert.throws(() => verifyHostedToken(split.join('.'), jwks, env, 1020), /signature is invalid/)
    assert.throws(() => verifyHostedToken(token(), { keys: [] }, env, 1020))
  })

  it('refuses non-allowlisted, symlinked, writable, foreign-owned and foreign-device paths', () => {
    const plain = { isDirectory: () => true, isSymbolicLink: () => false, uid: 0, mode: 0o40755, dev: 1 }
    inspectUnusedSdk(UNUSED_HOSTED_SDKS[0], 1, () => plain, path => path)
    assert.throws(() => inspectUnusedSdk('/var/lib/docker', 1, () => plain, path => path), /allowlist/)
    for (const altered of [{ isSymbolicLink: () => true }, { uid: 1001 }, { mode: 0o40777 }, { dev: 2 }]) {
      assert.throws(() => inspectUnusedSdk(UNUSED_HOSTED_SDKS[0], 1, () => ({ ...plain, ...altered }), path => path))
    }
    assert.throws(() => inspectUnusedSdk(UNUSED_HOSTED_SDKS[0], 1, () => plain, () => '/different'))
  })

  it('does not remove SDKs with enough space or without explicit apply authorization', async () => {
    for (const [bytes, apply] of [[CAPACITY_GUARD_BYTES, true], [19 * GiB, false]]) {
      let removed = false
      const result = await prepareHostedCapacity({ apply }, { identity: async () => ({ verified: true }), measure: () => health(bytes), inspect: () => { throw new Error('must not inspect') }, remove: () => { removed = true } })
      assert.equal(removed, false)
      assert.equal(result.qualificationExecuted, false)
      assert.equal(result.requiredFreeBytes, 20 * GiB)
      assert.equal(result.guardSatisfied, bytes >= CAPACITY_GUARD_BYTES)
    }
  })

  it('refuses mounted SDK roots and nested volumes including same-device bind mounts', () => {
    const mount = path => `99 1 8:1 / ${path} rw - ext4 /dev/root rw`
    assertNoSdkMount('/usr/local/lib/android', mount('/var/lib/docker'))
    assert.throws(() => assertNoSdkMount('/usr/local/lib/android', mount('/usr/local/lib/android')), /mounted volume/)
    assert.throws(() => assertNoSdkMount('/usr/local/lib/android', mount('/usr/local/lib/android/sdk')), /mounted volume/)
  })

  it('measures actual capacity after each single allowlisted cleanup and stops at its guard', async () => {
    let bytes = 19 * GiB
    const removed = [], inspected = []
    const result = await prepareHostedCapacity({ apply: true }, { identity: async () => ({ verified: true }), measure: () => health(bytes), inspect: path => inspected.push(path), inventory: () => 2 * GiB, remove: path => { removed.push(path); bytes += 2 * GiB } })
    assert.deepEqual(removed, ['/usr/local/lib/android'])
    assert.deepEqual(inspected, ['/usr/local/lib/android', '/usr/local/lib/android'])
    assert.equal(result.after.volumes[0].freeBytes, 21 * GiB)
    assert.equal(result.cleanupExecuted, true)
    assert.equal(result.guardSatisfied, true)
  })

  it('will not remove anything after failed hosted authentication or unsafe path inspection', async () => {
    let removed = 0
    const deps = { identity: async () => { throw new Error('invalid hosted identity') }, measure: () => health(19 * GiB), inspect: () => {}, inventory: () => GiB, remove: () => { removed++ } }
    await assert.rejects(prepareHostedCapacity({ apply: true }, deps), /invalid hosted identity/)
    await assert.rejects(prepareHostedCapacity({ apply: true }, { ...deps, identity: async () => ({}), inspect: () => { throw new Error('unsafe SDK path') } }), /unsafe SDK path/)
    assert.equal(removed, 0)
  })

  it('retains a failed capacity result when allowed SDK removal cannot meet the unchanged minimum', async () => {
    const result = await prepareHostedCapacity({ apply: true }, { identity: async () => ({}), measure: () => health(19 * GiB), inspect: () => {}, inventory: () => 0, remove: () => {} })
    assert.equal(result.actions.length, 3)
    assert.equal(result.admitsCapacity, false)
    assert.equal(result.guardSatisfied, false)
    assert.equal(result.qualificationExecuted, false)
  })
})
