/** Operator-authenticated executed recovery evidence. A comparison or supplied clock arithmetic cannot enter this contract. */
import assert from 'node:assert/strict'
import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { assertRestoreManifest, type RestoreManifest, type RestoreVerification } from './restore-verification'
import { nativePostgres16Image } from '../../scripts/bootstrap-v2/native-postgres-image'
import type { OperationalHealthCheck } from '../pilot-admin-operational'

export interface ExecutedRestoreDrill {
  version: 1
  kind: 'UE_OWNED_RESTORE_DRILL'
  scope: 'OWNED_LOCAL_SYNTHETIC'
  candidate: string
  sourcePlanDigest: string
  producerSha256: string
  admissionBeforeSha256: string
  admissionAfterSha256: string
  image: string
  operator: string
  archive: { sha256: string; bytes: number }
  exportedSnapshot: string
  manifests: RestoreManifest[]
  verification: RestoreVerification[]
  catalogDigest: string
  privilegeMismatches: unknown[]
  application: {
    source: { rows: number; digest: string; foreignRows: number; foreignDigest: string }
    restored: { rows: number; digest: string; foreignRows: number; foreignDigest: string }
    originalSessionRecovered: true
    crossTenantRows: 0
    revokedSessionDenied: true
    postBackupSessionAbsent: true
    restrictedOwnerEscalationDenied: true
  }
  times: {
    backupStartedAt: string
    backupCompletedAt: string
    restoreStartedAt: string
    restoreCompletedAt: string
    serviceRecoveredAt: string
    lastSourceWriteAt: string
    restoredLatestWriteAt: string
  }
  measurement: {
    scope: 'OWNED_CANONICAL_AUTH_AND_APPLICATION_QUERY'
    restoreProcessSeconds: number
    serviceRtoSeconds: number
    rpoSeconds: number
  }
  cleanupVerified: true
}

export interface SignedRestoreDrill {
  version: 1
  keyId: string
  payloadBase64: string
  signatureBase64: string
}

const digest = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const at = (value: unknown): number => {
  assert.equal(typeof value, 'string')
  assert.match(value as string, /^\d{4}-\d\d-\d\dT.*Z$/)
  const time = Date.parse(value as string)
  assert.ok(Number.isFinite(time), 'Recorded timestamp required')
  return time
}
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

