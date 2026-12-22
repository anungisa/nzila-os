/** One real national workload in a fresh native clone. Invoked only by the closed hosted programme. */
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import { sql } from 'drizzle-orm'
import type { RLSTx } from '../../lib/db/with-rls-context'
import { seedDeclaredCanonicalActor } from '../../db/__tests__/native-declared-actor'
import { closeNativeCanonicalSessions, installNativeBusinessContext, installNativeCloneEnvironment,
  openNativeCanonicalClone, withNativeCanonicalActor } from '../runtime/native-canonical-fixture'
import { buildSyntheticDataset, NATIONAL_PROFILE, summarizeDataset } from '../provisioning/synthetic-dataset'
import { provisionSyntheticInstitution, type ProvisioningContexts } from '../provisioning/provision-synthetic-institution'
import { nextRawOutputInspector } from './next-raw-output-inspector'
import { readPrivateWorkloadJson, runEnterpriseLoadCommand, type Context } from './enterprise-load-cli'
import { ENTERPRISE_LOAD_PROFILES } from './enterprise-load-profiles'
import { assertCurrentSourceCommitments, type V2Plan } from './source'
import { assertCanonicalCurrentWitness, issueCanonicalFreshCurrentWitness } from '../../../../tooling/scripts/lib/union-eyes-current-admission-source'
import { measureNextBuild, prepareQualifiedServedBuild } from '../../../../tooling/scripts/lib/ue-served-runtime-admission.mjs'
import { enterpriseQualificationAdmission, ENTERPRISE_QUALIFICATION_PROFILES, ENTERPRISE_QUALIFICATION_SCHEMA,
  verifyEnterpriseProfileReceipt } from '../../../../tooling/scripts/lib/ue-enterprise-load-contract.mjs'

