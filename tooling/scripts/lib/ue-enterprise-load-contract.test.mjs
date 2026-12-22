/** Refusal contracts only. Synthetic receipts here are never native/load evidence. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { enterpriseQualificationAdmission, ENTERPRISE_QUALIFICATION_PROFILES, ENTERPRISE_QUALIFICATION_SCHEMA, verifyEnterpriseProfileReceipt } from './ue-enterprise-load-contract.mjs'
const sha = 'a'.repeat(40), hash = 'b'.repeat(64)
const expected = { candidate: sha, profile: 'enterprise-100' }
const environment = { GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: 'anungisa/nzila-os', RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_OS: 'Linux',
  GITHUB_JOB: 'enterprise-load-qualification', UE_ENTERPRISE_LOAD_EXECUTION: 'actual-national-clones-100-500-1000-v1', UE_ENTERPRISE_EXPECTED_SOURCE_SHA: sha }
const fixture = () => {
  const native = { mode: 'CANONICAL_FRESH_CURRENT', phaseDigest: hash, target: { database: 'ue_native_1_test_012345abcdef', databaseOid: '20000', serverVersion: 160001 } }
  const process = { pid: 22, ppid: 21, pgrp: 21, socketOwnerVerified: true, startTicks: '123456', commandSha256: hash, executableSha256: hash }
  const build = { buildArtifactDigest: hash, servingDigest: hash, buildId: 'actual-build-id-shape' }
  return { schema: ENTERPRISE_QUALIFICATION_SCHEMA, candidate: sha, profile: ENTERPRISE_QUALIFICATION_PROFILES[0], launcherPid: 21, acceptanceClaim: false,
    sloApproval: 'UNVERIFIED_PROPOSED_THRESHOLDS_UNCHANGED', profileSourceSha256: hash, planFileSha256: hash, programmeSourceSha256: hash,
    sourceSnapshotDigest: hash, buildArtifactDigest: hash, sourcePlanDigest: hash, buildBefore: build, buildAfter: structuredClone(build), runtimeMutableBuildPaths: ['cache/**', 'diagnostics/**', 'trace'],
    native: { before: native, after: structuredClone(native) }, process: { before: process, after: structuredClone(process) }, processExited: true, cloneDisposed: true,
    rawLogs: { schema: 'ue.actual-pre-redaction-stream-inspection.v1', pid: 22, closed: true, overflow: false, rawValuesPersisted: false,
      observedBeforeAnyPersistence: true, configuredValues: { credentials: 4, confidentialPayloads: 2 }, dynamicCredentialValues: 2,
      matches: { credentials: 0, confidentialPayloads: 0 }, mergedArrivalOrder: { bytes: 10, chunks: 1, sha256: hash },
      channels: [{ channel: 'stdout', bytes: 10, chunks: 1, sha256: hash }, { channel: 'stderr', bytes: 0, chunks: 0, sha256: hash }] },
    measurementCompleted: true, reportSha256: hash, actualSeconds: 660, canonicalPrincipals: 100, maxObservedActiveUsers: 100, engineeringTargetsMet: true }
}
test('closed programme admits only the exact clean anungisa hosted job', () => {
  assert.equal(enterpriseQualificationAdmission(environment, 'linux', sha, true), sha)
  for (const patch of [{ GITHUB_REPOSITORY: 'other/nzila-os' }, { GITHUB_JOB: 'v2-engineering-runtime' }, { RUNNER_ENVIRONMENT: 'self-hosted' },
    { UE_ENTERPRISE_LOAD_EXECUTION: 'skip-capacity' }, { UE_ENTERPRISE_EXPECTED_SOURCE_SHA: 'c'.repeat(40) }])
    assert.throws(() => enterpriseQualificationAdmission({ ...environment, ...patch }, 'linux', sha, true))
  assert.throws(() => enterpriseQualificationAdmission(environment, 'darwin', sha, true))
  assert.throws(() => enterpriseQualificationAdmission(environment, 'linux', sha, false))
})
test('receipt closure is engineering-only and permits independent witness transaction digests', () => {
  const receipt = fixture(); receipt.native.after.phaseDigest = 'c'.repeat(64)
  assert.deepEqual(verifyEnterpriseProfileReceipt(receipt, expected), { profile: 'enterprise-100', engineeringTargetsMet: true, acceptanceClaim: false })
})
const mutations = {
  'threshold miss': r => { r.engineeringTargetsMet = false },
  'shortened load': r => { r.actualSeconds = 659 },
  'unexecuted stage': r => { r.measurementCompleted = false },
  'missing principals': r => { r.canonicalPrincipals = 99 },
  'inactive principal': r => { r.maxObservedActiveUsers = 99 },
  'SLO waiver': r => { r.sloApproval = 'APPROVED_BY_ENGINEERING' },
  'acceptance promotion': r => { r.acceptanceClaim = true },
  'different clone': r => { r.native.after.target.databaseOid = '20001' },
  'wrong PostgreSQL': r => { r.native.before.target.serverVersion = 150000 },
  'different process': r => { r.process.after.startTicks = '123457' },
  'unowned socket': r => { r.process.before.socketOwnerVerified = false },
  'wrong process group': r => { r.process.before.pgrp = 1 },
  'build changed': r => { r.buildAfter.servingDigest = 'c'.repeat(64) },
  'executable mutable waiver': r => { r.runtimeMutableBuildPaths.push('server/**') },
  'process still live': r => { r.processExited = false },
  'clone cleanup missing': r => { r.cloneDisposed = false },
  'raw credential leak': r => { r.rawLogs.matches.credentials = 1 },
  'raw payload leak': r => { r.rawLogs.matches.confidentialPayloads = 1 },
  'no issued token inspection': r => { r.rawLogs.dynamicCredentialValues = 0 },
  'raw truncation': r => { r.rawLogs.overflow = true },
  'unclosed streams': r => { r.rawLogs.closed = false },
  'sanitized scan': r => { r.rawLogs.observedBeforeAnyPersistence = false },
  'raw log persistence': r => { r.rawLogs.rawValuesPersisted = true },
  'empty raw observation': r => { r.rawLogs.mergedArrivalOrder.bytes = 0 },
  'count mismatch': r => { r.rawLogs.channels[0].bytes = 9 },
  'replayed different profile': r => { r.profile = ENTERPRISE_QUALIFICATION_PROFILES[1] },
}
for (const [name, mutate] of Object.entries(mutations)) test('refuses ' + name, () => { const receipt = fixture(); mutate(receipt); assert.throws(() => verifyEnterpriseProfileReceipt(receipt, expected)) })
