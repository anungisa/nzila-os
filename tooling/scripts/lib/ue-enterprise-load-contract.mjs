/** Closed additive SEC08 programme; engineering targets never establish SLO approval. */
import assert from 'node:assert/strict'

// `instances` is the deployed minimum (100 users) and maximum (500 and 1,000) replica count of infrastructure/bicep/ue-v2/main.bicep.
// `clientAddresses` is where the users sit: 100 in one building, the larger populations one address for each of the 22 branches.
export const ENTERPRISE_QUALIFICATION_PROFILES = Object.freeze([
  Object.freeze({ id: 'enterprise-100', concurrency: 100, rampSeconds: 60, steadySeconds: 600, instances: 2, clientAddresses: 1 }),
  Object.freeze({ id: 'enterprise-500', concurrency: 500, rampSeconds: 180, steadySeconds: 900, instances: 6, clientAddresses: 22 }),
  Object.freeze({ id: 'enterprise-1000', concurrency: 1000, rampSeconds: 300, steadySeconds: 900, instances: 6, clientAddresses: 22 }),
])
/** The deployed production database server: Standard_D4ds_v5 without PgBouncer. */
export const DEPLOYED_DATABASE = Object.freeze({ cpus: 4, maxConnections: 200 })
export const ENTERPRISE_QUALIFICATION_SCHEMA = 'ue.actual-enterprise-load-qualification.v2'
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
export function enterpriseQualificationAdmission(env, platform, candidate, clean) {
  assert.equal(platform, 'linux', 'Actual Linux hosted qualification required')
  for (const [key, value] of Object.entries({ GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: 'anungisa/nzila-os',
    RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_OS: 'Linux', GITHUB_JOB: 'enterprise-load-qualification',
    UE_ENTERPRISE_LOAD_EXECUTION: 'actual-national-clones-100-500-1000-v1' })) assert.equal(env[key], value, key)
  assert.match(env.UE_ENTERPRISE_EXPECTED_SOURCE_SHA ?? '', /^[a-f0-9]{40}$/)
  assert.equal(candidate, env.UE_ENTERPRISE_EXPECTED_SOURCE_SHA); assert.equal(clean, true)
  return candidate
}
export function verifyEnterpriseProfileReceipt(receipt, expected) {
  assert.equal(receipt.schema, ENTERPRISE_QUALIFICATION_SCHEMA)
  assert.equal(receipt.candidate, expected.candidate); assert.ok(/^[a-f0-9]{40}$/.test(receipt.candidate))
  const definition = ENTERPRISE_QUALIFICATION_PROFILES.find(item => item.id === expected.profile)
  assert.ok(definition); assert.deepEqual(receipt.profile, definition)
  assert.equal(receipt.acceptanceClaim, false); assert.equal(receipt.sloApproval, 'UNVERIFIED_PROPOSED_THRESHOLDS_UNCHANGED')
  for (const key of ['profileSourceSha256', 'planFileSha256', 'programmeSourceSha256', 'sourceSnapshotDigest', 'buildArtifactDigest', 'sourcePlanDigest']) assert.ok(hash(receipt[key]), key)
  // Same executable inventory rule as the existing served issuer: cache,
  // tracing and diagnostics may change, every serving byte remains bound.
  assert.deepEqual(receipt.runtimeMutableBuildPaths, ['cache/**', 'diagnostics/**', 'trace'])
  assert.equal(receipt.buildBefore.servingDigest, receipt.buildAfter.servingDigest)
  assert.equal(receipt.buildBefore.buildId, receipt.buildAfter.buildId)
  assert.equal(receipt.buildBefore.buildArtifactDigest, receipt.buildArtifactDigest)
  assert.ok(hash(receipt.buildBefore.servingDigest) && receipt.buildBefore.buildId)
  assert.deepEqual(receipt.database, DEPLOYED_DATABASE)
  assert.deepEqual(Object.keys(receipt.poolCaps).sort(), ['AUTH_DB_POOL_MAX', 'AUTH_SYSTEM_DB_POOL_MAX', 'DATABASE_POOL_SIZE', 'DB_POOL_MAX', 'SYSTEM_DB_POOL_MAX'])
  assert.ok(Object.values(receipt.poolCaps).every(value => Number.isInteger(value) && value > 0))
  const pids = receipt.processes.before.map(item => item.pid)
  assert.equal(pids.length, definition.instances, 'Every deployed instance must serve the stage'); assert.equal(new Set(pids).size, pids.length)
  for (const side of ['before', 'after']) {
    const native = receipt.native[side]
    assert.ok(/^ue_native_/.test(native.target.database) && /^\d+$/.test(native.target.databaseOid))
    assert.ok(native.target.serverVersion >= 160000 && native.target.serverVersion < 170000)
    assert.equal(native.mode, 'CANONICAL_FRESH_CURRENT'); assert.ok(hash(native.phaseDigest))
    for (const process of receipt.processes[side]) {
      assert.ok(Number.isInteger(process.pid) && process.pid > 1 && process.ppid === receipt.launcherPid)
      assert.equal(process.pgrp, receipt.launcherPid); assert.equal(process.socketOwnerVerified, true)
      assert.ok(/^\d+$/.test(process.startTicks) && hash(process.commandSha256) && hash(process.executableSha256))
    }
  }
  const stableNative = ({ phaseDigest, ...identity }) => { assert.ok(hash(phaseDigest)); return identity }
  assert.deepEqual(stableNative(receipt.native.before), stableNative(receipt.native.after)); assert.deepEqual(receipt.processes.before, receipt.processes.after)
  assert.equal(receipt.processExited, true); assert.equal(receipt.cloneDisposed, true)
  const raw = receipt.rawLogs
  assert.equal(raw.schema, 'ue.actual-pre-redaction-stream-inspection.v1')
  assert.deepEqual(raw.pids, pids); assert.equal(raw.closed, true); assert.equal(raw.overflow, false)
  assert.equal(raw.rawValuesPersisted, false); assert.equal(raw.observedBeforeAnyPersistence, true)
  assert.ok(raw.configuredValues.credentials > 0 && raw.configuredValues.confidentialPayloads >= 2)
  assert.ok(raw.dynamicCredentialValues > 0, 'Actual issued cookies required')
  assert.deepEqual(raw.matches, { credentials: 0, confidentialPayloads: 0 })
  assert.ok(raw.mergedArrivalOrder.bytes > 0 && raw.mergedArrivalOrder.chunks > 0 && hash(raw.mergedArrivalOrder.sha256))
  assert.deepEqual(raw.channels.map(item => item.channel).sort(), ['stderr', 'stdout'])
  for (const stream of raw.channels) assert.ok(stream.bytes >= 0 && stream.chunks >= 0 && hash(stream.sha256))
  assert.equal(raw.channels.reduce((n, item) => n + item.bytes, 0), raw.mergedArrivalOrder.bytes)
  assert.equal(receipt.measurementCompleted, true); assert.ok(hash(receipt.reportSha256))
  assert.ok(receipt.actualSeconds >= definition.rampSeconds + definition.steadySeconds)
  assert.equal(receipt.canonicalPrincipals, definition.concurrency)
  assert.equal(receipt.maxObservedActiveUsers, definition.concurrency)
  assert.equal(receipt.engineeringTargetsMet, true, 'Measured engineering thresholds were missed')
  return { profile: definition.id, engineeringTargetsMet: true, acceptanceClaim: false }
}
