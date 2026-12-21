/** Read-only measurement of the existing owned current-source native fixture.
 * No installer, target catalogue override, role grant or admission bypass exists
 * here. The existing opaque witness issuer performs the canonical checks.
 */
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { createRequire } from 'node:module'
import pg from 'pg'
import type { V2Plan } from '../../apps/union-eyes/scripts/bootstrap-v2/source'
import { CANONICAL_RUNTIME_DATABASE, RUNTIME_OPERATOR } from './lib/ue-runtime-canonical-auth.mjs'
import { UE_DISPOSABLE_MISSION } from './lib/ue-disposable-container-ownership.mjs'
import { NATIVE_ADMISSION_SCHEMA } from './lib/ue-native-results-contract.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const script = fileURLToPath(import.meta.url)
// The candidate-owned TypeScript producers are CommonJS under this workspace.
// Match the canonical runtime loader instead of assuming ESM named exports.
const require = createRequire(import.meta.url)
const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
function requireNative(condition: unknown, marker: string): asserts condition {
  if (!condition) throw Error('UE_NATIVE_ADMISSION_' + marker)
}
const git = (...args: string[]) => execFileSync('git', ['--no-optional-locks', ...args], { cwd: root, encoding: 'utf8', timeout: 30_000 }).trim()
const args = process.argv.slice(2)
const option = (name: string) => {
  const indices = args.flatMap((arg, index) => arg === name ? [index] : [])
  requireNative(indices.length <= 1, 'DUPLICATE_OPTION')
  return indices.length ? args[indices[0] + 1] : undefined
}
const output = option('--out')
const runtimeId = option('--runtime-id') ?? ''
requireNative(output && path.isAbsolute(output), 'EXPLICIT_OUTPUT_REQUIRED')
const outputFile: string = output
requireNative(args.every((arg, index) => ['--out', '--runtime-id'].includes(arg) || ['--out', '--runtime-id'].includes(args[index - 1])), 'UNKNOWN_OPTION')
requireNative(!runtimeId || /^[a-z0-9][a-z0-9-]{0,31}$/.test(runtimeId), 'RUNTIME_ID_INVALID')
const containerName = 'ue-runtime-pg' + (runtimeId ? '-' + runtimeId : '')
const ownerFile = path.join(root, '.ue-runtime/runtime-owner.txt')
const inspectFormat = '{"id":{{json .Id}},"name":{{json .Name}},"configImage":{{json .Config.Image}},"imageId":{{json .Image}},"running":{{json .State.Running}},"oomKilled":{{json .State.OOMKilled}},"startedAt":{{json .State.StartedAt}},"mission":{{json (index .Config.Labels "nzila.mission")}},"owner":{{json (index .Config.Labels "nzila.qualification-owner")}},"ports":{{json .NetworkSettings.Ports}}}'
const observeContainer = () => JSON.parse(execFileSync('docker', ['inspect', '--format', inspectFormat, containerName], { encoding: 'utf8', timeout: 15_000, stdio: ['ignore', 'pipe', 'pipe'] })) as {
  id: string; name: string; configImage: string; imageId: string; running: boolean; oomKilled: boolean; startedAt: string
  mission: string; owner: string; ports: Record<string, Array<{ HostIp: string; HostPort: string }>>
}

