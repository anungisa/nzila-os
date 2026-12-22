/** Generate reviewable source artifacts in an owned isolated runner. This is
 * admission preparation, never native, served, provider or acceptance proof. */
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { COMPLETE_PREDECESSOR_SOURCE_PATH, CURRENT_SOURCE_ASSET_PATHS, SOURCE_ARTIFACT_PATHS, SOURCE_PLAN_PATH, assertSourceArtifactChanges, sourceArtifactReceipt } from './lib/ue-source-artifact-contract.mjs'
import { requirePrivateQualificationEnvironment } from './lib/ue-private-qualification-environment.cjs'
import { VIEW_CATALOG_QUERY } from './lib/union-eyes-view-catalog.mjs'
import { assertOriginalPhysicalSourceReceipt } from './lib/union-eyes-original-physical-scope.mjs'

requirePrivateQualificationEnvironment(process.env)
const args = process.argv.slice(2)
if (args.length !== 2 || args[0] !== '--out' || !args[1]) throw Error('Use --out <private artifact directory outside the source checkout>')
const root = realpathSync(process.cwd()), requestedOut = path.resolve(args[1]), app = path.join(root, 'apps/union-eyes')
if (existsSync(requestedOut)) throw Error('A fresh source artifact output directory is required')
const out = path.join(realpathSync(path.dirname(requestedOut)), path.basename(requestedOut))
if (out === root || out.startsWith(root + path.sep)) throw Error('Source artifact output must be outside the source checkout')
if (!process.env.UE_V2_WHEELHOUSE) throw Error('UE_V2_WHEELHOUSE_REQUIRED; use the existing hash-locked pinned collector')
if (!process.env.UE_V2_SOURCE_BASELINE_BINDING) throw Error('UE_V2_SOURCE_BASELINE_BINDING_REQUIRED; use the existing reviewed predecessor materializer')
const git = (...values) => execFileSync('git', ['--no-optional-locks', '-c', 'core.checkStat=minimal', '-c', 'core.trustctime=false', '-c', 'core.fsmonitor=false', ...values], { cwd: root, encoding: 'utf8', timeout: 30_000 })
const candidate = git('rev-parse', 'HEAD').trim(), tree = git('rev-parse', 'HEAD^{tree}').trim()
if (git('status', '--porcelain', '--untracked-files=all').trim()) throw Error('Clean committed source required before artifact generation')
if (process.env.GITHUB_ACTIONS === 'true' && (process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || process.env.GITHUB_SHA !== candidate))
  throw Error('Source preparation requires an exact manual-dispatch checkout')