const app = path.resolve(fileURLToPath(new URL('../../', import.meta.url))), root = path.resolve(app, '../..')
const require = createRequire(import.meta.url), hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
const git = (...args: string[]) => execFileSync('git', ['--no-optional-locks', ...args], { cwd: root, encoding: 'utf8', timeout: 30000 }).trim()
interface QualificationContext { candidate: string; profile: string; templateUrl: string; environment: NodeJS.ProcessEnv; output: string }
async function waitFor<T>(operation: () => Promise<T>, timeout: number): Promise<T> {
  const end = Date.now() + timeout
  for (;;) { try { return await operation() } catch (error) { if (Date.now() >= end) throw error }; await new Promise(resolve => setTimeout(resolve, 250)) }
}
function actualProcess(pid: number, port: number) {
  const directory = '/proc/' + pid, executable = realpathSync(directory + '/exe')
  assert.equal(executable, realpathSync(process.execPath)); assert.equal(realpathSync(directory + '/cwd'), realpathSync(app))
  const fields = readFileSync(directory + '/stat', 'utf8'), stat = fields.slice(fields.lastIndexOf(')') + 2).trim().split(/\s+/)
  assert.equal(Number(stat[1]), process.pid); assert.equal(Number(stat[2]), process.pid)
  const command = readFileSync(directory + '/cmdline').toString().split('\0').filter(Boolean)
  assert.ok(JSON.stringify(command) === JSON.stringify([process.execPath, require.resolve('next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', String(port)]) ||
    command.length === 1 && /^next-server \(v[0-9.]+\)$/.test(command[0]))
  const uid = /^Uid:\s+(\d+)/m.exec(readFileSync(directory + '/status', 'utf8')); assert.equal(Number(uid?.[1]), process.getuid?.())
  const sockets = new Set(readdirSync(directory + '/fd').flatMap(fd => {
    try { const match = /^socket:\[(\d+)\]$/.exec(readlinkSync(directory + '/fd/' + fd)); return match ? [match[1]] : [] }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error }
  }))
  const listeners = readFileSync(directory + '/net/tcp', 'utf8').trim().split('\n').slice(1).map(row => row.trim().split(/\s+/))
    .filter(row => row[3] === '0A' && sockets.has(row[9]) && parseInt(row[1].split(':')[1], 16) === port)
  assert.equal(listeners.length, 1); assert.equal(listeners[0][1].split(':')[0], '0100007F')
  return { pid, ppid: Number(stat[1]), pgrp: Number(stat[2]), startTicks: stat[19], socketOwnerVerified: true,
    commandSha256: hash(JSON.stringify(command)), executableSha256: hash(readFileSync(executable)) }
}
async function provision(clone: Awaited<ReturnType<typeof openNativeCanonicalClone>>, seed: string) {
  const dataset = buildSyntheticDataset(seed, NATIONAL_PROFILE), operatorUserId = 'synthetic-provisioner-' + dataset.tag
  const pool = new pg.Pool({ connectionString: clone.operatorUrl, max: 4 }), operator = new pg.Client({ connectionString: clone.operatorUrl })
  await operator.connect()
  const inRole = async <T>(role: 'union_eyes_runtime' | 'union_eyes_system', organizationId: string | null,
    work: (tx: RLSTx) => Promise<T>, binding?: Parameters<typeof installNativeBusinessContext>[1]): Promise<T> => {
    const client = await pool.connect()
    try { return await drizzle(client).transaction(async tx => {
      await tx.execute(sql.raw('SET LOCAL ROLE ' + role))
      await tx.execute(sql`SELECT set_config('app.current_org_id', ${organizationId ?? ''}, true), set_config('app.current_user_id', ${organizationId ? operatorUserId : ''}, true)`)
      if (binding) await installNativeBusinessContext(statement => tx.execute(statement), binding)
      const execute = tx.execute.bind(tx)
      ;(tx as unknown as { execute: unknown }).execute = async (query: never) => (await execute(query)).rows
      return work(tx as unknown as RLSTx)
    }) } finally { client.release() }
  }
  const contexts: ProvisioningContexts = { platform: work => inRole('union_eyes_system', null, work),
    tenant: (id, work) => withNativeCanonicalActor(operatorUserId, id, binding => inRole('union_eyes_runtime', id, work, binding)) }
  try {
    const report = await provisionSyntheticInstitution(contexts, dataset, { operatorUserId, runtimeMode: 'disposable-clone',
      beforeTenantPhase: async ids => { for (const id of ids) await seedDeclaredCanonicalActor(operator, operatorUserId, id, 'admin') } })
    return { summary: summarizeDataset(dataset), organizations: report.organizations.flatMap(item => item.created).length,
      inserted: report.rows.reduce((n, row) => ({ members: n.members + row.inserted.members, cases: n.cases + row.inserted.cases }), { members: 0, cases: 0 }) }
  } finally { await operator.end(); await pool.end(); await closeNativeCanonicalSessions() }
}
export async function qualifyEnterpriseProfile(file: string) {
  const config = readPrivateWorkloadJson<QualificationContext>(file)
  const candidate = enterpriseQualificationAdmission(process.env, process.platform, git('rev-parse', 'HEAD'), !git('status', '--porcelain', '--untracked-files=all'))
  assert.equal(config.candidate, candidate)
  const definition = ENTERPRISE_QUALIFICATION_PROFILES.find(item => item.id === config.profile)
  const selected = ENTERPRISE_LOAD_PROFILES.find(item => item.id === config.profile)
  assert.ok(definition && selected); for (const key of ['id', 'concurrency', 'rampSeconds', 'steadySeconds'] as const) assert.equal(selected[key], definition[key])
  const state = config.environment.UE_RUNTIME_STATE_DIR!
  assert.equal(state, path.join(root, '.ue-runtime/runs', config.profile))
  assert.equal(config.output, path.join(root, 'artifacts/ue-enterprise-load', config.profile))
  const stateStat = lstatSync(state); assert.ok(stateStat.isDirectory() && !stateStat.isSymbolicLink() && !(stateStat.mode & 0o077)); assert.equal(realpathSync(state), state)
  assert.equal(config.environment.PLAYWRIGHT_TEST_AUTH, 'false'); assert.equal(config.environment.UE_ENVIRONMENT, 'local')
  assert.equal(config.environment.NODE_ENV, 'production'); assert.equal(config.environment.READY_REQUIRE_FIELD_ENCRYPTION, 'true')
  const template = new URL(config.templateUrl)
  assert.equal(template.protocol, 'postgresql:'); assert.equal(template.hostname, '127.0.0.1'); assert.equal(template.pathname, '/ue_v2_clean_runtime')
  assert.equal(template.username, 'uev2admin'); assert.ok(template.password && !template.search && !template.hash)
  assert.equal(template.port, String(55550 + ENTERPRISE_QUALIFICATION_PROFILES.indexOf(definition)))
  const planFile = path.join(root, 'docs/union-eyes/bootstrap-v2/UE_CANONICAL_SCHEMA_V2_SOURCE_PLAN.json'), planBytes = readFileSync(planFile), plan = JSON.parse(planBytes.toString()) as V2Plan
  assertCurrentSourceCommitments(plan)
  const clone = await openNativeCanonicalClone(config.templateUrl), restore = installNativeCloneEnvironment(clone)
  const credentials = new Set<string>(), dynamic = new Set<string>()
  for (const value of Object.values({ ...config.environment, ...clone })) if (typeof value === 'string') {
    if (/^(postgres(?:ql)?:|redis:)/.test(value)) { credentials.add(value); const password = new URL(value).password; if (password) credentials.add(decodeURIComponent(password)) }
  }
  for (const key of ['AUTH_SECRET', 'AUTH_MFA_ENCRYPTION_KEY', 'VOTING_SECRET', 'NAR_SIGNING_SECRET', 'EVIDENCE_SEAL_KEY', 'IDENTITY_HEADER']) if (config.environment[key]) credentials.add(config.environment[key]!)
  const confidentialMarkers = { caseDescription: 'ue-owned-case-description-' + randomUUID(), caseNote: 'ue-owned-case-note-' + randomUUID() }
  const raw: { channel: 'stdout' | 'stderr'; bytes: Buffer }[] = []; let rawBytes = 0, overflow = false, closed = false
  let child: ReturnType<typeof spawn> | undefined, completion: Promise<void> | undefined
  let disposed = false
  const receipt: Record<string, unknown> = { schema: ENTERPRISE_QUALIFICATION_SCHEMA, candidate, profile: definition, launcherPid: process.pid,
    acceptanceClaim: false, sloApproval: 'UNVERIFIED_PROPOSED_THRESHOLDS_UNCHANGED', measurementCompleted: false, cloneDisposed: false,
    programmeSourceSha256: hash(readFileSync(fileURLToPath(import.meta.url))), profileSourceSha256: hash(readFileSync(path.join(app, 'scripts/bootstrap-v2/enterprise-load-profiles.ts'))),
    planFileSha256: hash(planBytes), sourcePlanDigest: hash(JSON.stringify(plan)), limitations: ['Known actual fixture credentials, issued response cookies and two synthetic request markers only; no exhaustive provider/residency log assertion.', 'Targets remain proposed; this programme cannot approve an SLO or accept Step 2.'] }
  receipt.runtimeMutableBuildPaths = ['cache/**', 'diagnostics/**', 'trace']
  let failure: unknown
  try {
    receipt.dataset = await provision(clone, 'ue-sec08-national-v1')
    const prepared = await prepareQualifiedServedBuild({ stateDirectory: state, sourceSha: candidate, engineeringDirectory: path.join(root, 'artifacts/ue-v2-next-ci'), operatorUrl: clone.operatorUrl })
    receipt.sourceSnapshotDigest = prepared.runtimeArtifact.sourceSnapshotDigest; receipt.buildArtifactDigest = prepared.runtimeArtifact.buildArtifactDigest
    receipt.buildBefore = measureNextBuild(path.join(app, '.next'))
    const environment: NodeJS.ProcessEnv = { ...config.environment, DATABASE_URL: clone.runtimeUrl, SYSTEM_DATABASE_URL: clone.systemUrl,
      AUTH_DATABASE_URL: clone.authUrl, AUTH_SYSTEM_DATABASE_URL: clone.authSystemUrl, UE_DECISION_PROOF_RECOVERY_ENABLED: 'false',
      GITHUB_SHA: candidate, VERCEL_GIT_COMMIT_SHA: candidate, ARTIFACT_ID: 'ue-next-' + prepared.runtimeArtifact.buildArtifactDigest,
      RELEASE_ID: 'ue-owned-' + prepared.runtimeArtifact.executionId }
    for (const dotenv of ['.env', '.env.local', '.env.production', '.env.production.local']) assert.ok(!existsSync(path.join(app, dotenv)))
    const home = path.join(state, 'enterprise-child-home'); mkdirSync(home, { mode: 0o700 })
    const origin = environment.NEXT_PUBLIC_APP_URL!, url = new URL(origin), port = Number(url.port)
    assert.equal(origin, 'http://127.0.0.1:' + (3020 + ENTERPRISE_QUALIFICATION_PROFILES.indexOf(definition)))
    child = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', String(port)],
      { cwd: app, env: { PATH: process.env.PATH, ...environment, HOME: home, XDG_CONFIG_HOME: home }, stdio: ['ignore', 'pipe', 'pipe'] })
    const ownedChild = child
    completion = new Promise<void>(resolve => { ownedChild.once('error', error => { failure ??= error }); ownedChild.once('close', () => { closed = true; resolve() }) })
    for (const channel of ['stdout', 'stderr'] as const) ownedChild[channel]!.on('data', (bytes: Buffer) => {
      rawBytes += bytes.length
      if (rawBytes <= 64 * 1024 * 1024) raw.push({ channel, bytes: Buffer.from(bytes) })
      else { overflow = true; ownedChild.kill('SIGTERM') }
    })
    assert.ok(ownedChild.pid)
    const launchStat = readFileSync('/proc/' + ownedChild.pid + '/stat', 'utf8')
    const launchFields = launchStat.slice(launchStat.lastIndexOf(')') + 2).trim().split(/\s+/)
    assert.equal(Number(launchFields[1]), process.pid); assert.equal(Number(launchFields[2]), process.pid)
    writeFileSync(path.join(state, 'enterprise-next-process.json'), JSON.stringify({ candidate, pid: ownedChild.pid, launcherPid: process.pid,
      startTicks: launchFields[19], executable: realpathSync(process.execPath), port }), { flag: 'wx', mode: 0o600 })
    await waitFor(async () => { assert.equal(ownedChild.exitCode, null); const response = await fetch(new URL('/api/ready', origin), { signal: AbortSignal.timeout(10000) });
      const body = await response.json(); assert.ok(response.ok && body.checks?.fieldEncryption === 'ok') }, 480000)
    const version = async () => { const response = await fetch(new URL('/api/version', origin), { signal: AbortSignal.timeout(10000) }); assert.ok(response.ok);
      const body = await response.json(); assert.equal(body.gitSha, candidate); assert.equal(body.artifactId, 'ue-next-' + prepared.runtimeArtifact.buildArtifactDigest); return body }
    await version()
    const observeNative = async () => {
      const client = new pg.Client({ connectionString: clone.operatorUrl }); await client.connect()
      try { await client.query('BEGIN'); const witness = await issueCanonicalFreshCurrentWitness(plan, client, 'OWNED_NATIVE_QA'); assertCanonicalCurrentWitness(witness, plan)
        const { transactionId: _transactionId, ...target } = witness.target
        const observation = { mode: witness.mode, target, phaseDigest: witness.phaseDigest, sourcePlanDigest: witness.sourcePlanDigest,
          sourceInputsDigest: witness.sourceInputsDigest, geometryProfileDigest: witness.geometryProfileDigest }
        await client.query('COMMIT'); return observation
      } catch (error) { await client.query('ROLLBACK'); throw error } finally { await client.end() }
    }
    const before = { native: await observeNative(), process: actualProcess(ownedChild.pid!, port) }
    const context: Context = { origin, nextPid: ownedChild.pid!, ownedCloneUrl: clone.operatorUrl, runtimeUrl: clone.runtimeUrl, authUrl: clone.authUrl,
      confirmDatabase: new URL(clone.operatorUrl).pathname.slice(1), seed: 'ue-sec08-national-v1', profile: selected.id,
      mfaEncryptionKey: environment.AUTH_MFA_ENCRYPTION_KEY!, confidentialMarkers,
      sourceProvenance: { candidateSha: candidate, sourceSnapshotDigest: prepared.runtimeArtifact.sourceSnapshotDigest, sourcePlanDigest: hash(JSON.stringify(plan)) } }
    const contextFile = path.join(state, 'enterprise-context.json'), stateFile = path.join(state, 'enterprise-private-state.json'), reportFile = config.output + '.measurement.json'
    writeFileSync(contextFile, JSON.stringify(context), { flag: 'wx', mode: 0o600 })
    await runEnterpriseLoadCommand(['prepare', '--context-file', contextFile, '--state-file', stateFile])
    const secrets = readPrivateWorkloadJson<{ password: string; mfaSecret: string }>(stateFile); credentials.add(secrets.password); credentials.add(secrets.mfaSecret)
    const result = await runEnterpriseLoadCommand(['run', '--context-file', contextFile, '--state-file', stateFile, '--report-file', reportFile], {
      credential: value => { dynamic.add(value); credentials.add(value); const cookie = value.split(';')[0], at = cookie.indexOf('='); if (at >= 0 && cookie.slice(at + 1)) { dynamic.add(cookie.slice(at + 1)); credentials.add(cookie.slice(at + 1)) } },
      beforeEvidence: json => { for (const secret of [...credentials, ...Object.values(confidentialMarkers)]) assert.ok(!json.includes(secret), 'PRIVATE_VALUE_IN_MEASURED_EVIDENCE') },
    })
    const measurementBytes = readFileSync(reportFile), measured = JSON.parse(measurementBytes.toString())
    for (const secret of [...credentials, ...Object.values(confidentialMarkers)]) assert.ok(!measurementBytes.includes(Buffer.from(secret)), 'PRIVATE_VALUE_IN_MEASURED_EVIDENCE')
    await version()
    receipt.native = { before: before.native, after: await observeNative() }; receipt.process = { before: before.process, after: actualProcess(ownedChild.pid!, port) }
    receipt.buildAfter = measureNextBuild(path.join(app, '.next'))
    Object.assign(receipt, { measurementCompleted: true, reportSha256: hash(measurementBytes), actualSeconds: measured.actualSeconds,
      canonicalPrincipals: measured.canonicalPrincipals, maxObservedActiveUsers: measured.maxObservedActiveUsers,
      engineeringTargetsMet: result.status === 'MEASURED_ENGINEERING_TARGETS_MET' && measured.assessment.passed === true })
  } catch (error) { failure = error }
  finally {
    if (child && !closed) {
      child.kill('SIGTERM'); const timer = setTimeout(() => child?.kill('SIGKILL'), 10000)
      try { await completion } catch (error) { failure ??= error } finally { clearTimeout(timer) }
    }
    receipt.processExited = closed
    const inspector = nextRawOutputInspector([...credentials], Object.values(confidentialMarkers))
    for (const chunk of raw) inspector.observe(chunk.channel, chunk.bytes)
    receipt.rawLogs = { ...inspector.evidence(), schema: 'ue.actual-pre-redaction-stream-inspection.v1', pid: child?.pid ?? null, closed, overflow,
      observedBeforeAnyPersistence: true, rawValuesPersisted: false, dynamicCredentialValues: dynamic.size }
    if (inspector.hasMatches() || overflow || !closed) failure ??= Error('RAW_LOG_INSPECTION_FAILED')
    for (const chunk of raw) chunk.bytes.fill(0); raw.length = 0
    try { assert.ok(!child || closed, 'ACTUAL_NEXT_CLOSE_REQUIRED_BEFORE_CLONE_DISPOSAL'); await closeNativeCanonicalSessions(); const auth = await import('../../../../packages/db/src/auth-client'); await auth.closeAuthClients(); await clone.dispose(); disposed = true }
    catch (error) { failure ??= error } finally { restore() }
    receipt.cloneDisposed = disposed
  }
  try { verifyEnterpriseProfileReceipt(receipt, { candidate, profile: selected.id }); assert.ok(!failure) }
  catch (error) { failure ??= error }
  receipt.status = failure ? 'FAIL' : 'ENGINEERING_TARGETS_MET_ACCEPTANCE_UNPROVEN'
  writeFileSync(config.output + '.receipt.json', JSON.stringify(receipt, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
  assertCurrentSourceCommitments(plan); assert.ok(readFileSync(planFile).equals(planBytes)); assert.equal(git('rev-parse', 'HEAD'), candidate); assert.equal(git('status', '--porcelain', '--untracked-files=all'), '')
  if (failure) throw Error('ENTERPRISE_PROFILE_NOT_QUALIFIED_PRIVATE_PROGRESS_RETAINED')
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assert.equal(process.argv.length, 3)
  qualifyEnterpriseProfile(path.resolve(process.argv[2])).then(() => process.exit(0)).catch(() => { console.error('ENTERPRISE_PROFILE_INCOMPLETE_NO_ACCEPTANCE_CLAIM'); process.exit(1) })
}