async function main() {
  const ownerStat = lstatSync(ownerFile)
  requireNative(ownerStat.isFile() && !ownerStat.isSymbolicLink() && ownerStat.size <= 128 && (ownerStat.mode & 0o077) === 0, 'PRIVATE_OWNERSHIP_FILE_REQUIRED')
  const ownerBytes = readFileSync(ownerFile), owner = ownerBytes.toString().trim()
  requireNative(/^[a-f0-9]{32}$/.test(owner), 'OWNERSHIP_TOKEN_INVALID')
  const templateUrl = process.env.UE_NATIVE_TEMPLATE_URL
  requireNative(templateUrl, 'OWNED_TEMPLATE_URL_REQUIRED')
  const targetUrl = new URL(templateUrl)
  requireNative(['postgres:', 'postgresql:'].includes(targetUrl.protocol) && targetUrl.hostname === '127.0.0.1'
    && targetUrl.pathname === '/' + CANONICAL_RUNTIME_DATABASE && targetUrl.username === RUNTIME_OPERATOR
    && targetUrl.password && !targetUrl.search && !targetUrl.hash, 'EXACT_OWNED_TEMPLATE_REQUIRED')
  const port = Number(targetUrl.port)
  requireNative(Number.isInteger(port) && port >= 1024 && port <= 65535, 'LOOPBACK_PORT_REQUIRED')
  const candidate = git('rev-parse', 'HEAD')
  requireNative(/^[a-f0-9]{40,64}$/.test(candidate) && !git('status', '--porcelain'), 'CLEAN_CANDIDATE_REQUIRED')
  const source: typeof import('../../apps/union-eyes/scripts/bootstrap-v2/source') = require(path.join(root, 'apps/union-eyes/scripts/bootstrap-v2/source.ts'))
  const installer: typeof import('../../apps/union-eyes/scripts/bootstrap-v2/installer') = require(path.join(root, 'apps/union-eyes/scripts/bootstrap-v2/installer.ts'))
  const nativeImage: typeof import('../../apps/union-eyes/scripts/bootstrap-v2/native-postgres-image') = require(path.join(root, 'apps/union-eyes/scripts/bootstrap-v2/native-postgres-image.ts'))
  const admission: typeof import('./lib/union-eyes-current-admission-source') = require(path.join(root, 'tooling/scripts/lib/union-eyes-current-admission-source.ts'))
  const { CURRENT_ADMISSION_SOURCE_PATH } = admission
  const planFile = path.join(root, 'docs/union-eyes/bootstrap-v2/UE_CANONICAL_SCHEMA_V2_SOURCE_PLAN.json')
  const planBytes = readFileSync(planFile), plan = JSON.parse(planBytes.toString()) as V2Plan
  source.assertCurrentSourceCommitments(plan)
  const assetBytes = readFileSync(path.join(root, CURRENT_ADMISSION_SOURCE_PATH))
  requireNative(sha(assetBytes) === plan.sourceCommitments[CURRENT_ADMISSION_SOURCE_PATH], 'SOURCE_ASSET_BINDING_REQUIRED')
  const container = observeContainer(), binding = container.ports?.['5432/tcp']
  requireNative(container.name === '/' + containerName && container.mission === UE_DISPOSABLE_MISSION && container.owner === owner,
    'DOCKER_OWNERSHIP_REQUIRED')
  requireNative(container.configImage === nativeImage.nativePostgres16Image() && container.running === true && container.oomKilled === false,
    'PINNED_RUNNING_CONTAINER_REQUIRED')
  requireNative(binding?.length === 1 && binding[0].HostIp === '127.0.0.1' && Number(binding[0].HostPort) === port, 'EXACT_LOOPBACK_BINDING_REQUIRED')
  const client = new pg.Client({ connectionString: templateUrl, connectionTimeoutMillis: 10_000, query_timeout: 60_000 })
  let observation: Record<string, unknown>
  let measuredPostgresVersion: number | undefined
  await client.connect()
  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED READ ONLY')
    try {
      const witness = await admission.issueCanonicalFreshCurrentWitness(plan, client, 'OWNED_NATIVE_QA')
      admission.assertCanonicalCurrentWitness(witness, plan)
      requireNative(witness.target.database === CANONICAL_RUNTIME_DATABASE && Number.isInteger(witness.target.serverVersion)
        && Math.floor(witness.target.serverVersion / 10000) === 16, 'ACTUAL_POSTGRES_16_REQUIRED')
      measuredPostgresVersion = witness.target.serverVersion
      const vector = (await client.query<{ default_version: string }>("SELECT default_version FROM pg_catalog.pg_available_extensions WHERE name='vector'")).rows
      requireNative(vector.length === 1 && vector[0].default_version === '0.8.1', 'PINNED_VECTOR_REQUIRED')
      const receipt = (await client.query<{ contract_version: string; source_digest: string; catalog_digest: string }>('SELECT contract_version,source_digest,catalog_digest FROM public.ue_v2_bootstrap_receipt WHERE singleton=true')).rows
      requireNative(receipt.length === 1, 'ONE_REAL_BOOTSTRAP_RECEIPT_REQUIRED')
      observation = {
        schema: NATIVE_ADMISSION_SCHEMA, observedAt: new Date().toISOString(),
        source: { sha: candidate, sourcePlanFileSha256: sha(planBytes), sourcePlanDigest: source.hash(JSON.stringify(plan)),
          sourceAssetFileSha256: sha(assetBytes), emitterFileSha256: sha(readFileSync(script)) },
        target: { database: witness.target.database, databaseOid: witness.target.databaseOid,
          serverStarted: witness.target.serverStarted, serverVersion: witness.target.serverVersion, port },
        docker: { id: container.id, name: container.name, configImage: container.configImage, imageId: container.imageId,
          running: container.running, oomKilled: container.oomKilled, startedAt: container.startedAt, mission: container.mission,
          ownerSha256: sha(owner), hostIp: binding[0].HostIp, hostPort: port },
        postgres: { version: witness.target.serverVersion, vectorAvailableVersion: vector[0].default_version,
          bootstrapReceipt: receipt[0], observedCatalogueSha256: installer.catalogDigest(await installer.inspectCatalog(client)) },
        witness: { version: witness.version, mode: witness.mode, geometryProfile: witness.geometryProfile,
          sourcePlanDigest: witness.sourcePlanDigest, sourceInputsDigest: witness.sourceInputsDigest,
          geometryProfileDigest: witness.geometryProfileDigest, phaseDigest: witness.phaseDigest },
        ci: process.env.GITHUB_ACTIONS === 'true' ? {
          kind: 'github-actions', repository: process.env.GITHUB_REPOSITORY, runId: process.env.GITHUB_RUN_ID,
          runAttempt: process.env.GITHUB_RUN_ATTEMPT, workflowRef: process.env.GITHUB_WORKFLOW_REF,
          workflowSha: process.env.GITHUB_WORKFLOW_SHA, job: process.env.GITHUB_JOB,
          runnerEnvironment: process.env.RUNNER_ENVIRONMENT, runnerOs: process.env.RUNNER_OS,
          runnerArch: process.env.RUNNER_ARCH, architecture: process.arch,
        } : { kind: 'owned-local', architecture: process.arch, platform: process.platform },
      }
      await client.query('COMMIT')
    } catch (error) { await client.query('ROLLBACK'); throw error }
  } finally { await client.end() }
  requireNative(isDeepStrictEqual(observeContainer(), container), 'CONTAINER_CHANGED_DURING_OBSERVATION')
  requireNative(readFileSync(ownerFile).equals(ownerBytes) && readFileSync(planFile).equals(planBytes)
    && readFileSync(path.join(root, CURRENT_ADMISSION_SOURCE_PATH)).equals(assetBytes), 'SOURCE_OR_OWNERSHIP_CHANGED')
  requireNative(git('rev-parse', 'HEAD') === candidate && !git('status', '--porcelain'), 'CANDIDATE_CHANGED')
  mkdirSync(path.dirname(outputFile), { recursive: true })
  writeFileSync(outputFile, JSON.stringify(observation, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
  process.stdout.write(JSON.stringify({ schema: NATIVE_ADMISSION_SCHEMA, sourceSha: candidate, measuredPostgresVersion,
    limitation: 'Actual owned current-source observation; independent hosted run/artifact verification remains mandatory for hosted acceptance.' }) + '\n')
}

main().catch((error: unknown) => {
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'ADMISSION_REFUSED'
  const marker = error instanceof Error && /^UE_[A-Z0-9_]+$/.test(error.message) ? error.message : code
  console.error('UE_NATIVE_ADMISSION_FAILED:' + marker)
  process.exitCode = 1
})
