/** Owned native qualification, not a production job or a history seed.
 * Produces real authorized original obligations, then runs the actual original
 * worker against a strict-TLS loopback503 endpoint for its unchanged12 retries.
 * The original backoff takes over5hours. No clock, row or retry override exists.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { closeSync, constants, existsSync, fstatSync, fsyncSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:https'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { z } from 'zod'

const require = createRequire(import.meta.url)
const { assertPrivateProducerDirectory: assertPrivateDirectory, assertPrivateProducerFile: assertPrivateFile, assertOwnedProducerOutput } = require('./producer-lineage-host') as typeof import('./producer-lineage-host')
const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), repo = path.resolve(app, '../..')
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
const slots = ['en', 'fr', 'revoked', 'foreign'] as const
const profiles = ['desktop', 'tablet', 'mobile'] as const
const args = process.argv.slice(2), worker = args[0] === '--worker'
if (worker) args.shift()
assert.equal(args.length, 5, 'Use --candidate <SHA> --out <private-directory> --execute')
assert.deepEqual([args[0], args[2], args[4]], ['--candidate', '--out', '--execute'])
const candidate = z.string().regex(/^[a-f0-9]{40}$/).parse(args[1]), directory = path.resolve(args[3])
const intentSchema = z.strictObject({ claimId: z.uuid(), identity: z.string(), viewportProfile: z.enum(profiles), slot: z.enum(slots), candidate: z.literal(candidate) })
const cohortSchema = z.strictObject({ schema: z.literal('ue.retained-producer-cohort.v1'), candidate: z.literal(candidate),
  databaseFingerprint: z.string().regex(/^[a-f0-9]{64}$/), containerId: z.string().regex(/^[a-f0-9]{64}$/),
  sourcePins: z.array(z.strictObject({ path: z.string(), sha256: z.string().regex(/^[a-f0-9]{64}$/) })),
  intents: z.array(intentSchema).length(12) })
type Cohort = z.infer<typeof cohortSchema>
const privateJson = (file: string) => { assertPrivateFile(file); return JSON.parse(readFileSync(file, 'utf8')) as unknown }
const appendPrivateJournal = (file: string) => { assertPrivateDirectory(path.dirname(file)); if (existsSync(file)) assertPrivateFile(file); const fd = openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW, 0o600); assert.equal(fstatSync(fd).mode & 0o077, 0); return fd }
const writePrivate = (file: string, value: unknown) => {
  assertPrivateDirectory(path.dirname(file))
  const fd = openSync(file, 'wx', 0o600)
  try { writeFileSync(fd, JSON.stringify(value, null, 2) + '\n'); fsyncSync(fd) } finally { closeSync(fd) }
}
const record = (value: unknown) => { assert.ok(value && typeof value === 'object' && !Array.isArray(value)); return value as Record<string, unknown> }
let cohortSha256 = ''
const sourceUnchanged = (cohort: Cohort) => {
  assert.equal(hash(readFileSync(path.join(directory, 'producer-cohort.json'))), cohortSha256, 'FROZEN_PRODUCER_COHORT_CHANGED')
  for (const pin of cohort.sourcePins) assert.equal(hash(readFileSync(path.join(repo, pin.path))), pin.sha256, 'FROZEN_PRODUCER_SOURCE_CHANGED')
}
const assertCommit = () => {
  assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim(), candidate)
  assert.equal(execFileSync('git', ['--no-optional-locks', '-c', 'core.checkStat=minimal', '-c', 'core.trustctime=false', '-c', 'core.fsmonitor=false', 'status', '--porcelain', '--untracked-files=all'], { cwd: repo, encoding: 'utf8' }).trim(), '', 'CLEAN_COMMITTED_PRODUCER_SOURCE_REQUIRED')
}

async function admit() {
  for (const [key, value] of Object.entries({ QA_TEST_ENV: 'true', UE_ENVIRONMENT: 'local', UE_CANONICAL_BOOTSTRAP_V2: '1' })) assert.equal(process.env[key], value)
  assertCommit()
  const { ownedRuntimeOperatorUrl, readRuntimeFixtureAuth } = require('../../scripts/runtime/fixture-auth') as typeof import('../../scripts/runtime/fixture-auth')
  const { assertOwnedContainer, assertApplicationTransports } = require('./contract') as typeof import('./contract')
  const operator = ownedRuntimeOperatorUrl(), auth = readRuntimeFixtureAuth(operator)!
  const state = process.env.UE_RUNTIME_STATE_DIR ?? ''
  assertOwnedProducerOutput(state, directory)
  assertApplicationTransports(process.env, operator)
  const containerId = process.env.UE_RUNTIME_POSTGRES_CONTAINER_ID ?? ''
  const tokenFile = process.env.UE_RUNTIME_OWNER_TOKEN_FILE ?? ''
  assert.ok(path.isAbsolute(tokenFile)); assertPrivateFile(tokenFile)
  const [container] = JSON.parse(execFileSync('docker', ['inspect', containerId], { encoding: 'utf8' }))
  assertOwnedContainer(container, containerId, readFileSync(tokenFile, 'utf8').trim(), operator)
  const platform = new URL(process.env.PLATFORM_DATABASE_URL ?? ''), owner = new URL(operator)
  assert.ok(platform.hostname === owner.hostname && platform.port === owner.port && platform.pathname === '/ue_platform_sandbox' && platform.username === 'ue_runtime_nar')
  const db = new pg.Client({ connectionString: operator }); await db.connect()
  try {
    await db.query('BEGIN READ ONLY')
    try { const version = Number((await db.query('SHOW server_version_num')).rows[0].server_version_num); assert.ok(version >= 160000 && version < 170000) }
    finally { await db.query('ROLLBACK') }
  } catch (error) { await db.end(); throw error }
  return { db, operator, auth, state, containerId }
}

async function originalRows(db: pg.Client, cohort: Cohort) {
  await db.query('BEGIN READ ONLY')
  try {
    const rows = (await db.query(`SELECT decision_id::text AS "decisionId",organization_id::text AS "organizationId",claim_id::text AS "claimId",
      operation,actor_id AS "actorId",envelope,envelope_sha256 AS digest,status,attempts,failure_code,next_attempt_at,lease_expires_at,
      (SELECT count(*)::int FROM ue_decision_proof_recovery_attempts a WHERE a.decision_id=o.decision_id) AS generations,
      (SELECT count(*)::int FROM ue_decision_proof_attempt_events e WHERE e.decision_id=o.decision_id AND e.generation=0 AND e.event='claimed') AS claims,
      (SELECT count(*)::int FROM ue_decision_proof_attempt_events e WHERE e.decision_id=o.decision_id AND e.generation=0 AND e.event IN('pending','quarantined')) AS outcomes,
      (SELECT clock_timestamp()) AS now FROM ue_decision_proof_obligations o ORDER BY claim_id`)).rows
    assert.equal(rows.length, 12, 'EXACT_ISOLATED_ORIGINAL_PRODUCER_POPULATION_REQUIRED')
    const expected = new Set(cohort.intents.map(i => i.claimId))
    for (const row of rows) { assert.ok(expected.has(row.claimId)); assert.equal(row.generations, 0); assert.ok(row.attempts <= 12); assert.ok(['pending', 'processing', 'quarantined'].includes(row.status), 'UNEXPECTED_ORIGINAL_WORKER_OUTCOME') }
    return rows
  } finally { await db.query('ROLLBACK') }
}

async function produce(host: Awaited<ReturnType<typeof admit>>, cohort: Cohort) {
  const { openRuntimeSessionFactory } = require('../../scripts/bootstrap-v2/runtime-column-fixtures') as typeof import('../../scripts/bootstrap-v2/runtime-column-fixtures')
  const { openGuardedSessionHarness } = require('../../scripts/bootstrap-v2/runtime-guarded-case-fixtures') as typeof import('../../scripts/bootstrap-v2/runtime-guarded-case-fixtures')
  const { materializeRetainedProofProducer } = require('../../scripts/runtime/retained-proof-producers') as typeof import('../../scripts/runtime/retained-proof-producers')
  const runtime = new pg.Client({ connectionString: process.env.DATABASE_URL }), system = new pg.Client({ connectionString: process.env.SYSTEM_DATABASE_URL })
  let sessions: ReturnType<typeof openRuntimeSessionFactory> | undefined, harness: ReturnType<typeof openGuardedSessionHarness> | undefined, failure: unknown
  try {
    await runtime.connect(); await system.connect()
    sessions = openRuntimeSessionFactory(host.db, process.env.AUTH_DATABASE_URL!, process.env.AUTH_SYSTEM_DATABASE_URL!)
    harness = openGuardedSessionHarness({ operator: host.db, runtime, system, sessions })
    const { UE_TEST_USERS } = require('../../tests/fixtures/test-users') as typeof import('../../tests/fixtures/test-users')
    await harness.projectOwnDirectory({ userId: UE_TEST_USERS.memberPrimary.userId, organizationId: UE_TEST_USERS.memberPrimary.orgId })
    for (const intent of cohort.intents) {
      const produced = await materializeRetainedProofProducer(harness.within, intent)
      await host.db.query('BEGIN READ ONLY')
      try {
        const [committed] = (await host.db.query('SELECT decision_id::text,envelope,envelope_sha256,claim_id::text,actor_id FROM ue_decision_proof_obligations WHERE decision_id=$1', [produced.decisionId])).rows
        assert.ok(committed); assert.deepEqual(committed.envelope, produced.envelope); assert.equal(committed.envelope_sha256, produced.digest)
        assert.equal(committed.claim_id, intent.claimId); assert.equal(committed.actor_id, produced.actorId)
      } finally { await host.db.query('ROLLBACK') }
      const file = path.join(directory, intent.viewportProfile + '-' + intent.slot + '.producer.json')
      if (existsSync(file)) { const previous = record(privateJson(file)); assert.equal(previous.decisionId, produced.decisionId); assert.equal(previous.digest, produced.digest); assert.equal(previous.producerAuditId, produced.producerAuditId) }
      else writePrivate(file, { schema: 'ue.genuine-native-original-producer.v1', candidate, databaseFingerprint: host.auth.databaseFingerprint,
        containerId: host.containerId, sourcePins: cohort.sourcePins, ...produced, registrarReadBackAfterCommit: true, providerQualified: false })
    }
  } catch (error) { failure = error }
  const cleanup = await Promise.allSettled([harness?.end(), sessions?.dispose(), runtime.end(), system.end()])
  const errors = cleanup.flatMap(result => result.status === 'rejected' ? [result.reason] : [])
  if (failure || errors.length) throw new AggregateError([...(failure ? [failure] : []), ...errors], 'OWNED_PRODUCER_OR_SESSION_CLEANUP_FAILED')
}

async function runWorker(host: Awaited<ReturnType<typeof admit>>, cohort: Cohort) {
  assert.equal(process.env.UE_RETAINED_PRODUCER_WORKER, 'owned-loopback-unavailable-v1')
  const connection = process.env.AZURE_STORAGE_CONNECTION_STRING ?? ''
  assert.match(connection, /^DefaultEndpointsProtocol=https;AccountName=retainedsynthetic;AccountKey=[A-Za-z0-9+/=]+;BlobEndpoint=https:\/\/127\.0\.0\.1:[0-9]+\/retainedsynthetic;$/)
  assert.equal(process.env.NAR_STORAGE_MODE, 'azure'); assert.equal(process.env.NAR_SIGNING_KEY_ID, 'local-acceptance')
  assert.ok((process.env.NAR_SIGNING_SECRET ?? '').length >= 32)
  const { runRegisteredDecisionProofSettlement } = require('../../lib/audit/decision-proof-registry-runtime') as typeof import('../../lib/audit/decision-proof-registry-runtime')
  const journal = appendPrivateJournal(path.join(directory, 'actual-original-worker.jsonl')), started = Date.now()
  try {
    for (;;) {
      sourceUnchanged(cohort)
      const rows = await originalRows(host.db, cohort)
      writeFileSync(journal, JSON.stringify({ event: 'actual_original_rows', at: new Date().toISOString(), rows: rows.map(row => ({ decisionId: row.decisionId, status: row.status, attempts: row.attempts, failureCode: row.failure_code })) }) + '\n'); fsyncSync(journal)
      for (const row of rows) if (row.status === 'quarantined') assert.equal(row.failure_code, 'PROVIDER_OBJECT_UNAVAILABLE_RETRY_EXHAUSTED')
      for (const row of rows) if (row.status === 'pending' && row.attempts > 0) assert.equal(row.failure_code, 'PROVIDER_OBJECT_UNAVAILABLE')
      if (rows.every(row => row.status === 'quarantined')) {
        for (const row of rows) { assert.equal(row.attempts, 12); assert.equal(row.claims, 12); assert.equal(row.outcomes, 12) }
        writeFileSync(journal, JSON.stringify({ event: 'genuine_original_retries_verified', candidate, decisions: rows.length, attemptsPerDecision: 12, generation: 0,
          providerQualified: false, originalRowsManuallyTransitioned: false, at: new Date().toISOString() }) + '\n'); fsyncSync(journal)
        return
      }
      assert.ok(Date.now() - started < 325 * 60_000, 'BOUNDED_ORIGINAL_WORKER_DEADLINE_REACHED_PROGRESS_PRESERVED')
      const report = await runRegisteredDecisionProofSettlement(true)
      writeFileSync(journal, JSON.stringify({ event: 'actual_original_worker_cycle', at: new Date().toISOString(), report }) + '\n'); fsyncSync(journal)
      const current = await originalRows(host.db, cohort)
      const due = Math.min(...current.filter(r => r.status !== 'quarantined').map(r => new Date(r.status === 'processing' ? r.lease_expires_at : r.next_attempt_at).getTime()))
      const serverNow = new Date(current[0].now).getTime()
      if (Number.isFinite(due)) await new Promise(resolve => setTimeout(resolve, Math.max(50, Math.min(30_000, due - serverNow))))
    }
  } finally { closeSync(journal) }
}

async function main() {
  const host = await admit()
  try {
    const cohortPath = path.join(directory, 'producer-cohort.json')
    let cohort: Cohort
    if (existsSync(cohortPath)) cohort = cohortSchema.parse(privateJson(cohortPath))
    else {
      assert.equal(worker, false)
      assert.equal((await host.db.query('SELECT count(*)::int n FROM ue_decision_proof_obligations')).rows[0].n, 0, 'FRESH_ISOLATED_PRODUCER_STORE_REQUIRED')
      mkdirSync(directory, { mode: 0o700 })
      const { RETAINED_PRODUCER_SOURCE_PATHS } = require('../../scripts/runtime/retained-proof-producers') as typeof import('../../scripts/runtime/retained-proof-producers')
      cohort = cohortSchema.parse({ schema: 'ue.retained-producer-cohort.v1', candidate, databaseFingerprint: host.auth.databaseFingerprint, containerId: host.containerId,
        sourcePins: [...RETAINED_PRODUCER_SOURCE_PATHS].map(relative => ({ path: relative, sha256: hash(readFileSync(path.join(repo, relative))) })),
        intents: profiles.flatMap(viewportProfile => slots.map(slot => { const claimId = randomUUID(); return { claimId, viewportProfile, slot, candidate, identity: `owned-retained-proof:${viewportProfile}:${slot}:${claimId}` } })) })
      writePrivate(cohortPath, cohort)
    }
    cohortSha256 = hash(readFileSync(cohortPath))
    assert.equal(cohort.databaseFingerprint, host.auth.databaseFingerprint); assert.equal(cohort.containerId, host.containerId); sourceUnchanged(cohort)
    assert.equal(new Set(cohort.intents.map(i => i.claimId)).size, 12)
    for (const profile of profiles) for (const slot of slots) assert.equal(cohort.intents.filter(i => i.viewportProfile === profile && i.slot === slot).length, 1)
    const { RETAINED_PRODUCER_SOURCE_PATHS } = require('../../scripts/runtime/retained-proof-producers') as typeof import('../../scripts/runtime/retained-proof-producers')
    assert.deepEqual(cohort.sourcePins.map(p => p.path).sort(), [...RETAINED_PRODUCER_SOURCE_PATHS].sort())
    if (worker) { await runWorker(host, cohort); return }
    const producerFiles = cohort.intents.map(i => path.join(directory, i.viewportProfile + '-' + i.slot + '.producer.json'))
    if (!producerFiles.every(existsSync)) await produce(host, cohort)
    const alreadyTerminal = (await originalRows(host.db, cohort)).every(row => row.status === 'quarantined' && row.failure_code === 'PROVIDER_OBJECT_UNAVAILABLE_RETRY_EXHAUSTED' && row.attempts === 12 && row.claims === 12 && row.outcomes === 12)
    const transportFile = path.join(directory, 'outage-transport.json')
    if (!alreadyTerminal || !existsSync(transportFile)) {
    // The subprocess loads its additional public CA at process startup. The
    // served process and its existing vault certificate are never changed.
    const cert = JSON.parse(execFileSync('python3', ['-I', '-c', `import datetime,ipaddress,json
from cryptography import x509
from cryptography.hazmat.primitives import hashes,serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID
k=rsa.generate_private_key(public_exponent=65537,key_size=2048)
n=x509.Name([x509.NameAttribute(NameOID.COMMON_NAME,'owned-retained-outage')]);now=datetime.datetime.now(datetime.timezone.utc)
c=x509.CertificateBuilder().subject_name(n).issuer_name(n).public_key(k.public_key()).serial_number(x509.random_serial_number()).not_valid_before(now-datetime.timedelta(minutes=1)).not_valid_after(now+datetime.timedelta(minutes=390)).add_extension(x509.BasicConstraints(ca=True,path_length=None),True).add_extension(x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address('127.0.0.1'))]),False).sign(k,hashes.SHA256())
print(json.dumps({'cert':c.public_bytes(serialization.Encoding.PEM).decode(),'key':k.private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption()).decode()}))`], { encoding: 'utf8', maxBuffer: 64 * 1024 })) as { cert: string; key: string }
    let requests = 0
    const transportJournal = appendPrivateJournal(path.join(directory, 'actual-outage-http.jsonl'))
    const server = createServer(cert, (request, response) => {
      requests++; request.resume()
      writeFileSync(transportJournal, JSON.stringify({ event: 'actual_owned_https_503', candidate, databaseFingerprint: cohort.databaseFingerprint, cohortSha256, at: new Date().toISOString(), method: request.method, status: 503 }) + '\n'); fsyncSync(transportJournal)
      response.writeHead(503, { 'content-type': 'application/xml', 'x-ms-error-code': 'ServerBusy', 'x-ms-request-id': randomUUID() })
      response.end('<Error><Code>ServerBusy</Code><Message>Owned synthetic qualification outage.</Message></Error>')
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    try {
      const location = server.address(); assert.ok(location && typeof location !== 'string')
      const vaultCa = path.join(host.state, 'owned-vault-public-ca.pem'), combinedCa = path.join(directory, 'worker-public-ca-' + randomUUID() + '.pem')
      assert.equal(process.env.NODE_EXTRA_CA_CERTS, vaultCa)
      const publicCa = readFileSync(vaultCa, 'utf8'); assert.ok(!publicCa.includes('PRIVATE KEY'))
      writeFileSync(combinedCa, publicCa + '\n' + cert.cert, { mode: 0o600, flag: 'wx' })
      const allowed = ['PATH', 'DATABASE_URL', 'SYSTEM_DATABASE_URL', 'AUTH_DATABASE_URL', 'AUTH_SYSTEM_DATABASE_URL', 'PLATFORM_DATABASE_URL',
        'AUTH_MFA_ENCRYPTION_KEY', 'AUTH_SECRET', 'EVIDENCE_SEAL_KEY', 'NAR_SIGNING_SECRET', 'AZURE_KEY_VAULT_URL', 'IDENTITY_ENDPOINT', 'IDENTITY_HEADER',
        'UE_V2_LOCAL_VAULT_ALIAS', 'UE_RUNTIME_STATE_DIR', 'UE_RUNTIME_OPERATOR_DATABASE_URL', 'UE_RUNTIME_POSTGRES_CONTAINER_ID', 'UE_RUNTIME_OWNER_TOKEN_FILE']
      const env: NodeJS.ProcessEnv = { NODE_ENV: 'production', ...Object.fromEntries(allowed.flatMap(key => process.env[key] === undefined ? [] : [[key, process.env[key]!]])) }
      Object.assign(env, { NODE_ENV: 'production', QA_TEST_ENV: 'true', UE_ENVIRONMENT: 'local', UE_CANONICAL_BOOTSTRAP_V2: '1',
        TSX_TSCONFIG_PATH: path.join(app, 'tsconfig.json'), NODE_EXTRA_CA_CERTS: combinedCa, NAR_STORAGE_MODE: 'azure', NAR_SIGNING_KEY_ID: 'local-acceptance',
        UE_NAR_PREPARED_SETTLEMENT_ENABLED: 'false', UE_DECISION_PROOF_SETTLEMENT_BATCH: '12', UE_RETAINED_PRODUCER_WORKER: 'owned-loopback-unavailable-v1',
        NAR_AUDIT_CONTAINER_NAME: 'ue-retained-outage', AZURE_STORAGE_CONNECTION_STRING: `DefaultEndpointsProtocol=https;AccountName=retainedsynthetic;AccountKey=${Buffer.from('owned-synthetic-storage-key-never-an-Azure-credential').toString('base64')};BlobEndpoint=https://127.0.0.1:${location.port}/retainedsynthetic;` })
      const child = spawn(process.execPath, ['--import', 'tsx', fileURLToPath(import.meta.url), '--worker', '--candidate', candidate, '--out', directory, '--execute'], { cwd: app, env, stdio: ['ignore', 'inherit', 'inherit'] })
      const interrupt = () => { child.kill('SIGTERM') }
      process.once('SIGTERM', interrupt); process.once('SIGINT', interrupt)
      try { await new Promise<void>((resolve, reject) => { child.once('error', reject); child.once('exit', code => code === 0 ? resolve() : reject(Error('ORIGINAL_WORKER_INCOMPLETE_PROGRESS_PRESERVED'))) }) }
      finally { process.removeListener('SIGTERM', interrupt); process.removeListener('SIGINT', interrupt) }
      const prior = readFileSync(path.join(directory, 'actual-outage-http.jsonl'), 'utf8').trim().split('\n').map(line => record(JSON.parse(line)))
      for (const observed of prior) { assert.equal(observed.event, 'actual_owned_https_503'); assert.equal(observed.candidate, candidate); assert.equal(observed.databaseFingerprint, cohort.databaseFingerprint); assert.equal(observed.cohortSha256, cohortSha256); assert.equal(observed.status, 503) }
      assert.ok(requests > 0 || prior.length > 0, 'ACTUAL_LOOPBACK_SDK_OUTAGE_REQUEST_REQUIRED')
      if (!existsSync(transportFile)) writePrivate(transportFile, { schema: 'ue.actual-original-outage.v1', candidate, databaseFingerprint: cohort.databaseFingerprint, cohortSha256, requests: prior.length, tlsVerified: true,
        transport: 'owned_loopback_https_503', providerQualified: false, clockOrRetryOverride: false })
    } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); closeSync(transportJournal) }
    }
    const transport = record(privateJson(transportFile)); assert.equal(transport.candidate, candidate); assert.equal(transport.databaseFingerprint, cohort.databaseFingerprint); assert.equal(transport.cohortSha256, cohortSha256); assert.ok(Number(transport.requests) > 0); assert.equal(transport.providerQualified, false); assert.equal(transport.tlsVerified, true); assert.equal(transport.transport, 'owned_loopback_https_503')
    const final = await originalRows(host.db, cohort)
    const { readRetainedProducerLineage } = require('./producer-lineage-contract') as typeof import('./producer-lineage-contract')
    await readRetainedProducerLineage(host.db)
    for (const profile of profiles) {
      const inputs: Record<string, unknown> = {}
      for (const slot of slots) {
        const intent = cohort.intents.find(i => i.viewportProfile === profile && i.slot === slot)!, row = final.find(r => r.claimId === intent.claimId)!
        assert.equal(row.status, 'quarantined'); assert.equal(row.failure_code, 'PROVIDER_OBJECT_UNAVAILABLE_RETRY_EXHAUSTED'); assert.equal(row.attempts, 12); assert.equal(row.generations, 0)
        const producerEvidencePath = path.join(directory, profile + '-' + slot + '.producer.json'), produced = record(privateJson(producerEvidencePath))
        assert.equal(produced.decisionId, row.decisionId); assert.equal(produced.digest, row.digest); assert.deepEqual(produced.envelope, row.envelope)
        await host.db.query('BEGIN READ ONLY')
        try {
          const [retained] = (await host.db.query(`SELECT encode(sha256(convert_to(to_jsonb(c)::text,'UTF8')),'hex') AS claim_sha,a.content_hash AS audit_sha
            FROM claims c JOIN audit_logs a ON a.organization_id=c.organization_id AND a.resource_type='claims' AND a.resource_id=c.claim_id::text
              AND a.id=$3::uuid WHERE c.organization_id=$1::uuid AND c.claim_id=$2::uuid`, [row.organizationId, row.claimId, produced.producerAuditId])).rows
          assert.ok(retained); assert.equal(retained.claim_sha, produced.claimSha256); assert.equal(retained.audit_sha, produced.producerAuditSha256)
        } finally { await host.db.query('ROLLBACK') }
        inputs[slot] = { decisionId: row.decisionId, producerAuditId: produced.producerAuditId, producerEvidencePath }
      }
      const file = path.join(directory, profile + '.producer-input.json')
      if (existsSync(file)) assert.deepEqual(privateJson(file), inputs)
      else writePrivate(file, inputs)
    }
    sourceUnchanged(cohort)
    assertCommit()
    process.stdout.write('Actual original producer and unchanged twelve-attempt lineage verified; provider qualification remains separate.\n')
  } finally { await host.db.end() }
}
main().catch(() => { process.stderr.write('Owned retained producer materialization refused or incomplete; preserved progress is not qualification.\n'); process.exitCode = 1 })
