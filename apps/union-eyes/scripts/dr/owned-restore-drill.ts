/** OPS-04: actual synthetic owned-local backup recovery, never a managed/production restore or SQL replay. */
import assert from 'node:assert/strict'
import { createHash, createPrivateKey, createPublicKey } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { closeSync, createReadStream, existsSync, lstatSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import pg from 'pg'
import { canonicalPostgresMajor } from '../../../../packages/db/src/auth-storage-authority/membership-semantics'
import { assertCurrentSourceCommitments, type V2Plan } from '../bootstrap-v2/source'
import { catalogDigest, inspectCatalog, verifyCurrentModels } from '../bootstrap-v2/installer'
import { canonicalCatalogObject } from '../bootstrap-v2/catalog-normalization'
import { qualifyOwnedNativeApplicationPrivileges } from '../../db/__tests__/native-application-privileges'
import { nativePostgres16Image } from '../bootstrap-v2/native-postgres-image'
import { createNativeCanonicalSession, closeNativeCanonicalSessions, installNativeCloneEnvironment,
  nativeCloneConfiguration, nativeCloneLoginSql, openNativeCanonicalClone, setNativeBusinessContext,
  verifyNativeClonePrincipals, type NativeCanonicalSession } from '../runtime/native-canonical-fixture'
import { captureRestoreManifest, verifyRestore, type RestoreManifest, type RestoreVerification } from '../../lib/operations/restore-verification'
import { signRestoreDrill, type ExecutedRestoreDrill } from '../../lib/operations/restore-drill-evidence'
import { UE_TEST_USERS } from '../../tests/fixtures/test-users'
import { parseSnapshotRestoreReceipt } from '../../../../tooling/scripts/restore-union-eyes-snapshot.mjs'
import { assertPrivateRestorePaths } from '../../../../tooling/scripts/lib/ue-private-restore-paths.mjs'

const root = path.resolve(__dirname, '../../../..')
const sha = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex')
async function archiveDigest(file: string) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}
const identifier = (name: string) => { assert.match(name, /^[A-Za-z0-9_]{1,63}$/); return `"${name}"` }
const git = (...args: string[]) => execFileSync('git', ['--no-optional-locks', '-c', 'core.checkStat=minimal', '-c', 'core.trustctime=false', '-c', 'core.fsmonitor=false', ...args], { cwd: root, encoding: 'utf8', timeout: 30000 }).trim()
type Fixture = Awaited<ReturnType<typeof openNativeCanonicalClone>>

/** The archive guard requires an empty database owned by its connecting operator.
 * Reuse the native clone's unpredictable names and exact four-login contract;
 * change ownership to the canonical owner only after the actual archive restore.
 */
/** PostgreSQL refuses to clone a database that anyone is connected to. The served application lets go of its idle
 * connections after 30 seconds; wait for that rather than ending a connection this drill does not own. */