mkdirSync(out)
const steps = []
const run = (id, cwd, values) => {
  const record = { id, argv: [process.execPath, '--import', 'tsx', ...values], cwd: path.relative(root, cwd), status: 'RUNNING' }
  steps.push(record)
  try {
    record.stdout = execFileSync(process.execPath, ['--import', 'tsx', ...values], { cwd,
      env: { ...process.env, TSX_TSCONFIG_PATH: path.join(app, 'tsconfig.json'), DOCKER_DEFAULT_PLATFORM: 'linux/amd64' },
      encoding: 'utf8', timeout: 20 * 60_000, maxBuffer: 32 * 1024 * 1024 })
    record.status = 'PASSED'
  } catch (error) {
    record.status = 'FAILED'; record.stdout = String(error.stdout ?? ''); record.stderr = String(error.stderr ?? error.message)
    throw error
  } finally { writeFileSync(path.join(out, 'source-generation-steps.json'), JSON.stringify({ candidate, authority: 'SOURCE_PREPARATION_ONLY', steps }, null, 2) + '\n') }
}
const authorOriginalPredecessor = (id, directory) => {
  run(id, root, ['tooling/scripts/derive-ue-complete-predecessor-source.mts', '--baseline-binding', process.env.UE_V2_SOURCE_BASELINE_BINDING, '--out', directory])
  assert.equal(realpathSync(directory), directory)
  const readPrivate = name => {
    const file = path.join(directory, name), stat = lstatSync(file)
    assert.ok(stat.isFile() && !stat.isSymbolicLink() && !(stat.mode & 0o077) && stat.size > 0 && stat.size < 128 * 1024 * 1024)
    assert.equal(realpathSync(file), file)
    return readFileSync(file)
  }
  const receipt = JSON.parse(readPrivate('complete-predecessor-source-authoring-receipt.json'))
  assert.equal(receipt.schema, 'UE_ACTUAL_ORIGINAL_PREDECESSOR_SOURCE_AUTHORING/2')
  assert.equal(receipt.candidate, candidate); assert.equal(receipt.classification, 'ORIGINAL_SOURCE_CONSTRUCTION_ONLY_NOT_QUALIFICATION')
  for (const key of ['nativeQualificationClaimed', 'servedQualificationClaimed', 'providerQualificationClaimed']) assert.equal(receipt[key], false)
  assert.equal(receipt.acceptance, 'NOT_ASSERTED'); assert.equal(receipt.generatedSourcePath, COMPLETE_PREDECESSOR_SOURCE_PATH)
  assert.deepEqual(receipt.originalViewAbsence, { querySha256: createHash('sha256').update(VIEW_CATALOG_QUERY).digest('hex'), count: 0, rows: [] })
  const cleanup = JSON.parse(readPrivate('complete-predecessor-owned-cleanup.json'))
  assert.equal(cleanup.exactContainerId, receipt.containerId); assert.equal(cleanup.ownedLabelsVerified, true); assert.equal(cleanup.removed, true)
  const bytes = readPrivate(path.basename(COMPLETE_PREDECESSOR_SOURCE_PATH))
  assert.equal(createHash('sha256').update(bytes).digest('hex'), receipt.generatedSourceSha256)
  assertOriginalPhysicalSourceReceipt(receipt, JSON.parse(bytes.toString('utf8')))
  const target = path.join(root, COMPLETE_PREDECESSOR_SOURCE_PATH), temporary = target + '.source-authoring'
  assert.equal(realpathSync(path.dirname(target)), path.dirname(target))
  if (existsSync(target)) { assert.ok(lstatSync(target).isFile() && !lstatSync(target).isSymbolicLink()); assert.equal(realpathSync(target), target) }
  assert.equal(git('rev-parse', 'HEAD').trim(), candidate)
  writeFileSync(temporary, bytes, { flag: 'wx', mode: 0o600 }); renameSync(temporary, target)
}
// These30 outputs are source-plan inputs. Derive them first;0142 alone needs
// the fresh source table geometry and is generated after source collection.
run('derive-current-independent-prospective-sql', app, ['scripts/generate-followon-authority-source.ts'])
authorOriginalPredecessor('author-complete-original-predecessor-source', path.join(out, 'predecessor-source-first'))
run('collect-current-source-twice', app, ['scripts/bootstrap-v2/plan.ts', '--self-test'])
run('derive-current-prospective-sql', app, ['scripts/generate-followon-authority-source.ts', `--source-plan=${path.join(root, SOURCE_PLAN_PATH)}`])
run('author-current-native-source-assets', root, ['tooling/scripts/derive-ue-current-native-source-assets.mts', '--out', path.join(out, 'native-source-first')])
run('collect-current-native-source-commitments', app, ['scripts/bootstrap-v2/plan.ts', '--self-test'])
run('author-current-managed-source-profile', root, ['tooling/scripts/derive-ue-managed-source-profile.mts', '--native-source', path.join(out, 'native-source-first'), '--baseline-binding', process.env.UE_V2_SOURCE_BASELINE_BINDING, '--predecessor-source', path.join(out, 'predecessor-source-first')])
run('collect-all-current-source-commitments', app, ['scripts/bootstrap-v2/plan.ts', '--self-test'])
const firstSourceAssets = CURRENT_SOURCE_ASSET_PATHS.map(relative => ({ path: relative, sha256: createHash('sha256').update(readFileSync(path.join(root, relative))).digest('hex') }))
authorOriginalPredecessor('independently-reauthor-complete-original-predecessor-source', path.join(out, 'predecessor-source-second'))
run('independently-reauthor-current-native-source-assets', root, ['tooling/scripts/derive-ue-current-native-source-assets.mts', '--out', path.join(out, 'native-source-second')])
run('independently-reauthor-current-managed-source-profile', root, ['tooling/scripts/derive-ue-managed-source-profile.mts', '--native-source', path.join(out, 'native-source-second'), '--baseline-binding', process.env.UE_V2_SOURCE_BASELINE_BINDING, '--predecessor-source', path.join(out, 'predecessor-source-second')])
for (const file of firstSourceAssets) if (createHash('sha256').update(readFileSync(path.join(root, file.path))).digest('hex') !== file.sha256)
  throw Error('Independent current native/managed source authoring is not deterministic: ' + file.path)
run('verify-current-source-determinism-and-commitments', app, ['scripts/bootstrap-v2/plan.ts', '--self-test', '--check'])
run('verify-current-prospective-sql', app, ['scripts/generate-followon-authority-source.ts', '--check', `--source-plan=${path.join(root, SOURCE_PLAN_PATH)}`])
run('derive-current-catalog-overlay', root, ['tooling/scripts/write-union-eyes-current-catalog.ts', '--write'])
run('verify-current-catalog-overlay', root, ['tooling/scripts/write-union-eyes-current-catalog.ts'])
if (git('rev-parse', 'HEAD').trim() !== candidate) throw Error('Source commit changed during preparation')
const changed = [...new Set([...git('diff', '--name-only', '-z', 'HEAD').split('\0'), ...git('ls-files', '--others', '--exclude-standard', '-z').split('\0')].filter(Boolean))].sort()
assertSourceArtifactChanges(changed)
const files = SOURCE_ARTIFACT_PATHS.map(relative => {
  const source = path.join(root, relative)
  if (!lstatSync(source).isFile() || lstatSync(source).isSymbolicLink()) throw Error('Regular generated source artifact required: ' + relative)
  const bytes = readFileSync(source), target = path.join(out, 'files', relative)
  mkdirSync(path.dirname(target), { recursive: true }); copyFileSync(source, target, constants.COPYFILE_EXCL)
  const sha256 = createHash('sha256').update(bytes).digest('hex'), copied = readFileSync(target)
  if (copied.length !== bytes.length || createHash('sha256').update(copied).digest('hex') !== sha256)
    throw Error('Generated artifact changed during preservation: ' + relative)
  return { path: relative, bytes: bytes.length, sha256 }
})
const receipt = sourceArtifactReceipt({ candidate, tree, files, changed, context: { repository: process.env.GITHUB_REPOSITORY ?? null,
  runId: process.env.GITHUB_RUN_ID ?? null, attempt: process.env.GITHUB_RUN_ATTEMPT ?? null, event: process.env.GITHUB_EVENT_NAME ?? 'local' } })
writeFileSync(path.join(out, 'source-artifact-receipt.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' })
console.log(JSON.stringify({ candidate, artifacts: files.length, authority: receipt.authority, step2Accepted: false }))