/** Recheck actual figures and time relationships, rather than trusting a PASS/allMatch label. */
export function assertExecutedRestoreDrill(value: unknown): asserts value is ExecutedRestoreDrill {
  assert.ok(object(value))
  const p = value as unknown as ExecutedRestoreDrill
  assert.equal(p.version, 1)
  assert.equal(p.kind, 'UE_OWNED_RESTORE_DRILL')
  assert.equal(p.scope, 'OWNED_LOCAL_SYNTHETIC')
  assert.match(p.candidate, /^[a-f0-9]{40,64}$/)
  for (const d of [p.sourcePlanDigest, p.producerSha256, p.admissionBeforeSha256, p.admissionAfterSha256, p.catalogDigest, p.archive?.sha256]) assert.ok(digest(d))
  assert.ok(Number.isSafeInteger(p.archive.bytes) && p.archive.bytes > 0)
  assert.equal(p.image, nativePostgres16Image())
  assert.match(p.operator, /^[A-Za-z0-9][A-Za-z0-9_.@+-]{0,127}$/)
  assert.match(p.exportedSnapshot, /^[A-Fa-f0-9]{8}-[A-Fa-f0-9]{8}-[1-9][0-9]*$/)
  assert.ok(Array.isArray(p.manifests) && p.manifests.length >= 2)
  const schemas = new Set<string>()
  for (const manifest of p.manifests) {
    assertRestoreManifest(manifest)
    assert.ok(!schemas.has(manifest.schema))
    schemas.add(manifest.schema)
  }
  assert.ok(schemas.has('public') && schemas.has('user_management'), 'Complete application and canonical auth schemas required')
  for (const [schema, table] of [['public', 'claims'], ['public', 'organizations'], ['user_management', 'users'], ['user_management', 'organization_users'], ['user_management', 'user_sessions']]) {
    assert.ok(p.manifests.find(m => m.schema === schema)?.tables.some(t => t.table === table && t.rowCount > 0), 'Nonempty backed-up application/auth facts required')
  }
  assert.ok(Array.isArray(p.verification) && p.verification.length === p.manifests.length)
  for (const manifest of p.manifests) {
    const matches = p.verification.filter(v => v.schema === manifest.schema)
    assert.equal(matches.length, 1)
    const result = matches[0]
    assert.equal(result.allMatch, true)
    assert.deepEqual(result.unexpectedTables, [])
    assert.equal(result.tables.length, manifest.tables.length)
    assert.equal(result.restoredLatestWriteAt, manifest.latestWriteAt)
    assert.deepEqual(result.tables.map(t => t.table), manifest.tables.map(t => t.table))
    for (const [i, actual] of result.tables.entries()) {
      assert.equal(actual.verdict, 'MATCH')
      assert.deepEqual(actual.expected, manifest.tables[i])
      assert.deepEqual(actual.actual, { rowCount: manifest.tables[i].rowCount, checksum: manifest.tables[i].checksum })
    }
  }
  assert.deepEqual(p.privilegeMismatches, [])
  assert.ok(Number.isSafeInteger(p.application.source.rows) && p.application.source.rows > 0 && digest(p.application.source.digest))
  assert.ok(Number.isSafeInteger(p.application.source.foreignRows) && p.application.source.foreignRows > 0 && digest(p.application.source.foreignDigest), 'Independent nonempty foreign-tenant positive control required')
  assert.deepEqual(p.application.restored, p.application.source)
  assert.equal(p.application.originalSessionRecovered, true)
  assert.equal(p.application.crossTenantRows, 0)
  assert.equal(p.application.revokedSessionDenied, true)
  assert.equal(p.application.postBackupSessionAbsent, true)
  assert.equal(p.application.restrictedOwnerEscalationDenied, true)
  const t = p.times
  const ordered = [t.backupStartedAt, t.backupCompletedAt, t.restoreStartedAt, t.restoreCompletedAt, t.serviceRecoveredAt].map(at)
  assert.ok(ordered.every((n, i) => !i || n >= ordered[i - 1]))
  const latest = p.verification.map(v => v.restoredLatestWriteAt).filter((s): s is string => s !== null).sort()
  assert.equal(t.restoredLatestWriteAt, latest.at(-1))
  assert.ok(at(t.lastSourceWriteAt) >= at(t.restoredLatestWriteAt) && at(t.lastSourceWriteAt) <= ordered[2])
  assert.equal(p.measurement.scope, 'OWNED_CANONICAL_AUTH_AND_APPLICATION_QUERY')
  assert.equal(p.measurement.restoreProcessSeconds, (ordered[3] - ordered[2]) / 1000)
  assert.equal(p.measurement.serviceRtoSeconds, (ordered[4] - ordered[2]) / 1000)
  assert.equal(p.measurement.rpoSeconds, (at(t.lastSourceWriteAt) - at(t.restoredLatestWriteAt)) / 1000)
  assert.ok(p.measurement.rpoSeconds > 0, 'A drill without a lost post-backup write did not measure a recovery point')
  assert.equal(p.cleanupVerified, true)
}

export function signRestoreDrill(payload: ExecutedRestoreDrill, privateKeyPem: string, keyId: string): SignedRestoreDrill {
  assertExecutedRestoreDrill(payload)
  assert.match(keyId, /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/)
  const key = createPrivateKey(privateKeyPem)
  assert.equal(key.asymmetricKeyType, 'ed25519')
  const bytes = Buffer.from(JSON.stringify(payload))
  return { version: 1, keyId, payloadBase64: bytes.toString('base64'), signatureBase64: sign(null, bytes, key).toString('base64') }
}

