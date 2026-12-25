/** Author the managed installed SOURCE recipe from reviewed predecessor bytes
 * and the independently executed fresh source constructor. No target is read. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { constants, copyFileSync, existsSync, lstatSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { requirePrivateQualificationEnvironment } from './lib/ue-private-qualification-environment.cjs'
import { projectManagedSourceFailure } from './lib/ue-managed-source-diagnostics.mjs'
import { VIEW_CATALOG_QUERY } from './lib/union-eyes-view-catalog.mjs'
import { COMPLETE_PREDECESSOR_SOURCE_PATH } from './lib/ue-source-artifact-contract.mjs'
import { assertOriginalPhysicalSourceReceipt } from './lib/union-eyes-original-physical-scope.mjs'
import type { V2Plan } from '../../apps/union-eyes/scripts/bootstrap-v2/source'
const require = createRequire(import.meta.url)
const { assertCurrentSourceCommitments, hash } = require('../../apps/union-eyes/scripts/bootstrap-v2/source') as typeof import('../../apps/union-eyes/scripts/bootstrap-v2/source')
const { catalogDigest } = require('../../apps/union-eyes/scripts/bootstrap-v2/installer') as typeof import('../../apps/union-eyes/scripts/bootstrap-v2/installer')
const { loadObservedForwardBaseline } = require('./lib/ue-observed-forward-baseline') as typeof import('./lib/ue-observed-forward-baseline')
const { MANAGED_INSTALLED_PROFILE_SOURCE_PATH } = require('./lib/union-eyes-table-geometry') as typeof import('./lib/union-eyes-table-geometry')
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const sha = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex')
const privateFile = (file: string) => {
  assert.ok(path.isAbsolute(file) && realpathSync(file) === file, 'UE_MANAGED_SOURCE_CANONICAL_FILE_REQUIRED')
  const stat = lstatSync(file)
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && !(stat.mode & 0o077) && stat.size > 0 && stat.size < 128 * 1024 * 1024, 'UE_MANAGED_SOURCE_PRIVATE_FILE_REQUIRED')
  return readFileSync(file)
}
const write = (file: string, value: unknown) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
let stage: 'input-admission' | 'source-receipt' | 'source-plan' | 'source-assets' | 'reviewed-baseline' | 'forward-bundle' | 'source-recipe' | 'source-publication' | 'complete' = 'input-admission'
async function main() {
  requirePrivateQualificationEnvironment(process.env)
  const args = process.argv.slice(2)
  assert.ok(args.length === 6 && args[0] === '--native-source' && args[2] === '--baseline-binding' && args[4] === '--predecessor-source', 'Use --native-source <private-directory> --baseline-binding <reviewed-binding> --predecessor-source <private-original-source-directory>')
  const source = args[1], bindingFile = args[3], predecessor = args[5]
  assert.ok(path.isAbsolute(source) && realpathSync(source) === source && !source.startsWith(root + path.sep), 'UE_MANAGED_SOURCE_OUTSIDE_CHECKOUT_REQUIRED')
  const directoryStat = lstatSync(source)
  assert.ok(directoryStat.isDirectory() && !directoryStat.isSymbolicLink() && !(directoryStat.mode & 0o077))
  stage = 'source-receipt'
  const receipt = JSON.parse(privateFile(path.join(source, 'source-authoring-receipt.json')).toString())
  assert.equal(receipt.schema, 'UE_ACTUAL_PG16_SOURCE_AUTHORING/1')
  assert.equal(receipt.classification, 'INDEPENDENT_SOURCE_CONSTRUCTOR_ONLY')
  for (const claim of ['nativeQualificationClaimed', 'servedQualificationClaimed', 'providerQualificationClaimed']) assert.equal(receipt[claim], false)
  assert.equal(receipt.acceptance, 'NOT_ASSERTED')
  const candidate = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
  assert.equal(receipt.candidate, candidate)
  const cleanup = JSON.parse(privateFile(path.join(source, 'owned-cleanup.json')).toString())
  assert.equal(cleanup.exactContainerId, receipt.containerId); assert.equal(cleanup.ownedLabelsVerified, true); assert.equal(cleanup.removed, true)
  stage = 'source-plan'
  const planFile = path.join(root, 'docs/union-eyes/bootstrap-v2/UE_CANONICAL_SCHEMA_V2_SOURCE_PLAN.json')
  const planBytes = readFileSync(planFile), plan = JSON.parse(planBytes.toString()) as V2Plan
  assertCurrentSourceCommitments(plan)
  stage = 'source-assets'
  assert.ok(Array.isArray(receipt.assets) && receipt.assets.length === 4)
  for (const asset of receipt.assets) {
    assert.ok(typeof asset.path === 'string' && /^apps\/union-eyes\/db\/auth\/current-(?:policy-source-contract|table-geometry-contract|security-source-context|admission-source-contract)\.json$/.test(asset.path))
    assert.equal(sha(readFileSync(path.join(root, asset.path))), asset.afterSha256)
  }
  assert.equal(new Set(receipt.assets.map((asset: { path: string }) => asset.path)).size, 4)
  const dumpFile = path.join(source, 'schema.sql'), dump = privateFile(dumpFile).toString()
  const catalogue = JSON.parse(privateFile(path.join(source, 'expected-catalog.json')).toString())
  assert.equal(sha(dump), receipt.schemaSqlSha256); assert.equal(catalogDigest(catalogue), receipt.catalogueSha256)
  stage = 'reviewed-baseline'
  const binding = JSON.parse(privateFile(bindingFile).toString())
  assert.equal(binding.classification, 'PREPARED_REVIEWED_SOURCE_INPUT_ONLY_NOT_EXECUTION_WITNESS')
  const baseline = loadObservedForwardBaseline(binding.manifest.path, binding.manifest.sha256, binding.layout)
  assert.ok(path.isAbsolute(predecessor) && realpathSync(predecessor) === predecessor && !predecessor.startsWith(root + path.sep), 'UE_MANAGED_ORIGINAL_SOURCE_OUTSIDE_CHECKOUT_REQUIRED')
  const predecessorStat = lstatSync(predecessor)
  assert.ok(predecessorStat.isDirectory() && !predecessorStat.isSymbolicLink() && !(predecessorStat.mode & 0o077))
  const predecessorReceiptBytes = privateFile(path.join(predecessor, 'complete-predecessor-source-authoring-receipt.json'))
  const predecessorReceipt = JSON.parse(predecessorReceiptBytes.toString())
  assert.equal(predecessorReceipt.schema, 'UE_ACTUAL_ORIGINAL_PREDECESSOR_SOURCE_AUTHORING/2')
  assert.equal(predecessorReceipt.candidate, candidate)
  assert.equal(predecessorReceipt.classification, 'ORIGINAL_SOURCE_CONSTRUCTION_ONLY_NOT_QUALIFICATION')
  assert.equal(predecessorReceipt.sourceBaselineManifestSha256, baseline.manifestSha256)
  assert.deepEqual(predecessorReceipt.originalViewAbsence, { querySha256: sha(VIEW_CATALOG_QUERY), count: 0, rows: [] })
  assert.equal(predecessorReceipt.toolSources['tooling/scripts/lib/union-eyes-view-catalog.mjs'], sha(readFileSync(path.join(root, 'tooling/scripts/lib/union-eyes-view-catalog.mjs'))))
  assert.equal(predecessorReceipt.generatedSourcePath, COMPLETE_PREDECESSOR_SOURCE_PATH)
  assert.equal(predecessorReceipt.generatedSourceSha256, sha(readFileSync(path.join(root, COMPLETE_PREDECESSOR_SOURCE_PATH))))
  assertOriginalPhysicalSourceReceipt(predecessorReceipt, JSON.parse(readFileSync(path.join(root, COMPLETE_PREDECESSOR_SOURCE_PATH), 'utf8')))
  for (const claim of ['nativeQualificationClaimed', 'servedQualificationClaimed', 'providerQualificationClaimed']) assert.equal(predecessorReceipt[claim], false)
  assert.equal(predecessorReceipt.acceptance, 'NOT_ASSERTED')
  const predecessorCleanup = JSON.parse(privateFile(path.join(predecessor, 'complete-predecessor-owned-cleanup.json')).toString())
  assert.equal(predecessorCleanup.exactContainerId, predecessorReceipt.containerId)
  assert.equal(predecessorCleanup.ownedLabelsVerified, true); assert.equal(predecessorCleanup.removed, true)

  // These source planners import the current canonical catalogue scope. Load
  // them only after admission has verified the freshly recollected source plan.
  const { createManagedForwardCallerBundle } = require('./lib/union-eyes-managed-forward-caller') as typeof import('./lib/union-eyes-managed-forward-caller')
  const { createManagedInstalledProfileSourceRecipe } = require('./lib/union-eyes-current-admission-source') as typeof import('./lib/union-eyes-current-admission-source')
  stage = 'forward-bundle'
  const bundle = await createManagedForwardCallerBundle(baseline, { catalogue, dump, applicationSourceSha: candidate, sourcePlanDigest: hash(JSON.stringify(plan)) })
  const bundleFile = path.join(source, 'managed-source-forward-bundle.json')
  write(bundleFile, bundle)
  stage = 'source-recipe'
  const recipe = await createManagedInstalledProfileSourceRecipe(plan, { baselineManifest: binding.manifest, baselineLayout: binding.layout,
    currentDump: { path: dumpFile, sha256: sha(dump) }, forwardBundle: { path: bundleFile, sha256: sha(readFileSync(bundleFile)) } })
  stage = 'source-publication'
  const target = path.join(root, MANAGED_INSTALLED_PROFILE_SOURCE_PATH), before = readFileSync(target)
  assert.ok(lstatSync(target).isFile() && !lstatSync(target).isSymbolicLink() && realpathSync(target) === target)
  assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(), candidate)
  assert.ok(readFileSync(planFile).equals(planBytes)); assertCurrentSourceCommitments(plan)
  assert.ok(readFileSync(target).equals(before))
  copyFileSync(target, path.join(source, 'managed-installed-profile-contract.json.before'), constants.COPYFILE_EXCL)
  const bytes = Buffer.from(JSON.stringify(recipe, null, 2) + '\n'), temporary = target + '.source-authoring'
  assert.ok(!existsSync(temporary)); writeFileSync(temporary, bytes, { flag: 'wx', mode: 0o600 }); renameSync(temporary, target)
  write(path.join(source, 'managed-source-authoring-receipt.json'), { schema: 'UE_MANAGED_INSTALLED_SOURCE_AUTHORING/1', candidate,
    path: MANAGED_INSTALLED_PROFILE_SOURCE_PATH, beforeSha256: sha(before), afterSha256: sha(bytes),
    originalSourceViewAbsenceReceiptSha256: sha(predecessorReceiptBytes),
    reviewedPredecessorManifestSha256: baseline.manifestSha256, independentSourceReceiptSha256: sha(privateFile(path.join(source, 'source-authoring-receipt.json'))),
    nativeQualificationClaimed: false, servedQualificationClaimed: false, providerQualificationClaimed: false, acceptance: 'NOT_ASSERTED' })
  stage = 'complete'
  process.stdout.write('Managed installed source recipe derived from reviewed predecessor and actual fresh native source; no target or qualification evidence claimed.\n')
}
void main().catch(error => {
  let trackedFiles: string[] = []
  try { trackedFiles = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', timeout: 30000, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }).split('\0') } catch { /* Fixed failure remains without locations. */ }
  process.stderr.write(JSON.stringify(projectManagedSourceFailure(stage, error, { root, trackedFiles })) + '\n')
  process.exitCode = 1
})
