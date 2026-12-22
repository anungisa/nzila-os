/** Independently author current SOURCE assets on a fresh exact-image PG16.
 * This never issues installed witnesses or treats construction as qualification.
 */
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import type { V2Plan } from '../../apps/union-eyes/scripts/bootstrap-v2/source'
import type { TableGeometry } from './lib/union-eyes-table-geometry'
const require = createRequire(import.meta.url)
const { assertCurrentSourceCommitments } = require('../../apps/union-eyes/scripts/bootstrap-v2/source') as typeof import('../../apps/union-eyes/scripts/bootstrap-v2/source')
const { assertLocalTarget, catalogDigest, connectLocalV2, createCurrentState, inspectCatalog } = require('../../apps/union-eyes/scripts/bootstrap-v2/installer') as typeof import('../../apps/union-eyes/scripts/bootstrap-v2/installer')
const { compileMinimumRoleProvisioningSql } = require('../../apps/union-eyes/scripts/bootstrap-v2/minimum-installer') as typeof import('../../apps/union-eyes/scripts/bootstrap-v2/minimum-installer')
const { nativePostgres16Image } = require('../../apps/union-eyes/scripts/bootstrap-v2/native-postgres-image') as typeof import('../../apps/union-eyes/scripts/bootstrap-v2/native-postgres-image')
const { INSTALLER_OWNER_CONTEXT_QUERY } = require('../../apps/union-eyes/db/auth/installer-owner-context') as typeof import('../../apps/union-eyes/db/auth/installer-owner-context')
const { currentSecuritySourceInputs } = require('./lib/union-eyes-current-security-programs') as typeof import('./lib/union-eyes-current-security-programs')
const { assertPolicySourceBinding, policySourceInputs, CURRENT_POLICY_SOURCE_PATH, CURRENT_POLICY_SOURCE_VERSION } = require('./lib/union-eyes-policy-source-contract') as typeof import('./lib/union-eyes-policy-source-contract')
const { assertTableGeometrySourceBinding, tableGeometryCatalogQuery, tableGeometrySourceIdentity, TABLE_GEOMETRY_VERSION } = require('./lib/union-eyes-table-geometry') as typeof import('./lib/union-eyes-table-geometry')
const { completeCompanionContextInputs, CURRENT_GEOMETRY_SOURCE_PATH, CURRENT_SOURCE_CONTEXT_PATH } = require('./lib/union-eyes-companion-source-context') as typeof import('./lib/union-eyes-companion-source-context')
const { createCurrentAdmissionSourceAsset, currentAdmissionObservationQueries, CURRENT_ADMISSION_SOURCE_PATH } = require('./lib/union-eyes-current-admission-source') as typeof import('./lib/union-eyes-current-admission-source')
const { SECURITY_COMPANION_POLICY_CATALOG_QUERY } = require('./lib/union-eyes-security-companion-contract') as typeof import('./lib/union-eyes-security-companion-contract')
import { assertPrivateRestoreParent } from './lib/ue-private-restore-paths.mjs'
import { storageHealth } from './development-storage-health.mjs'
import { requirePrivateQualificationEnvironment } from './lib/ue-private-qualification-environment.cjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex')
const four = [CURRENT_POLICY_SOURCE_PATH, CURRENT_GEOMETRY_SOURCE_PATH, CURRENT_SOURCE_CONTEXT_PATH, CURRENT_ADMISSION_SOURCE_PATH]
const git = (...args: string[]) => execFileSync('git', ['--no-optional-locks', '-c', 'core.checkStat=minimal', '-c', 'core.trustctime=false', '-c', 'core.fsmonitor=false', ...args], { cwd: root, encoding: 'utf8', timeout: 30000 }).trim()
const run = (args: string[], options: { timeout?: number; maxBuffer?: number } = {}) => execFileSync('docker', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: options.timeout ?? 120000, maxBuffer: options.maxBuffer ?? 16 * 1024 * 1024 }).trim()
const json = (file: string, value: unknown) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
interface Inspection { Id: string; Name: string; Created: string; Config: { Image: string; Labels: Record<string, string> }; State: { Running: boolean; OOMKilled: boolean }; NetworkSettings: { Ports: Record<string, Array<{ HostIp: string; HostPort: string }>> } }
async function main() {
  requirePrivateQualificationEnvironment(process.env)
  const args = process.argv.slice(2)
  assert.ok(args.length === 2 && args[0] === '--out', 'UE_SOURCE_AUTHORING_EXPLICIT_OUTPUT_REQUIRED')
  const output = args[1]
  assert.ok(path.isAbsolute(output) && path.resolve(output) === output && !existsSync(output), 'UE_SOURCE_AUTHORING_FRESH_OUTPUT_REQUIRED')
  assertPrivateRestoreParent(path.dirname(output), root)
  assert.equal(realpathSync(root), root)
  assert.ok(process.platform === 'linux' && process.arch === 'x64' && process.env.GITHUB_ACTIONS === 'true'
    && process.env.GITHUB_REPOSITORY === 'anungisa/nzila-os' && process.env.RUNNER_ENVIRONMENT === 'github-hosted'
    && process.env.RUNNER_OS === 'Linux', 'UE_SOURCE_AUTHORING_ACTUAL_OWNED_HOST_REQUIRED')
  const capacity = storageHealth([root, path.dirname(output)], 'full-qualification')
  assert.ok(capacity.admitsWorkload, 'UE_SOURCE_AUTHORING_CAPACITY_REQUIRED')
  const candidate = git('rev-parse', 'HEAD'), planPath = path.join(root, 'docs/union-eyes/bootstrap-v2/UE_CANONICAL_SCHEMA_V2_SOURCE_PLAN.json')
  const inputGitStatusSha256 = hash(git('status', '--porcelain', '--untracked-files=all'))
  const planBytes = readFileSync(planPath), plan = JSON.parse(planBytes.toString()) as V2Plan
  assertCurrentSourceCommitments(plan)
  const prior = new Map(four.map(relative => [relative, readFileSync(path.join(root, relative))]))
  mkdirSync(output, { mode: 0o700 }); json(path.join(output, 'capacity-before.json'), capacity)
  const token = randomBytes(24).toString('hex'), owner = randomUUID(), name = 'ue-source-authoring-' + randomUUID()
  const image = nativePostgres16Image(), mission = 'UE_STEP2_SOURCE_AUTHORING', database = 'ue_v2_clean_source_authoring'
  let containerId: string | undefined, client: pg.Client | undefined, admin: pg.Client | undefined
  const started = Date.now()
  let sourceProducerId: string | undefined, stage = 'fresh-container'
  const safeDiagnostic = (value: unknown) => typeof value === 'string' ? value.replaceAll(token, '[REDACTED_SOURCE_CREDENTIAL]').slice(0, 8192) : undefined
  const observe = (): Inspection => JSON.parse(run(['inspect', containerId!]))[0] as Inspection
  const own = () => { const actual = observe(); assert.equal(actual.Id, containerId); assert.equal(actual.Name, '/' + name)
    assert.equal(actual.Config.Image, image); assert.equal(actual.Config.Labels['nzila.mission'], mission)
    assert.equal(actual.Config.Labels['nzila.qualification-owner'], owner); return actual }
  try {
    containerId = run(['run', '-d', '--pull', 'never', '--name', name, '--label', 'nzila.mission=' + mission,
      '--label', 'nzila.qualification-owner=' + owner, '--memory', '2g', '--cpus', '2', '--tmpfs', '/var/lib/postgresql/data:rw,size=768m',
      '-e', 'POSTGRES_PASSWORD=' + token, '-p', '127.0.0.1::5432', image])
    assert.match(containerId, /^[0-9a-f]{64}$/)
    const created = own(), ports = created.NetworkSettings.Ports['5432/tcp']
    assert.ok(ports?.length === 1 && ports[0].HostIp === '127.0.0.1')
    const port = Number(ports[0].HostPort); assert.ok(Number.isSafeInteger(port) && port > 1024)
    const connection = { host: '127.0.0.1', port, user: 'postgres', password: token, connectionTimeoutMillis: 10000, query_timeout: 180000 }
    assertLocalTarget({ ...connection, database })
    const deadline = Date.now() + 120000
    for (;;) {
      const attempt = new pg.Client({ ...connection, database: 'postgres' })
      try { await attempt.connect(); admin = attempt; break }
      catch { await attempt.end().catch(() => {}); assert.ok(Date.now() < deadline, 'UE_SOURCE_AUTHORING_POSTGRES_START_REQUIRED'); await new Promise(resolve => setTimeout(resolve, 250)) }
    }
    assert.equal((await admin.query('SHOW server_version_num')).rows[0].server_version_num, '160012')
    assert.equal((await admin.query("SELECT default_version FROM pg_available_extensions WHERE name='vector'")).rows[0]?.default_version, '0.8.1')
    stage = 'minimum-source-roles'
    await admin.query(compileMinimumRoleProvisioningSql({ postgresMajor: 16 }))
    await admin.query('CREATE DATABASE ue_v2_clean_source_authoring OWNER ue_v2_owner TEMPLATE template0')
    client = await connectLocalV2({ ...connection, database })
    await client.query('BEGIN')
    stage = 'actual-source-constructor'
    try { await createCurrentState(client, plan, async (producer, execute) => { sourceProducerId = producer.canonicalId; await execute() }); await client.query('COMMIT') }
    catch (error) { await client.query('ROLLBACK'); throw error }
    // Read only the independently constructed source. No expected-asset loader,
    // arbitrary target or installed-witness API participates in authoring.
    stage = 'independent-source-observations'; sourceProducerId = undefined
    await client.query('BEGIN READ ONLY')
    const source = await currentSecuritySourceInputs(plan, { postgresMajor: 16 })
    const scope = source.policyTables
    const policyInput = await policySourceInputs(source.sourcePrograms, scope, plan.tables)
    const selected = new Set(scope)
    const policyRows = (await client.query(SECURITY_COMPANION_POLICY_CATALOG_QUERY)).rows
    const policies = policyRows.filter(row => selected.has(row.schema_name + '.' + row.table_name)).map(row => ({ schema: row.schema_name as string,
      table: row.table_name as string, name: row.polname as string, command: row.polcmd as string, permissive: row.polpermissive as boolean,
      roles: row.roles as string[], using: row.qual as string | null, check: row.with_check as string | null }))
      .sort((a, b) => (a.schema + '.' + a.table + ':' + a.name).localeCompare(b.schema + '.' + b.table + ':' + b.name))
    const policyAsset: import('./lib/union-eyes-policy-source-contract').PolicySourceBinding = { version: CURRENT_POLICY_SOURCE_VERSION, postgresMajor: 16 as const,
      sourceSha256: policyInput.sourceSha256, schemaTypesSha256: policyInput.schemaTypesSha256, policies }
    await assertPolicySourceBinding(source.sourcePrograms, scope, plan.tables, policyAsset)
    const geometryInput = await tableGeometrySourceIdentity(source.physicalProgrammes, scope)
    const geometry = (await client.query(tableGeometryCatalogQuery(scope))).rows as TableGeometry[]
    const geometryAsset: import('./lib/union-eyes-table-geometry').TableGeometrySourceArtifact = { version: TABLE_GEOMETRY_VERSION, postgresMajor: 16 as const, ...geometryInput, tables: geometry }
    await assertTableGeometrySourceBinding(source.physicalProgrammes, scope, geometryAsset)
    const inputs = await completeCompanionContextInputs(plan, source.sourcePrograms, source.physicalProgrammes, scope)
    const topologies = (await client.query(INSTALLER_OWNER_CONTEXT_QUERY)).rows
    assert.equal(topologies.length, 1)
    const ownerTopology = topologies[0].topology
    assert.ok(ownerTopology.databaseOwner === 'ue_v2_owner' && ownerTopology.schemaOwner === 'pg_database_owner' && ownerTopology.ownerPublicCreate === true)
    const catalogue = await inspectCatalog(client)
    const observations: Record<string, Record<string, unknown>[]> = {}
    for (const query of currentAdmissionObservationQueries(scope)) observations[query.sql] = (await client.query(query.sql)).rows
    const admissionAsset = await createCurrentAdmissionSourceAsset(plan, observations, catalogue)
    await client.query('COMMIT')
    const assets = new Map<string, unknown>([[CURRENT_POLICY_SOURCE_PATH, policyAsset], [CURRENT_GEOMETRY_SOURCE_PATH, geometryAsset],
      [CURRENT_SOURCE_CONTEXT_PATH, { inputs, ownerTopology }], [CURRENT_ADMISSION_SOURCE_PATH, admissionAsset]])
    json(path.join(output, 'expected-catalog.json'), catalogue)
    const dumpHelp = run(['exec', containerId, 'pg_dump', '--help'])
    // pg_dump's optional psql restriction marker is source-bound for repeatable
    // schema authoring. This fresh database contains reviewed source DDL only.
    const restrictKey = hash(JSON.stringify([source.sourcePrograms, source.physicalProgrammes]))
    const dumpArgs = ['exec', containerId, 'pg_dump', '-U', 'postgres', '-d', database, '--schema-only',
      ...(dumpHelp.includes('--restrict-key') ? ['--restrict-key=' + restrictKey] : [])]
    const schema = run(dumpArgs, { timeout: 120000, maxBuffer: 64 * 1024 * 1024 }) + '\n'
    writeFileSync(path.join(output, 'schema.sql'), schema, { flag: 'wx', mode: 0o600 })
    // Refuse any unrelated concurrent source change before applying the four
    // explicit generated source files. The parent then recollects the source plan.
    assert.equal(git('rev-parse', 'HEAD'), candidate); assert.ok(readFileSync(planPath).equals(planBytes)); assertCurrentSourceCommitments(plan)
    for (const [relative, bytes] of prior) assert.ok(readFileSync(path.join(root, relative)).equals(bytes))
    const rows = []
    stage = 'four-explicit-generated-source-writes'
    for (const [relative, asset] of assets) {
      const destination = path.join(root, relative), original = prior.get(relative)!, bytes = Buffer.from(JSON.stringify(asset, null, 2) + '\n')
      assert.ok(lstatSync(destination).isFile() && !lstatSync(destination).isSymbolicLink() && realpathSync(destination) === destination)
      const originalPath = path.join(output, path.basename(relative) + '.before'); copyFileSync(destination, originalPath)
      const temporary = destination + '.source-authoring-' + owner
      writeFileSync(temporary, bytes, { flag: 'wx', mode: 0o600 }); renameSync(temporary, destination)
      json(path.join(output, path.basename(relative)), asset)
      rows.push({ path: relative, beforeSha256: hash(original), afterSha256: hash(bytes) })
    }
    const final = own(); assert.ok(final.State.Running && !final.State.OOMKilled)
    json(path.join(output, 'source-authoring-receipt.json'), { schema: 'UE_ACTUAL_PG16_SOURCE_AUTHORING/1', candidate,
      candidateBasis: 'BASE_GIT_HEAD_ONLY', sourceState: 'DERIVED_WORKTREE_INPUTS_BOUND_TO_EXACT_PLAN_NOT_FINAL_CANDIDATE', inputGitStatusSha256,
      inputSourcePlanSha256: hash(planBytes), image, containerId, mission, elapsedMs: Date.now() - started,
      postgresVersion: 160012, vectorVersion: '0.8.1', databaseOwner: ownerTopology.databaseOwner,
      catalogueSha256: catalogDigest(catalogue), schemaSqlSha256: hash(schema), assets: rows,
      classification: 'INDEPENDENT_SOURCE_CONSTRUCTOR_ONLY', nativeQualificationClaimed: false,
      servedQualificationClaimed: false, providerQualificationClaimed: false, acceptance: 'NOT_ASSERTED',
      requiresSourcePlanRecollection: true })
  } catch (error) {
    json(path.join(output, 'source-authoring-failure.json'), { schema: 'UE_ACTUAL_PG16_SOURCE_AUTHORING_FAILURE/1', candidate,
      code: error && typeof error === 'object' && 'code' in error ? String(error.code) : 'SOURCE_CONSTRUCTION_REFUSED',
      stage, sourceProducerId, message: error instanceof Error ? safeDiagnostic(error.message) : 'Source constructor failed',
      serverDiagnostic: error && typeof error === 'object'
        ? Object.fromEntries(['severity', 'detail', 'hint', 'where', 'routine'].filter(key => key in error).map(key => [key, safeDiagnostic(Reflect.get(error, key))])) : undefined,
      classification: 'FAILED_SOURCE_AUTHORING_NOT_QUALIFICATION', elapsedMs: Date.now() - started })
    throw error
  } finally {
    const cleanup = await Promise.allSettled([client?.end(), admin?.end()])
    if (!containerId) {
      const discovered = run(['ps', '--all', '--quiet', '--no-trunc', '--filter', 'name=^/' + name + '$',
        '--filter', 'label=nzila.mission=' + mission, '--filter', 'label=nzila.qualification-owner=' + owner])
      if (discovered) { assert.match(discovered, /^[a-f0-9]{64}$/); containerId = discovered }
    }
    if (containerId) { const actual = own(); assert.ok(Date.parse(actual.Created) >= started - 1000); run(['rm', '-f', containerId]); json(path.join(output, 'owned-cleanup.json'), { exactContainerId: containerId, ownedLabelsVerified: true, removed: true }) }
    assert.ok(cleanup.every(result => result.status === 'fulfilled'), 'UE_SOURCE_AUTHORING_DATABASE_CLEANUP_REQUIRED')
  }
}
void main().catch(() => { process.stderr.write('UE_ACTUAL_NATIVE_SOURCE_AUTHORING_REFUSED_OR_FAILED\n'); process.exitCode = 1 })
