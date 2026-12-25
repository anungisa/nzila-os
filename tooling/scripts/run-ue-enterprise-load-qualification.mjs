/** Sequential real SEC08 profiles, each with its own current-source PG16,
 * Redis, vault, national clone and Next process. No private runtime logs or
 * credential handoffs are copied into the public artifact set. */
import assert from 'node:assert/strict'
import {requirePrivateC01Environment} from './lib/ue-c01-private-run.mjs'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { deriveRuntimeCredentials } from './lib/ue-runtime-canonical-auth.mjs'
import { DEPLOYED_DATABASE, enterpriseQualificationAdmission, ENTERPRISE_QUALIFICATION_PROFILES, verifyEnterpriseProfileReceipt } from './lib/ue-enterprise-load-contract.mjs'

const self = fileURLToPath(import.meta.url), root = fileURLToPath(new URL('../../', import.meta.url)), app = path.join(root, 'apps/union-eyes')
const output = path.join(root, 'artifacts/ue-enterprise-load'), stateRoot = path.join(root, '.ue-runtime')
const require = createRequire(import.meta.url)
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const run = (binary, args, options = {}) => execFileSync(binary, args, { cwd: root, timeout: 120000, stdio: ['ignore', 'pipe', 'pipe'], ...options })?.toString().trim() ?? ''
const git = (...args) => run('git', ['--no-optional-locks', ...args])
const baseEnv = () => ({ ...process.env, TSX_TSCONFIG_PATH: path.join(app, 'tsconfig.json') })
const argsFor = (profile, index, command) => [path.join(root, 'tooling/scripts/ue-runtime-up.mjs'), command, '--canonical-current', '--fresh',
  '--postgres-version', '16', '--runtime-id', profile.id, '--port-db', String(55550 + index), '--port-app', String(3020 + index), '--prod', '--redis', '--port-redis', String(56550 + index), '--postgres-cpus', String(DEPLOYED_DATABASE.cpus), '--postgres-max-connections', String(DEPLOYED_DATABASE.maxConnections)]
