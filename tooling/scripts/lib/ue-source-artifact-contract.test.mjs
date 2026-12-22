import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { parse as parseYaml } from 'yaml'
import { SOURCE_ARTIFACT_PATHS, assertSourceArtifactChanges, sourceArtifactReceipt } from './ue-source-artifact-contract.mjs'
const files = SOURCE_ARTIFACT_PATHS.map(path => ({ path, bytes: 1, sha256: 'a'.repeat(64) }))
const receipt = changes => sourceArtifactReceipt({ candidate: 'b'.repeat(40), tree: 'c'.repeat(40), files, changed: [], context: {}, ...changes })
test('limits source generation to the current plan, catalog, six source contracts and32 unregistered SQL artifacts', () => {
  assert.equal(SOURCE_ARTIFACT_PATHS.length, 40)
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
