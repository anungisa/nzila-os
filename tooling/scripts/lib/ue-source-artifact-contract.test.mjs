import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import vm from 'node:vm'
import ts from 'typescript'
import { catalogContractDigest } from '../../../apps/union-eyes/lib/operations/catalog-admission-core.mjs'
import { projectManagedSourceFailure } from './ue-managed-source-diagnostics.mjs'
import './ue-view-catalog.test.mjs'
import './ue-proof-recovery-view-source.test.mjs'
import './ue-proof-recovery-view-owner.test.mjs'
import './ue-frozen-demo-private.test.mjs'
import './union-eyes-original-physical-scope.test.mjs'
import { parse as parseYaml } from 'yaml'
import { SOURCE_ARTIFACT_PATHS, assertSourceArtifactChanges, sourceArtifactReceipt } from './ue-source-artifact-contract.mjs'
const files = SOURCE_ARTIFACT_PATHS.map(path => ({ path, bytes: 1, sha256: 'a'.repeat(64) }))
const receipt = changes => sourceArtifactReceipt({ candidate: 'b'.repeat(40), tree: 'c'.repeat(40), files, changed: [], context: {}, ...changes })
test('limits source generation to the current plan, catalog, six source contracts and 34 unregistered SQL artifacts', () => {
  assert.equal(SOURCE_ARTIFACT_PATHS.length, 42)
  assertSourceArtifactChanges([...SOURCE_ARTIFACT_PATHS])
  assert.throws(() => assertSourceArtifactChanges(['apps/union-eyes/.env.local']), /non-artifact/)
  assert.throws(() => assertSourceArtifactChanges(['apps/union-eyes/db/auth/security-companions.ts']), /non-artifact/)
  assert.throws(() => assertSourceArtifactChanges(['apps/union-eyes/db/auth/managed-predecessor-table-geometry-contract.json']), /non-artifact/)
})
test('never produces a qualification, production or acceptance receipt', () => {
  const result = receipt({})
  assert.equal(result.authority, 'SOURCE_PREPARATION_ONLY')
  for (const key of ['nativeExecuted', 'servedExecuted', 'providerExecuted', 'step2Accepted']) assert.equal(result[key], false)
  assert.equal(result.deploymentAuthorization, 'NONE')
  assert.throws(() => receipt({ files: files.slice(1) }))
})
test('workflow preparation is opt-in, scoped to source authoring and leaves normal check/native admission intact', () => {
  const workflow = parseYaml(readFileSync(new URL('../../../.github/workflows/ue-bootstrap-v2-provenance.yml', import.meta.url), 'utf8'))
  assert.deepEqual(workflow.permissions, { contents: 'read' })
  assert.deepEqual(workflow.on.workflow_dispatch.inputs.regenerate_source_artifacts, {
    description: 'Generate reviewable current source plan/catalog/SQL only; no qualification or deployment.',
    required: false, type: 'boolean', default: false,
  })
  assert.deepEqual(workflow.on.workflow_dispatch.inputs.author_ocr_dependencies, {
    description: 'Generate the exact two bundled OCR model dependencies and lock for source review only.',
    required: false, type: 'boolean', default: false,
  })
  const conditions = {
    'invalid-source-mode': "github.event_name == 'workflow_dispatch' && inputs.regenerate_source_artifacts && inputs.author_ocr_dependencies",
    provenance: "github.event_name != 'workflow_dispatch' || (!inputs.regenerate_source_artifacts && !inputs.author_ocr_dependencies)",
    'invitation-concurrency': "github.event_name != 'workflow_dispatch' || (!inputs.regenerate_source_artifacts && !inputs.author_ocr_dependencies)",
    'runtime-security-native': "github.event_name != 'workflow_dispatch' || (!inputs.regenerate_source_artifacts && !inputs.author_ocr_dependencies)",
    'source-artifacts': "github.event_name == 'workflow_dispatch' && inputs.regenerate_source_artifacts && !inputs.author_ocr_dependencies",
    'source-regressions': "github.event_name == 'workflow_dispatch' && inputs.regenerate_source_artifacts && !inputs.author_ocr_dependencies",
    'ocr-dependency-source': "github.event_name == 'workflow_dispatch' && inputs.author_ocr_dependencies && !inputs.regenerate_source_artifacts",
  }
  assert.deepEqual(Object.keys(workflow.jobs).sort(), Object.keys(conditions).sort())
  for (const [id, job] of Object.entries(workflow.jobs)) {
    assert.equal(job.environment, undefined)
    assert.deepEqual(job.permissions, id === 'source-artifacts' ? { contents: 'read', 'id-token': 'write' } : id === 'source-regressions' ? { contents: 'read' } : undefined)
    assert.equal(job.if, conditions[id])
  }
  const commands = id => workflow.jobs[id].steps.map(step => step.run ?? '').join('\n')
  assert.match(commands('source-artifacts'), /prepare-ue-current-source-artifacts\.mjs/)
  assert.doesNotMatch(commands('source-artifacts'), /qualification:native|azure\/login|deploy/)
  const sourceSteps = workflow.jobs['source-artifacts'].steps
  const generationIndex = sourceSteps.findIndex(step => /prepare-ue-current-source-artifacts\.mjs/.test(step.run ?? ''))
  const ssoIndex = sourceSteps.findIndex(step => /sso-provider-constructor-source\.test\.ts/.test(step.run ?? ''))
  assert.ok(generationIndex >= 0 && generationIndex < ssoIndex, 'SSO source fixture must read the actual regenerated plan, never the stale committed predecessor plan')
  assert.match(commands('provenance'), /plan\.ts --self-test --check/)
  assert.match(commands('provenance'), /qualification:native-case-decisions/)
  assert.equal(commands('invalid-source-mode'), 'exit 1')
  assert.doesNotMatch(commands('ocr-dependency-source'), /qualification:native|azure\/login|deploy/)
  const dependencySteps = workflow.jobs['ocr-dependency-source'].steps
  const guardIndex = dependencySteps.findIndex(step => /ue-private-qualification-preload/.test(step.run ?? ''))
  const setupIndex = dependencySteps.findIndex(step => step.uses === './.github/actions/setup-monorepo')
  assert.ok(guardIndex >= 0 && guardIndex < setupIndex)
  assert.equal(dependencySteps[setupIndex].with.install, 'false')
})
test('actual producer refuses missing collector input, reused output and checkout aliases before writing', () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url)), dir = mkdtempSync(join(tmpdir(), 'ue-artifact-admission-'))
  const run = out => {
    const env = { ...process.env }; delete env.UE_V2_WHEELHOUSE
    return spawnSync(process.execPath, ['tooling/scripts/prepare-ue-current-source-artifacts.mjs', '--out', out], {
      cwd: root, env, encoding: 'utf8', timeout: 15_000,
    })
  }
  try {
    const fresh = join(dir, 'fresh'), missing = run(fresh)
    assert.equal(missing.status, 1); assert.match(missing.stderr, /UE_V2_WHEELHOUSE_REQUIRED/)
    assert.equal(existsSync(fresh), false)
    const reused = run(dir)
    assert.equal(reused.status, 1); assert.match(reused.stderr, /fresh source artifact output/)
    const alias = join(dir, 'checkout'); symlinkSync(root, alias, 'dir')
    const viaAlias = run(join(alias, 'refused-source-output'))
    assert.equal(viaAlias.status, 1); assert.match(viaAlias.stderr, /outside the source checkout/)
    assert.equal(existsSync(resolve(root, 'refused-source-output')), false)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

// Execute the actual extracted implementation with closed data-only imports.
// Runtime guard initialization is deliberately forbidden by this test port.
const pureContract = () => {
  const source = readFileSync(new URL('../../../apps/union-eyes/lib/operations/canonical-catalog-contract.ts', import.meta.url), 'utf8')
  const base = { payload: { entries: [{ table: 'historical', classification: 'CONTAINED_NO_AUTHORITY', runtime: [], system: [] }], nonPublic: [] } }
  base.digest = catalogContractDigest(base.payload)
  const overlay = { entries: [{ table: 'current', classification: 'CURRENT', runtime: ['SELECT'], system: [], decision: 'source' }], currentSecurity: {
    nonPublic: [{ schema: 'audit', table: 'event' }], runtimeSchemaUsage: ['public'], systemSchemaUsage: [], approvedColumnGrants: [], dedicatedRolePrivileges: [],
    currentFunctions: [{ signature: 'source()' }], currentFunctionExecutionAttributes: [], policies: [], policyTables: ['current'], completeCompanionSource: { sourcePlanDigest: 'source' },
    requiredSessionPolicy: { name: 'session' }, requiredContainedParentPolicies: [], requiredPhysicalTriggers: [],
  } }
  const module = { exports: {} }, imports = []
  const code = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText
  vm.runInNewContext(code, { exports: module.exports, module, structuredClone, require: name => {
    imports.push(name)
    if (name === './catalog-authority-contract.json') return base
    if (name === './catalog-v2-decisions.json') return overlay
    if (name === './catalog-admission-core.mjs') return { catalogContractDigest }
    throw Error('Runtime dependency forbidden for pure source projection')
  } })
  return { api: module.exports, base, overlay, imports }
}
test('pure contract preserves exact current authority data and digest without initializing runtime admission', () => {
  const { api, base, overlay, imports } = pureContract(), before = JSON.stringify({ base, overlay })
  const actual = api.canonicalCatalogContract()
  assert.deepEqual(JSON.parse(JSON.stringify(actual.payload.entries)), overlay.entries.map(({ decision, ...row }) => row))
  assert.deepEqual(actual.payload.currentFunctions, overlay.currentSecurity.currentFunctions)
  assert.deepEqual(actual.payload.completeCompanionSource, overlay.currentSecurity.completeCompanionSource)
  assert.equal(actual.digest, catalogContractDigest(actual.payload))
  assert.equal(JSON.stringify({ base, overlay }), before)
  assert.deepEqual(imports.sort(), ['./catalog-admission-core.mjs', './catalog-authority-contract.json', './catalog-v2-decisions.json'].sort())
})
test('pure source projection preserves invalid historical digest and absent current-source denial', () => {
  const { api, base } = pureContract(), invalid = { ...base, digest: 'invalid' }
  assert.equal(api.canonicalCatalogContractFromOverlay(invalid, { entries: [] }), invalid)
  const absent = api.canonicalCatalogContractFromOverlay(base, { entries: [] })
  assert.equal(absent.payload.currentFunctions, undefined)
  assert.deepEqual(absent.payload.entries, base.payload.entries)
  assert.equal(absent.digest, catalogContractDigest(absent.payload))
})
test('source planning avoids runtime admission while each actual executor initializes it before client effects', () => {
  const root = new URL('../../../', import.meta.url), read = path => readFileSync(new URL(path, root), 'utf8')
  const planner = read('tooling/scripts/lib/ue-v2-forward-upgrade.ts')
  assert.match(planner, /import \{ canonicalCatalogContract \} from ['"].*canonical-catalog-contract['"]/)
  assert.doesNotMatch(planner, /from ['"].*canonical-catalog-admission['"]/)
  const runtime = read('tooling/scripts/lib/ue-v2-forward-upgrade-runtime.ts')
  for (const fn of ['executeForwardUpgrade', 'verifyForwardTarget']) {
    const start = runtime.indexOf('export async function ' + fn), body = runtime.indexOf(') {', start)
    assert.ok(start >= 0 && body > start)
    assert.match(runtime.slice(body, body + 510), /await import\('.*canonical-catalog-admission'\)/)
    assert.ok(runtime.indexOf("await import('../../../apps/union-eyes/lib/operations/canonical-catalog-admission')", body) < runtime.indexOf('const bundle =', body))
  }
  const caller = read('tooling/scripts/lib/union-eyes-managed-forward-caller.ts'), start = caller.indexOf('export async function proveManagedForwardOnRestoredSource')
  assert.doesNotMatch(caller.slice(0, start), /from ['"].*\/catalog-admission['"]/)
  assert.ok(caller.indexOf("await import('../../../apps/union-eyes/lib/operations/catalog-admission')", start) < caller.indexOf('const fixtureAttestation=', start))
  const admission = read('apps/union-eyes/lib/operations/canonical-catalog-admission.ts')
  assert.match(admission, /const physicalContracts = .*currentEnterpriseWorkflowGuards\(currentOverlay\.entries/)
  assert.match(admission, /export const canonicalAdmissionQueries = canonicalAdmissionQueriesForMajor\(\)/)
})

test('managed planner diagnostics expose only fixed stages and actual tracked regular source locations', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'ue-managed-source-diagnostic-')))
  try {
    const tracked = join(root, 'source.ts'); writeFileSync(tracked, 'export const source = true\n')
    const secret = 'PRIVATE_SQL_PURPOSE_CREDENTIAL_VALUE'
    const error = { stack: `${secret}\n    at source (${tracked}:12:4)\n    at duplicate (${tracked}:12:4)\n    at secret (/private/${secret}.ts:2:3)\n    at ignored (${root}/untracked.ts:3:4)` }
    const result = projectManagedSourceFailure('forward-bundle', error, { root, trackedFiles: ['source.ts', '../secret.ts'] })
    assert.deepEqual(result, { code: 'UE_MANAGED_INSTALLED_SOURCE_AUTHORING_REFUSED_OR_FAILED', stage: 'forward-bundle', sourceFrames: [{ file: 'source.ts', line: 12, column: 4 }] })
    assert.equal(JSON.stringify(result).includes(secret), false)
    assert.equal(projectManagedSourceFailure(secret, error, { root, trackedFiles: [] }).stage, 'unknown')
    symlinkSync(tracked, join(root, 'alias.ts'))
    assert.deepEqual(projectManagedSourceFailure('source-recipe', { stack: `Error\n    at alias (${root}/alias.ts:2:3)` }, { root, trackedFiles: ['alias.ts'] }).sourceFrames, [])
    for (const suffix of ['0:1', '-1:1', '10000001:1', '1:0', '1:10000001']) {
      assert.deepEqual(projectManagedSourceFailure('source-recipe', { stack: `Error\n    at malformed (${tracked}:${suffix})` }, { root, trackedFiles: ['source.ts'] }).sourceFrames, [])
    }
    const many = { stack: 'Error\n' + Array.from({ length: 20 }, (_, i) => `    at source (${tracked}:${i + 1}:1)`).join('\n') }
    assert.equal(projectManagedSourceFailure('forward-bundle', many, { root, trackedFiles: ['source.ts'] }).sourceFrames.length, 3)
    const refused = projectManagedSourceFailure('forward-bundle', { message: 'UE_UPGRADE_DDL_KIND_REFUSED:CommentStmt' }, { root, trackedFiles: [] })
    assert.deepEqual(refused.refusal, { code: 'UNSUPPORTED_DDL_KIND', kind: 'CommentStmt' })
    for (const message of [secret, 'UE_UPGRADE_DDL_KIND_REFUSED:' + secret, 'UE_UPGRADE_DDL_KIND_REFUSED:CommentStmt:' + secret]) {
      const invalid = projectManagedSourceFailure('forward-bundle', { message }, { root, trackedFiles: [] })
      assert.equal(invalid.refusal, undefined); assert.equal(JSON.stringify(invalid).includes(secret), false)
    }
    const unsafe = { get stack() { throw Error(secret) } }
    assert.deepEqual(projectManagedSourceFailure('forward-bundle', unsafe, { root, trackedFiles: ['source.ts'] }).sourceFrames, [])
  } finally { rmSync(root, { recursive: true, force: true }) }
})