async function sourceConnectionsReleased(templateUrl: string) {
  const c = nativeCloneConfiguration(templateUrl)
  const admin = new pg.Client({ connectionString: c.maintenanceUrl })
  await admin.connect()
  try {
    for (const deadline = Date.now() + 120_000; ;) {
      const open = (await admin.query('SELECT count(*)::int AS open FROM pg_stat_activity WHERE datname=$1', [c.templateName])).rows[0].open
      if (open === 0) return
      assert.ok(Date.now() < deadline, 'Source database still in use')
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
  } finally { await admin.end() }
}

/** A connection can open between the quiet check and the clone; PostgreSQL then refuses with 55006. */
async function cloneReleasedSource(templateUrl: string) {
  for (let attempt = 1; ; attempt++) {
    await sourceConnectionsReleased(templateUrl)
    try { return await openNativeCanonicalClone(templateUrl) } catch (error) {
      if ((error as { code?: string }).code !== '55006' || attempt === 5) throw error
    }
  }
}

async function openEmptyOwnedTarget(templateUrl: string): Promise<Fixture> {
  const c = nativeCloneConfiguration(templateUrl)
  const operator = decodeURIComponent(new URL(c.operatorUrl).username)
  const admin = new pg.Client({ connectionString: c.maintenanceUrl })
  let created = false, logins = false
  const dispose = async () => {
    if (!created && !logins) return
    const client = new pg.Client({ connectionString: c.maintenanceUrl })
    await client.connect()
    try {
      if (created) { await client.query(`DROP DATABASE ${identifier(c.database)} WITH (FORCE)`); created = false }
      if (logins) {
        for (const item of Object.values(c.logins)) await client.query(`DROP ROLE IF EXISTS ${identifier(item.username)}`)
        logins = false
      }
    } finally { await client.end() }
  }
  try {
    await admin.connect()
    const major = canonicalPostgresMajor((await admin.query('SHOW server_version_num')).rows[0].server_version_num)
    assert.equal(major, 16)
    await admin.query(`CREATE DATABASE ${identifier(c.database)} OWNER ${identifier(operator)} TEMPLATE template0`)
    created = true
    await admin.query('BEGIN')
    try {
      assert.equal((await admin.query('SELECT rolname FROM pg_roles WHERE rolname=ANY($1::text[])', [Object.values(c.logins).map(l => l.username)])).rowCount, 0)
      logins = true
      await admin.query(nativeCloneLoginSql(c, major))
      await verifyNativeClonePrincipals(admin, c, major)
      await admin.query('COMMIT')
    } catch (error) { await admin.query('ROLLBACK'); throw error }
  } catch (error) {
    try { await dispose() } catch (cleanup) { throw new AggregateError([error, cleanup], 'Owned target setup/cleanup failed') }
    throw error
  } finally { await admin.end() }
  return { operatorUrl: c.operatorUrl, runtimeUrl: c.logins.runtime.url, systemUrl: c.logins.system.url,
    authUrl: c.logins.auth.url, authSystemUrl: c.logins.authSystem.url, dispose }
}

/** The bearer was issued BEFORE backup. This executes the real canonical auth gateway,
 * then the production binding compiler and forced-RLS application query on restricted credentials.
 */
async function applicationObservation(fixture: Fixture, session: NativeCanonicalSession) {
  const observer = new pg.Client({ connectionString: fixture.operatorUrl })
  let foreignRows: number, foreignDigest: string
  await observer.connect()
  try {
    const foreign = (await observer.query('SELECT id,organization_id,status FROM public.claims WHERE organization_id<>$1 ORDER BY id', [session.organizationId])).rows
    assert.ok(foreign.length > 0, 'Independent nonempty foreign-tenant positive control required')
    foreignRows = foreign.length; foreignDigest = sha(JSON.stringify(foreign))
  } finally { await observer.end() }
  return session.withBinding(async binding => {
    const client = new pg.Client({ connectionString: fixture.runtimeUrl })
    await client.connect()
    try {
      await assert.rejects(client.query('SET ROLE ue_v2_owner'), (e: { code?: string }) => e.code === '42501')
      await client.query('BEGIN READ ONLY; SET LOCAL ROLE union_eyes_runtime')
      try {
        await setNativeBusinessContext(client, binding)
        const rows = (await client.query('SELECT id,organization_id,status FROM public.claims WHERE organization_id=$1 ORDER BY id', [session.organizationId])).rows
        assert.ok(rows.length > 0, 'Actual application rows required')
        const foreign = (await client.query('SELECT count(*)::int AS n FROM public.claims WHERE organization_id<>$1', [session.organizationId])).rows[0]?.n
        assert.equal(foreign, 0, 'Restored tenant boundary required')
        await client.query('COMMIT')
        return { rows: rows.length, digest: sha(JSON.stringify(rows)), foreignRows, foreignDigest }
      } catch (error) { await client.query('ROLLBACK'); throw error }
    } finally { await client.end() }
  })
}

function captureAdmission(output: string) {
  execFileSync(process.execPath, ['--import', 'tsx', path.join(root, 'tooling/scripts/capture-ue-native-admission.mts'), '--out', output], {
    cwd: root, env: process.env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 180000, maxBuffer: 1024 * 1024,
  })
  return JSON.parse(readFileSync(output, 'utf8'))
}

async function readManifests(client: pg.Client): Promise<RestoreManifest[]> {
  const schemas = (await client.query<{ schema: string }>(`SELECT DISTINCT table_schema AS schema FROM information_schema.tables
    WHERE table_type='BASE TABLE' AND table_schema NOT IN ('information_schema','pg_catalog') AND table_schema !~ '^pg_' ORDER BY table_schema`)).rows
  assert.ok(schemas.some(s => s.schema === 'public') && schemas.some(s => s.schema === 'user_management'))
  const result: RestoreManifest[] = []
  for (const { schema } of schemas) result.push(await captureRestoreManifest(client, { schema }))
  return result
}

// PostgreSQL prints some expressions and default ACLs differently after a dump and restore. This is the same equivalence the schema export proves with.
const restoredCatalogDigest = async (client: pg.Client) => catalogDigest((await inspectCatalog(client)).map(canonicalCatalogObject))

const latestWrite = (manifests: Array<{ latestWriteAt: string | null }>) => {
  const dates = manifests.map(m => m.latestWriteAt).filter((s): s is string => s !== null).sort()
  assert.ok(dates.length)
  return dates[dates.length - 1]
}

interface OwnedRestoreOptions { out: string; privateKeyFile: string; keyId: string; operator: string; signal?: AbortSignal }
let running = false

/** Invoke in a dedicated CLI child: its restricted connection environment is process-local. */
export async function runOwnedRestoreDrill(options: OwnedRestoreOptions) {
  assert.equal(running, false, 'Only one owned restore drill per process')
  running = true
  try { return await executeOwnedRestoreDrill(options) } finally { running = false }
}

async function executeOwnedRestoreDrill(options: OwnedRestoreOptions) {
  assert.ok(!options.signal?.aborted, 'Interrupted before admission')
  assertPrivateRestorePaths(options.out, options.privateKeyFile, root)
  assert.match(options.operator, /^[A-Za-z0-9][A-Za-z0-9_.@+-]{0,127}$/)
  assert.match(options.keyId, /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/)
  if (process.env.GITHUB_ACTIONS === 'true') assert.equal(options.operator, process.env.GITHUB_ACTOR, 'CI operator must match the actual workflow actor')
  const privateKey = readFileSync(options.privateKeyFile, 'utf8')
  assert.equal(createPrivateKey(privateKey).asymmetricKeyType, 'ed25519')
  const templateUrl = process.env.UE_NATIVE_TEMPLATE_URL
  assert.ok(templateUrl)
  assert.ok(['qualification', 'local', 'test', 'development'].includes(process.env.UE_ENVIRONMENT ?? ''), 'Explicit isolated qualification environment required')
  const candidate = git('rev-parse', 'HEAD')
  assert.equal(git('status', '--porcelain'), '', 'Clean current candidate required')
  const plan = JSON.parse(readFileSync(path.join(root, 'docs/union-eyes/bootstrap-v2/UE_CANONICAL_SCHEMA_V2_SOURCE_PLAN.json'), 'utf8')) as V2Plan
  assertCurrentSourceCommitments(plan)
  // These are real client version checks; the source guard still owns all process/error handling.
  for (const binary of ['psql', 'pg_restore']) assert.match(execFileSync(binary, ['--version'], { encoding: 'utf8', timeout: 10000 }), /PostgreSQL\) 16\./)
  mkdirSync(options.out, { mode: 0o700 })
  const file = (name: string) => path.join(options.out, name)
  writeFileSync(file('operator-public.pem'), createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }), { mode: 0o600, flag: 'wx' })
  let source: Fixture | undefined, target: Fixture | undefined
  let resetSource: (() => void) | undefined, resetTarget: (() => void) | undefined
  const clients: pg.Client[] = []
  let payload: ExecutedRestoreDrill | undefined
  let primaryError: unknown
  let phase = 'native-admission'
  const checkpoint = (next: string) => { phase = next; assert.ok(!options.signal?.aborted, 'Owned drill interrupted; success refused') }
  const failureArtifact = async (failureCount: number) => {
    const archiveFile = file('source.dump')
    writeFileSync(file('failure.json'), JSON.stringify({ kind: 'OWNED_RESTORE_FAILED', candidate, phase, failureCount, signedSuccessProduced: false,
      producerSha256: sha(readFileSync(__filename)), sourcePlanDigest: sha(JSON.stringify(plan)),
      admissionBeforeSha256: existsSync(file('admission-before.json')) ? sha(readFileSync(file('admission-before.json'))) : null,
      archive: existsSync(archiveFile) ? { sha256: await archiveDigest(archiveFile), bytes: lstatSync(archiveFile).size } : null,
    }) + '\n', { mode: 0o600, flag: 'wx' })
  }
  try {
    const before = captureAdmission(file('admission-before.json'))
    assert.equal(before.source.sha, candidate)
    assert.equal(before.docker.configImage, nativePostgres16Image())
    assert.match(before.docker.id, /^[a-f0-9]{64}$/)
    checkpoint('allocate-owned-source-and-empty-target')
    source = await cloneReleasedSource(templateUrl)
    // inspectCatalog includes cluster-wide memberships into canonical roles.
    // Allocate both exact four-login sets before either catalogue snapshot.
    target = await openEmptyOwnedTarget(templateUrl)
    resetSource = installNativeCloneEnvironment(source)
    checkpoint('source-application-and-auth')
    const actor = UE_TEST_USERS.stewardPrimary
    const session = await createNativeCanonicalSession(actor.userId, actor.orgId)
    const sourceApplication = await applicationObservation(source, session)
    const snapshot = new pg.Client({ connectionString: source.operatorUrl })
    clients.push(snapshot); await snapshot.connect()
    await snapshot.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    await snapshot.query("SET LOCAL timezone='UTC'")
    const snapshotId = (await snapshot.query('SELECT pg_export_snapshot() AS id')).rows[0].id as string
    assert.match(snapshotId, /^[A-Fa-f0-9]{8}-[A-Fa-f0-9]{8}-[1-9][0-9]*$/)
    const manifests = await readManifests(snapshot)
    const sourceCatalog = await restoredCatalogDigest(snapshot)
    writeFileSync(file('manifests.json'), JSON.stringify(manifests, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
    const archiveFile = file('source.dump'), sourceUrl = new URL(source.operatorUrl)
    const backupStartedAt = new Date().toISOString()
    checkpoint('actual-shared-snapshot-backup')
    const fd = openSync(archiveFile, 'wx', 0o600)
    try {
      const result = spawnSync('docker', ['exec', '--env', 'PGPASSWORD', before.docker.id, 'pg_dump', '--format=custom', '--snapshot=' + snapshotId,
        '--host=127.0.0.1', '--port=5432', '--username=' + decodeURIComponent(sourceUrl.username), '--dbname=' + sourceUrl.pathname.slice(1)], {
        env: { ...process.env, PGPASSWORD: decodeURIComponent(sourceUrl.password) }, stdio: ['ignore', fd, 'pipe'], timeout: 180000, maxBuffer: 1024 * 1024,
      })
      assert.ok(!result.error && !result.signal && result.status === 0, 'Actual pg_dump must complete')
    } finally { closeSync(fd) }
    const backupCompletedAt = new Date().toISOString()
    await snapshot.query('ROLLBACK')
    checkpoint('committed-write-after-backup')
    // A real sign-in committed on the source after the backup. The recovered system must not know it:
    // that is the loss window the recovery point measures.
    const lostSession = await createNativeCanonicalSession(actor.userId, actor.orgId)
    await lostSession.withBinding(async () => true)
    const archive = { sha256: await archiveDigest(archiveFile), bytes: lstatSync(archiveFile).size }
    await snapshot.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    await snapshot.query("SET LOCAL timezone='UTC'")
    const lastSourceWriteAt = latestWrite(await readManifests(snapshot))
    await snapshot.query('ROLLBACK')
    assert.ok(Date.parse(lastSourceWriteAt) > Date.parse(latestWrite(manifests)), 'A committed source write after the backup is required to measure loss')
    await closeNativeCanonicalSessions(); resetSource(); resetSource = undefined
    checkpoint('empty-owned-restore-target')
    resetTarget = installNativeCloneEnvironment(target)
    const restoreStartedAt = new Date().toISOString()
    checkpoint('guarded-archive-restore')
    const output = execFileSync(process.execPath, [path.join(root, 'tooling/scripts/restore-union-eyes-snapshot.mjs')], {
      cwd: root, encoding: 'utf8', timeout: 180000, maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, DATABASE_URL: target.operatorUrl, UE_DISPOSABLE_DATABASE: '1', UE_DB_RESTORE_PRESERVE_AUTHORITY: '1',
        PSQL_PATH: 'psql', PG_RESTORE_PATH: 'pg_restore',
        UE_DB_RESTORE_EXPECTED_SHA256: archive.sha256, UE_DB_RESTORE_EXPECTED_BYTES: String(archive.bytes), UE_DB_RESTORE_SNAPSHOT_URL: pathToFileURL(archiveFile).href },
    })
    const restoreCompletedAt = new Date().toISOString()
    const processReceipt = parseSnapshotRestoreReceipt(output)
    assert.equal(processReceipt.archiveSha256, archive.sha256)
    assert.equal(processReceipt.archiveBytes, archive.bytes)
    assert.equal(processReceipt.restoreMode, 'owned-local-preserve-owner-acl')
    writeFileSync(file('restore-process-receipt.json'), JSON.stringify(processReceipt, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
    checkpoint('restored-data-and-security')
    const restored = new pg.Client({ connectionString: target.operatorUrl })
    clients.push(restored); await restored.connect()
    await restored.query(`ALTER DATABASE ${identifier(new URL(target.operatorUrl).pathname.slice(1))} OWNER TO ue_v2_owner`)
    await restored.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    await restored.query("SET LOCAL timezone='UTC'")
    const verification: RestoreVerification[] = []
    for (const manifest of manifests) {
      const verified = await verifyRestore(restored, manifest)
      assert.ok(verified.allMatch, 'Every application/auth table and row must reconcile')
      verification.push(verified)
    }
    assert.equal(await restoredCatalogDigest(restored), sourceCatalog, 'Exact restored source catalogue required')
    await verifyCurrentModels(restored, plan)
    // Both clones' logins exist here. Each must be exactly the declared restricted login; no other edge or privilege difference is allowed.
    const privileges = await qualifyOwnedNativeApplicationPrivileges(restored, plan, [new URL(source.operatorUrl).pathname.slice(1)])
    assert.deepEqual(privileges.mismatches, [])
    await restored.query('COMMIT')
    checkpoint('restored-canonical-auth-and-application-service')
    const restoredApplication = await applicationObservation(target, session)
    assert.deepEqual(restoredApplication, sourceApplication)
    const serviceRecoveredAt = new Date().toISOString()
    await assert.rejects(lostSession.withBinding(async () => true), 'A session committed after the backup must be absent from the restored system')
    await session.revoke()
    await assert.rejects(session.withBinding(async () => true), 'A restored revoked session must be refused')
    // A fresh real session must still work, distinguishing revocation from a broken auth/database connection.
    const fresh = await createNativeCanonicalSession(actor.userId, actor.orgId)
    assert.deepEqual(await applicationObservation(target, fresh), sourceApplication)
    checkpoint('owned-resource-cleanup')
    await closeNativeCanonicalSessions()
    while (clients.length) await clients.pop()!.end()
    resetTarget(); resetTarget = undefined
    await target.dispose(); target = undefined
    await source.dispose(); source = undefined
    checkpoint('post-operation-native-admission')
    const after = captureAdmission(file('admission-after.json'))
    assert.ok(isDeepStrictEqual(before.docker, after.docker), 'Owned engine changed during recovery')
    assert.ok(isDeepStrictEqual(before.source, after.source), 'Source changed during recovery')
    const restoredLatestWriteAt = latestWrite(manifests)
    payload = {
      version: 1, kind: 'UE_OWNED_RESTORE_DRILL', scope: 'OWNED_LOCAL_SYNTHETIC', candidate,
      sourcePlanDigest: sha(JSON.stringify(plan)), producerSha256: sha(readFileSync(__filename)),
      admissionBeforeSha256: sha(readFileSync(file('admission-before.json'))), admissionAfterSha256: sha(readFileSync(file('admission-after.json'))),
      image: nativePostgres16Image(), operator: options.operator, archive, exportedSnapshot: snapshotId, manifests, verification,
      catalogDigest: sourceCatalog, privilegeMismatches: [], application: { source: sourceApplication, restored: restoredApplication,
        originalSessionRecovered: true, crossTenantRows: 0, revokedSessionDenied: true, postBackupSessionAbsent: true, restrictedOwnerEscalationDenied: true },
      times: { backupStartedAt, backupCompletedAt, restoreStartedAt, restoreCompletedAt, serviceRecoveredAt, lastSourceWriteAt, restoredLatestWriteAt },
      measurement: { scope: 'OWNED_CANONICAL_AUTH_AND_APPLICATION_QUERY',
        restoreProcessSeconds: (Date.parse(restoreCompletedAt) - Date.parse(restoreStartedAt)) / 1000,
        serviceRtoSeconds: (Date.parse(serviceRecoveredAt) - Date.parse(restoreStartedAt)) / 1000,
        rpoSeconds: (Date.parse(lastSourceWriteAt) - Date.parse(restoredLatestWriteAt)) / 1000 }, cleanupVerified: true,
    }
  } catch (error) { primaryError = error }
  const failures: unknown[] = primaryError ? [primaryError] : []
  try { await closeNativeCanonicalSessions() } catch (error) { failures.push(error) }
  for (const client of clients) { try { await client.end() } catch (error) { failures.push(error) } }
  for (const fixture of [target, source]) { try { await fixture?.dispose() } catch (error) { failures.push(error) } }
  try { resetTarget?.(); resetSource?.() } catch (error) { failures.push(error) }
  if (failures.length || !payload) {
    await failureArtifact(failures.length)
    throw new AggregateError(failures, 'OWNED_RESTORE_DRILL_FAILED:' + phase)
  }
  try {
    checkpoint('final-source-and-operator-signature')
    assert.equal(git('rev-parse', 'HEAD'), candidate)
    assert.equal(git('status', '--porcelain'), '')
    const signed = signRestoreDrill(payload, privateKey, options.keyId)
    writeFileSync(file('executed-restore.signed.json'), JSON.stringify(signed, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
    return { candidate, receipt: file('executed-restore.signed.json'), measurement: payload.measurement, cleanupVerified: true }
  } catch (error) { await failureArtifact(1); throw error }
}

if (require.main === module) {
  const args = process.argv.slice(2)
  const names = ['--out', '--operator-key-file', '--key-id', '--operator']
  const option = (name: string) => { assert.equal(args.filter(a => a === name).length, 1); const value = args[args.indexOf(name) + 1]; assert.ok(value && !value.startsWith('--')); return value }
  try {
    assert.equal(args.length, names.length * 2)
    assert.ok(args.every((a, i) => i % 2 ? true : names.includes(a)))
    const controller = new AbortController()
    const interrupt = () => controller.abort()
    process.once('SIGINT', interrupt); process.once('SIGTERM', interrupt)
    runOwnedRestoreDrill({ signal: controller.signal, out: option('--out'), privateKeyFile: option('--operator-key-file'), keyId: option('--key-id'), operator: option('--operator') })
      .then(result => console.log(JSON.stringify(result)))
      .catch(() => { console.error('OWNED_RESTORE_DRILL_FAILED; private failure artifact records phase; no successful proof inferred'); process.exitCode = 1 })
      .finally(() => { process.removeListener('SIGINT', interrupt); process.removeListener('SIGTERM', interrupt) })
  } catch { console.error('usage: owned-restore-drill.ts --out <new-private-absolute-dir> --operator-key-file <private-ed25519.pem> --key-id <trusted-key-id> --operator <identity>'); process.exitCode = 2 }
}