const write = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
async function launch(binary, args, env, timeoutMs, detached = false) {
  const child = spawn(binary, args, { cwd: root, env, detached, stdio: ['ignore', 'pipe', 'pipe'] })
  let startTicks
  // These auxiliary streams are deliberately never persisted; the actual
  // Next streams have the profile's closed common pre-redaction inspection.
  let bytes = 0, timedOut = false, closed = false
  for (const channel of ['stdout', 'stderr']) child[channel].on('data', value => { bytes += value.length; if (bytes > 16 * 1024 * 1024) stop('SIGTERM') })
  const stop = signal => {
    if (closed || child.exitCode !== null || child.signalCode !== null) return
    try {
      const actual = processIdentity(child.pid)
      assert.equal(actual.startTicks, startTicks); assert.equal(realpathSync('/proc/' + child.pid + '/exe'), realpathSync(process.execPath))
      if (detached) { assert.equal(actual.pgrp, child.pid); process.kill(-child.pid, signal) } else child.kill(signal)
    } catch (error) { if (error.code !== 'ESRCH' && error.code !== 'ENOENT') throw error }
  }
  const timer = setTimeout(() => { timedOut = true; stop('SIGTERM') }, timeoutMs)
  const killTimer = setTimeout(() => { timedOut = true; stop('SIGKILL') }, timeoutMs + 15000)
  const completion = new Promise((resolve, reject) => { child.once('error', reject); child.once('close', (code, signal) => {
    closed = true
    clearTimeout(timer); clearTimeout(killTimer)
    if (code === 0 && !signal && !timedOut && bytes <= 16 * 1024 * 1024) resolve(); else reject(Error('OWNED_ENTERPRISE_SUBPROGRAMME_INCOMPLETE'))
  }) }); completion.catch(() => {})
  try {
    await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject) })
    startTicks = processIdentity(child.pid).startTicks
  } catch (error) {
    // This exact ChildProcess is still ours before an identity lease exists.
    // Never leave it behind merely because /proc admission failed.
    child.kill('SIGKILL'); try { await completion } catch { /* Original admission error is authoritative. */ }
    throw error
  }
  return { child, completion, stop }
}
/** Reads an identity only. Process 1 is part of every scan of the machine; whoever sends a signal checks its own target. */
function processIdentity(pid) {
  assert.ok(Number.isInteger(pid) && pid > 0)
  const stat = readFileSync('/proc/' + pid + '/stat', 'utf8'), fields = stat.slice(stat.lastIndexOf(')') + 2).trim().split(/\s+/)
  return { ppid: Number(fields[1]), pgrp: Number(fields[2]), startTicks: fields[19] }
}
export function assertEmptyProcessGroup(launcherPid) {
  assert.ok(Number.isInteger(launcherPid) && launcherPid > 1)
  for (const name of readdirSync('/proc').filter(name => /^\d+$/.test(name))) {
    try { assert.notEqual(processIdentity(Number(name)).pgrp, launcherPid, 'OWNED_GROUP_MEMBER_STILL_LIVE_DATABASE_PRESERVED') }
    catch (error) { if (error.code !== 'ENOENT' && error.code !== 'ESRCH') throw error }
  }
}
/** Which check refused, and what is still running in the group: program names only, never arguments, paths or messages. */
export function processCleanupRefusal(error, launcherPid) {
  const members = []
  for (const name of readdirSync('/proc').filter(name => /^\d+$/.test(name))) {
    try {
      if (processIdentity(Number(name)).pgrp !== launcherPid) continue
      const stat = readFileSync('/proc/' + name + '/stat', 'utf8'), end = stat.lastIndexOf(')')
      const program = stat.slice(stat.indexOf('(') + 1, end)
      members.push({ program: /^[A-Za-z0-9 ._()/:-]{1,32}$/.test(program) ? program : 'UNPRINTABLE', state: stat.slice(end + 2, end + 3) })
    } catch (failure) { if (failure.code !== 'ENOENT' && failure.code !== 'ESRCH') throw failure }
  }
  const line = /run-ue-enterprise-load-qualification\.mjs:(\d+)/.exec(String(error?.stack))?.[1]
  return { code: /^[A-Z_]{2,40}$/.test(String(error?.code)) ? error.code : 'UNKNOWN', sourceLine: line ? Number(line) : null, members: members.slice(0, 20) }
}
async function stopRecordedNext(state, candidate, launcherPid) {
  const file = path.join(state, 'enterprise-next-process.json')
  if (!existsSync(file)) return waitFor(() => assertEmptyProcessGroup(launcherPid), 5000)
  const stat = lstatSync(file); assert.ok(stat.isFile() && !stat.isSymbolicLink() && !(stat.mode & 0o077)); assert.equal(stat.uid, process.getuid())
  assert.equal(realpathSync(file), file)
  const record = JSON.parse(readFileSync(file)); assert.ok(Array.isArray(record.processes) && record.processes.length); assert.equal(record.candidate, candidate); assert.equal(record.launcherPid, launcherPid)
  assert.equal(record.executable, realpathSync(process.execPath)); for (const item of record.processes) assert.ok(Number.isInteger(item.pid) && item.pid > 1)
  const alive = item => {
    try { const actual = processIdentity(item.pid); assert.equal(actual.startTicks, item.startTicks); assert.equal(actual.pgrp, launcherPid)
      assert.equal(realpathSync('/proc/' + item.pid + '/exe'), record.executable); assert.equal(realpathSync('/proc/' + item.pid + '/cwd'), realpathSync(app))
      const command = readFileSync('/proc/' + item.pid + '/cmdline').toString().split('\0').filter(Boolean)
      if (item.kind === 'ingress') assert.deepEqual(command.slice(0, 3), [process.execPath, path.join(root, 'tooling/scripts/lib/ue-load-ingress.mjs'), String(item.port)])
      else assert.ok(command.length === 1 && /^next-server \(v[0-9.]+\)$/.test(command[0]) ||
        JSON.stringify(command) === JSON.stringify([process.execPath, require.resolve('next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', String(item.port)]))
      return true
    } catch (error) { if (error.code === 'ENOENT' || error.code === 'ESRCH') return false; throw error }
  }
  const living = () => record.processes.filter(alive)
  for (const item of living()) process.kill(item.pid, 'SIGTERM')
  try { await waitFor(() => { assert.equal(living().length, 0) }, 10000) }
  catch { for (const item of living()) process.kill(item.pid, 'SIGKILL'); await waitFor(() => { assert.equal(living().length, 0) }, 5000) }
  await waitFor(() => assertEmptyProcessGroup(launcherPid), 5000)
}
async function waitFor(operation, timeoutMs) {
  const end = Date.now() + timeoutMs
  for (;;) { try { return operation() } catch (error) { if (Date.now() >= end) throw error }; await new Promise(resolve => setTimeout(resolve, 250)) }
}
export async function runEnterpriseQualification() {
  requirePrivateC01Environment(process.env)
  const candidate = enterpriseQualificationAdmission(process.env, process.platform, git('rev-parse', 'HEAD'), !git('status', '--porcelain', '--untracked-files=all'))
  assert.ok(!existsSync(output), 'New enterprise public evidence namespace required')
  assert.equal(realpathSync(root), root.replace(/\/$/, '')); mkdirSync(output, { mode: 0o700 })
  const results = []
  for (const [index, profile] of ENTERPRISE_QUALIFICATION_PROFILES.entries()) {
    const state = path.join(stateRoot, 'runs', profile.id), result = { profile: profile.id, status: 'FAIL', acceptanceClaim: false }
    let vault, workload, attempted = false
    try {
      assert.ok(!existsSync(state), 'New profile runtime namespace required')
      for (const prefix of ['pg', 'redis']) assert.equal(run('docker', ['ps', '-aq', '--filter', 'name=^/ue-runtime-' + prefix + '-' + profile.id + '$']), '')
      writeFileSync(path.join(output, profile.id + '.capacity.json'), run(process.execPath, [path.join(root, 'tooling/scripts/prepare-ue-hosted-capacity.mjs'), '--apply'], { timeout: 420000 }) + '\n', { flag: 'wx', mode: 0o600 })
      attempted = true
      run(process.execPath, ['--import', 'tsx', ...argsFor(profile, index, 'db')], { env: baseEnv(), timeout: 35 * 60000 })
      const stateStat = lstatSync(state); assert.ok(stateStat.isDirectory() && !stateStat.isSymbolicLink() && !(stateStat.mode & 0o077)); assert.equal(realpathSync(state), state)
      vault = await launch(process.execPath, ['--import', 'tsx', path.join(root, 'tooling/scripts/ue-local-vault-fixture-server.mjs'), state], baseEnv(), 90 * 60000)
      await waitFor(() => { assert.equal(vault.child.exitCode, null); return JSON.parse(readFileSync(path.join(state, 'runtime-vault.json'))) }, 30000)
      writeFileSync(path.join(state, 'local-vault.pid'), String(vault.child.pid), { flag: 'wx', mode: 0o600 })
      const environment = JSON.parse(run(process.execPath, ['--import', 'tsx', ...argsFor(profile, index, 'env')], { env: baseEnv() }))
      const privateState = JSON.parse(readFileSync(path.join(stateRoot, 'secrets.json'))), credentials = deriveRuntimeCredentials(privateState.db)
      const template = new URL(environment.DATABASE_URL); template.username = credentials.operator.role; template.password = credentials.operator.password
      const capture = side => run(process.execPath, ['--import', 'tsx', path.join(root, 'tooling/scripts/capture-ue-native-admission.mts'), '--runtime-id', profile.id,
        '--out', path.join(output, profile.id + '.template-' + side + '.json')], { env: { ...baseEnv(), UE_NATIVE_TEMPLATE_URL: template.toString() }, timeout: 180000 })
      capture('before')
      const config = path.join(state, 'enterprise-profile-context.json')
      const databaseCpus = Number(run('docker', ['inspect', '--format', '{{.HostConfig.NanoCpus}}', 'ue-runtime-pg-' + profile.id])) / 1e9
      write(config, { candidate, profile: profile.id, templateUrl: template.toString(), environment, databaseCpus, output: path.join(output, profile.id) })
      workload = await launch(process.execPath, ['--import', 'tsx', path.join(app, 'scripts/bootstrap-v2/enterprise-load-qualification.ts'), config], baseEnv(), 65 * 60000, true)
      let failed = false
      try { await workload.completion } catch { failed = true }
      await stopRecordedNext(state, candidate, workload.child.pid)
      capture('after')
      const receiptFile = path.join(output, profile.id + '.receipt.json'), receiptBytes = readFileSync(receiptFile), receipt = JSON.parse(receiptBytes)
      verifyEnterpriseProfileReceipt(receipt, { candidate, profile: profile.id }); assert.equal(failed, false)
      Object.assign(result, { status: 'ENGINEERING_TARGETS_MET_ACCEPTANCE_UNPROVEN', receiptSha256: hash(receiptBytes) })
    } catch {
      // Never place an underlying provider/SQL exception or private context in evidence.
      result.reason = 'ACTUAL_PROFILE_REFUSED_FAILED_OR_INCOMPLETE_PRIVATE_PROGRESS_RETAINED'
    } finally {
      let processCleanup = true
      if (workload) try { workload.stop('SIGKILL'); await stopRecordedNext(state, candidate, workload.child.pid) }
      catch (error) { processCleanup = false; result.status = 'FAIL'; result.ownedRuntimeCleanup = 'PROCESS_IDENTITY_UNVERIFIED_DATABASE_PRESERVED'
        result.processCleanupRefusal = processCleanupRefusal(error, workload.child.pid) }
      if (vault) { vault.stop('SIGTERM'); try { await vault.completion } catch { /* A requested vault stop is not a workload success. */ } }
      if (attempted && processCleanup) try { run(process.execPath, ['--import', 'tsx', ...argsFor(profile, index, 'down')], { env: baseEnv(), timeout: 120000 }); result.ownedRuntimeCleanup = 'COMPLETE' }
      catch { result.status = 'FAIL'; result.ownedRuntimeCleanup = 'INCOMPLETE' }
    }
    results.push(result)
    write(path.join(output, profile.id + '.programme-result.json'), { candidate, ...result })
  }
  const complete = results.length === 3 && results.every(item => item.status === 'ENGINEERING_TARGETS_MET_ACCEPTANCE_UNPROVEN' && item.ownedRuntimeCleanup === 'COMPLETE')
  write(path.join(output, 'programme.json'), { schema: 'ue.actual-enterprise-load-programme.v1', candidate, status: complete ? 'ENGINEERING_TARGETS_MET_ACCEPTANCE_UNPROVEN' : 'FAIL',
    acceptanceClaim: false, sloApproval: 'UNVERIFIED_PROPOSED_THRESHOLDS_UNCHANGED', profiles: results,
    ci: { repository: process.env.GITHUB_REPOSITORY, runId: process.env.GITHUB_RUN_ID, runAttempt: process.env.GITHUB_RUN_ATTEMPT, job: process.env.GITHUB_JOB },
    limitation: 'Actual synthetic owned hosted measurements only; no production capacity, provider delivery, approved SLO or founder acceptance inferred.' })
  assert.equal(complete, true, 'Every unchanged enterprise profile must qualify; failures are retained, never waived')
}
if (process.argv[1] && path.resolve(process.argv[1]) === self) {
  try { assert.deepEqual(process.argv.slice(2), ['--execute']); await runEnterpriseQualification() }
  catch { console.error('ENTERPRISE_QUALIFICATION_REFUSED_OR_INCOMPLETE_NO_ACCEPTANCE_CLAIM'); process.exitCode = 1 }
}