export function verifySignedRestoreDrill(envelope: unknown, publicKeyPem: string, keyId: string): ExecutedRestoreDrill {
  assert.ok(object(envelope) && Object.keys(envelope).sort().join(',') === 'keyId,payloadBase64,signatureBase64,version')
  assert.equal(envelope.version, 1)
  assert.equal(envelope.keyId, keyId)
  assert.ok(typeof envelope.payloadBase64 === 'string' && envelope.payloadBase64.length < 4 * 1024 * 1024)
  assert.ok(typeof envelope.signatureBase64 === 'string')
  const bytes = Buffer.from(envelope.payloadBase64, 'base64'), signature = Buffer.from(envelope.signatureBase64, 'base64')
  assert.equal(bytes.toString('base64'), envelope.payloadBase64)
  assert.equal(signature.toString('base64'), envelope.signatureBase64)
  assert.equal(signature.length, 64)
  const key = createPublicKey(publicKeyPem)
  assert.equal(key.asymmetricKeyType, 'ed25519')
  assert.ok(verify(null, bytes, key, signature), 'Operator signature required')
  const payload: unknown = JSON.parse(bytes.toString('utf8'))
  assertExecutedRestoreDrill(payload)
  return payload
}

const unknown = (now: Date, note: string): OperationalHealthCheck => ({
  capabilityId: 'UE-RESTORE-PROOF', name: 'Restore proof', state: 'unknown', severity: 'error', observedValue: null,
  expectedValue: 'operator-signed, current-candidate executed restore proof less than 30 days old', measuredTimestamp: now.toISOString(),
  dependency: 'operator-signed recovery evidence', evidenceReference: 'scripts/dr/owned-restore-drill.ts', remediationGuidance: note,
})

export function probeRestoreDrill(envelope: unknown, trust: { publicKeyPem: string; keyId: string; candidate: string; operator: string; environment: string }, now = new Date()): OperationalHealthCheck {
  try {
    const payload = verifySignedRestoreDrill(envelope, trust.publicKeyPem, trust.keyId)
    assert.equal(payload.candidate, trust.candidate)
    assert.equal(payload.operator, trust.operator)
    assert.ok(['qualification', 'test', 'local', 'development'].includes(trust.environment), 'Owned-local proof cannot attest a deployed managed restore')
    const age = now.getTime() - at(payload.times.serviceRecoveredAt)
    assert.ok(Number.isFinite(age) && age >= 0 && age < 30 * 24 * 60 * 60 * 1000)
    return { ...unknown(now, 'None — measured owned-local qualification proof is current.'), state: 'pass', severity: 'info', observedValue: {
      candidate: payload.candidate, completedAt: payload.times.serviceRecoveredAt, operator: payload.operator, keyId: trust.keyId,
      scope: payload.measurement.scope, serviceRtoSeconds: payload.measurement.serviceRtoSeconds, rpoSeconds: payload.measurement.rpoSeconds,
    } }
  } catch { return unknown(now, 'Run the guarded owned restore drill for this candidate, retain verified cleanup and operator signature, and configure its trusted receipt. Missing, stale, invalid or wrong-environment evidence is unmeasured.') }
}

function readPrivateFile(file: string | undefined, maximum: number) {
  assert.ok(file && path.isAbsolute(file))
  const stat = lstatSync(file)
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.size > 0 && stat.size <= maximum && !(stat.mode & 0o022))
  return readFileSync(file, 'utf8')
}

/** Only operator-configured files and candidate identity are trusted; no request body or database status flag enters the probe. */
export function probeConfiguredRestoreDrill(env: NodeJS.ProcessEnv = process.env, now = new Date()): OperationalHealthCheck {
  try {
    const candidate = env.GITHUB_SHA, keyId = env.UE_RESTORE_DRILL_KEY_ID, operator = env.UE_RESTORE_DRILL_OPERATOR
    assert.ok(candidate && /^[a-f0-9]{40,64}$/.test(candidate) && keyId && operator)
    return probeRestoreDrill(JSON.parse(readPrivateFile(env.UE_RESTORE_DRILL_RECEIPT_FILE, 4 * 1024 * 1024)), {
      publicKeyPem: readPrivateFile(env.UE_RESTORE_DRILL_PUBLIC_KEY_FILE, 16384), candidate, keyId, operator,
      environment: env.UE_ENVIRONMENT ?? 'production',
    }, now)
  } catch { return unknown(now, 'Configure trusted operator public key, current source identity and the genuine signed executed-drill receipt; no successful drill is inferred from an absent record.') }
}
