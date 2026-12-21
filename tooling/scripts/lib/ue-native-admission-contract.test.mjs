/** Validator unit counterexamples only. No observation here is an actual
 * PostgreSQL, Docker, CI or provider receipt; every object is synthetic input.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { describe, it } from 'node:test'
import { buildReceipt, evaluateNativeAdmission, nativeImageFromSource, NATIVE_ADMISSION_SCHEMA, NATIVE_ADMISSION_BINDING_SCHEMA } from './ue-native-results-contract.mjs'

const imageSource = readFileSync(new URL('../../../apps/union-eyes/scripts/bootstrap-v2/native-postgres-image.ts', import.meta.url), 'utf8')
const image = nativeImageFromSource(imageSource, 'x64')
const sourceSha = 'a'.repeat(40)
const digests = Object.fromEntries(['resultsSha256', 'beforeSha256', 'afterSha256', 'sourcePlanFileSha256', 'sourcePlanDigest', 'sourceAssetFileSha256', 'emitterSha256']
  .map((name, index) => [name, (index + 1).toString(16).repeat(64)]))
const observation = phase => ({
  schema: NATIVE_ADMISSION_SCHEMA, observedAt: `2026-12-21T18:00:0${phase}.000Z`,
  source: { sha: sourceSha, sourcePlanFileSha256: digests.sourcePlanFileSha256,
    sourcePlanDigest: digests.sourcePlanDigest, sourceAssetFileSha256: digests.sourceAssetFileSha256, emitterFileSha256: digests.emitterSha256 },
  target: { database: 'ue_v2_clean_runtime', databaseOid: '18001', serverStarted: '2026-12-21 17:59:00.000000', serverVersion: 160012, port: 55430 },
  docker: { id: 'b'.repeat(64), name: '/ue-runtime-pg', configImage: image, imageId: 'sha256:' + 'c'.repeat(64),
    mission: 'UE_DISPOSABLE_LOCAL_RUNTIME', ownerSha256: 'd'.repeat(64), running: true, oomKilled: false,
    hostIp: '127.0.0.1', hostPort: 55430, startedAt: '2026-12-21T17:58:59.000000000Z' },
  postgres: { version: 160012, vectorAvailableVersion: '0.8.1',
    bootstrapReceipt: { contract_version: '2.0', source_digest: digests.sourcePlanDigest, catalog_digest: 'e'.repeat(64) }, observedCatalogueSha256: 'f'.repeat(64) },
  witness: { version: 'UE_CANONICAL_CURRENT_SOURCE_WITNESS/1', mode: 'CANONICAL_FRESH_CURRENT', geometryProfile: 'FRESH_CURRENT',
    sourcePlanDigest: digests.sourcePlanDigest, sourceInputsDigest: '8'.repeat(64), geometryProfileDigest: '9'.repeat(64), phaseDigest: String(phase).repeat(64) },
  ci: { kind: 'owned-local', architecture: 'x64', platform: 'linux' },
})

describe('native source producers and catalogue query extraction', () => {
  it('imports source producers without loading packaged runtime target geometry and preserves query bytes', () => {
    const root = fileURLToPath(new URL('../../../', import.meta.url))
    const result = JSON.parse(execFileSync(process.execPath, ['--import', 'tsx', '--input-type=commonjs', '-e', `
      const {createHash}=require('node:crypto'),{resolve}=require('node:path');
      const pure=require('./apps/union-eyes/lib/operations/canonical-auth-catalog-queries.ts');
      const witness=require('./tooling/scripts/lib/union-eyes-current-admission-source.ts');
      const writer=require('./tooling/scripts/write-union-eyes-current-catalog.ts');
      const digest=value=>createHash('sha256').update(value).digest('hex');
      process.stdout.write(JSON.stringify({
        witness:typeof witness.issueCanonicalFreshCurrentWitness,
        writer:typeof writer.buildCurrentCatalogOverlay,
        runtimeArtifactLoaded:Object.hasOwn(require.cache,resolve('apps/union-eyes/lib/operations/canonical-catalog-admission.ts')),
        queryObjectSha256:digest(JSON.stringify(pure.CANONICAL_AUTH_QUERIES)),
        pg15MembershipSha256:digest(pure.canonicalAuthMembershipQuery(15)),
        pg16MembershipSha256:digest(pure.canonicalAuthMembershipQuery(16)),
      }));
    `], { cwd: root, encoding: 'utf8', timeout: 30_000,
      env: { ...process.env, TSX_TSCONFIG_PATH: resolve(root, 'apps/union-eyes/tsconfig.json') } }))
    assert.deepEqual(result, {
      witness: 'function', writer: 'function', runtimeArtifactLoaded: false,
      queryObjectSha256: 'c31731916e490e5b6bbaac535582196a03380c9029e2cd88bd068e9c18e0761a',
      pg15MembershipSha256: 'ea78ad69ef6cdf8debdda0d14cf1e6f6ac2327d3bd8b3fa1c7392b91d9e886f9',
      pg16MembershipSha256: '34cff0efd3ce55c07e0fe41a5d89441418778e51ca2364158fd5776d331cb3b8',
    })
  })
})
function fixture(change = () => {}) {
  const before = observation(1), after = observation(2)
  change(before, after)
  const receipt = buildReceipt({ summary: { files: 156, total: 1000, passed: 994, failed: 0, skipped: 6 }, skippedByDesign: [] },
    { SOURCE_SHA: sourceSha, PG_VERSION: '16' }, { resultsSha256: digests.resultsSha256, nativeAdmission: {
      schema: NATIVE_ADMISSION_BINDING_SCHEMA, beforeSha256: digests.beforeSha256, afterSha256: digests.afterSha256, before, after,
    } })
  return { receipt, before, after, sourceSha, expectedImage: image, ...digests }
}
const problems = input => evaluateNativeAdmission(input).problems

describe('native admission data binding (synthetic unit inputs, not native evidence)', () => {
  it('checks a complete consistent pair without claiming independently verified hosted provenance', () => {
    const verdict = evaluateNativeAdmission(fixture())
    assert.deepEqual(verdict.problems, [])
    assert.equal(verdict.summary.independentlyVerifiedHostedProvenance, false)
  })
  it('rejects a native class label, success Boolean and result rows without real observation fields', () => {
    const input = fixture()
    input.receipt = { status: 'PASS', evidenceClass: 'NATIVE_POSTGRES', sourceSha, postgresMajor: 16 }
    input.before = undefined; input.after = undefined
    assert.ok(problems(input).some(message => message.includes('measured native admission')))
  })
  it('rejects a partial source identity and raw-results transplant', () => {
    const input = fixture(); input.sourceSha = 'abc'; input.resultsSha256 = '0'.repeat(64)
    assert.ok(problems(input).some(message => message.includes('complete candidate')))
    assert.ok(problems(input).some(message => message.includes('raw results digest')))
  })
  it('rejects PG15 observations even if the receipt says PG16', () => {
    const input = fixture((before, after) => {
      before.target.serverVersion = after.target.serverVersion = 150017
      before.postgres.version = after.postgres.version = 150017
    })
    assert.ok(problems(input).some(message => message.includes('PostgreSQL16')))
  })
  it('records an actual PG16 patch version without inventing an unmeasured patch requirement', () => {
    const input = fixture((before, after) => {
      before.target.serverVersion = after.target.serverVersion = 160011
      before.postgres.version = after.postgres.version = 160011
    })
    assert.deepEqual(problems(input), [])
    input.after.postgres.version = 160012
    assert.ok(problems(input).some(message => message.includes('bootstrap and complete catalogue')))
  })
  it('rejects mutable images, public ports, wrong ownership and failed container state', () => {
    for (const mutate of [docker => { docker.configImage = 'postgres:16' }, docker => { docker.hostIp = '0.0.0.0' },
      docker => { docker.mission = 'other' }, docker => { docker.ownerSha256 = '' }, docker => { docker.oomKilled = true }]) {
      const input = fixture((before, after) => { mutate(before.docker); mutate(after.docker) })
      assert.ok(problems(input).some(message => message.includes('pinned owned loopback')))
    }
  })
  it('rejects a foreign or component database and mismatched source plan or source asset', () => {
    for (const mutate of [item => { item.target.database = 'component' }, item => { item.source.sourcePlanDigest = '0'.repeat(64) },
      item => { item.source.sourceAssetFileSha256 = '0'.repeat(64) }]) {
      assert.ok(problems(fixture((before, after) => { mutate(before); mutate(after) })).length > 0)
    }
  })
  it('rejects missing current witness and stale issuer source bytes', () => {
    assert.ok(problems(fixture((before, after) => { before.witness.version = after.witness.version = 'Boolean-only' }))
      .some(message => message.includes('current witness')))
    assert.ok(problems(fixture((before, after) => { before.source.emitterFileSha256 = after.source.emitterFileSha256 = '0'.repeat(64) }))
      .some(message => message.includes('emitter')))
  })
  it('rejects a restart, changed container or catalogue across the test run', () => {
    for (const mutate of [after => { after.target.serverStarted = '2026-12-21 18:01:00.000000' },
      after => { after.docker.id = '0'.repeat(64) }, after => { after.postgres.observedCatalogueSha256 = '0'.repeat(64) }]) {
      assert.ok(problems(fixture((_, after) => mutate(after))).some(message => message.includes('changed during execution')))
    }
  })
  it('rejects capture-byte substitution and inconsistent embedded JSON', () => {
    const input = fixture(); input.beforeSha256 = '0'.repeat(64)
    assert.ok(problems(input).some(message => message.includes('raw admission digests')))
    const embedded = fixture(); embedded.receipt.nativeAdmission.before = { schema: NATIVE_ADMISSION_SCHEMA }
    assert.ok(problems(embedded).some(message => message.includes('embedded admission')))
  })
  it('does not authenticate a hosted run from GITHUB-like flags alone', () => {
    const input = fixture((before, after) => {
      before.ci = after.ci = { kind: 'github-actions', repository: 'anungisa/nzila-os', runId: '1' }
    })
    assert.ok(problems(input).some(message => message.includes('hosted native-job')))
  })
  it('rejects a receipt transplanted from another complete hosted run or attempt', () => {
    const input = fixture((before, after) => {
      before.ci = after.ci = { kind: 'github-actions', repository: 'anungisa/nzila-os', runId: '100',
        runAttempt: '2', workflowRef: 'anungisa/nzila-os/.github/workflows/ue-native-postgres.yml@refs/heads/main',
        workflowSha: sourceSha, job: 'combined-schema', runnerEnvironment: 'github-hosted',
        runnerOs: 'Linux', runnerArch: 'X64', architecture: 'x64' }
    })
    input.receipt.runId = '100'; input.receipt.runAttempt = '2'
    assert.deepEqual(problems(input), [])
    input.receipt.runAttempt = '1'
    assert.ok(problems(input).some(message => message.includes('measured hosted run and attempt')))
    input.receipt.runAttempt = '2'; input.receipt.runId = '99'
    assert.ok(problems(input).some(message => message.includes('measured hosted run and attempt')))
  })
  it('pins both architectures to existing source and refuses unsupported architectures or mutable source', () => {
    assert.match(nativeImageFromSource(imageSource, 'arm64'), /@sha256:[a-f0-9]{64}$/)
    assert.throws(() => nativeImageFromSource(imageSource, 'riscv64'), /Exact source-owned/)
    assert.throws(() => nativeImageFromSource("const images={x64:'postgres:16'}", 'x64'), /Exact source-owned/)
    assert.equal(fileURLToPath(new URL('../../../apps/union-eyes/scripts/bootstrap-v2/native-postgres-image.ts', import.meta.url)).endsWith('/native-postgres-image.ts'), true)
  })
})
