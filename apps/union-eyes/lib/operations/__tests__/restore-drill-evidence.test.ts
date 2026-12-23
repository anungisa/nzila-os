/** Contract/signature tests only. Synthetic payloads here are never native restore qualification evidence. */
import { generateKeyPairSync, sign } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { nativePostgres16Image } from '../../../scripts/bootstrap-v2/native-postgres-image'
import { assertExecutedRestoreDrill, probeConfiguredRestoreDrill, probeRestoreDrill, signRestoreDrill, verifySignedRestoreDrill,
  type ExecutedRestoreDrill } from '../restore-drill-evidence'

const pair = generateKeyPairSync('ed25519')
const privateKey = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
const publicKey = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString()
const keyId = 'synthetic-contract-key'
const now = new Date('2026-12-01T12:00:01.000Z')
function fixture(): ExecutedRestoreDrill {
  const manifests = [
    { version: 1 as const, schema: 'public', capturedAt: '2026-12-01T12:00:00.100Z', latestWriteAt: '2026-12-01T12:00:00.000Z',
      tables: ['claims', 'organizations'].map(table => ({ table, rowCount: 1, checksum: 'a'.repeat(32) })) },
    { version: 1 as const, schema: 'user_management', capturedAt: '2026-12-01T12:00:00.100Z', latestWriteAt: '2026-12-01T12:00:00.000Z',
      tables: ['organization_users', 'user_sessions', 'users'].map(table => ({ table, rowCount: 1, checksum: 'b'.repeat(32) })) },
  ]
  return {
    version: 1, kind: 'UE_OWNED_RESTORE_DRILL', scope: 'OWNED_LOCAL_SYNTHETIC', candidate: 'a'.repeat(40),
    sourcePlanDigest: 'a'.repeat(64), producerSha256: 'b'.repeat(64), admissionBeforeSha256: 'c'.repeat(64), admissionAfterSha256: 'd'.repeat(64),
    image: nativePostgres16Image(), operator: 'synthetic-contract-operator', archive: { sha256: 'e'.repeat(64), bytes: 100 },
    exportedSnapshot: '00000003-00000009-1', manifests,
    verification: manifests.map(m => ({ schema: m.schema, verifiedAt: '2026-12-01T12:00:00.600Z', allMatch: true,
      tables: m.tables.map(t => ({ table: t.table, verdict: 'MATCH', expected: { ...t }, actual: { rowCount: t.rowCount, checksum: t.checksum } })),
      unexpectedTables: [], restoredLatestWriteAt: m.latestWriteAt })),
    catalogDigest: 'f'.repeat(64), privilegeMismatches: [], application: { source: { rows: 1, digest: '1'.repeat(64), foreignRows: 1, foreignDigest: '2'.repeat(64) },
      restored: { rows: 1, digest: '1'.repeat(64), foreignRows: 1, foreignDigest: '2'.repeat(64) }, originalSessionRecovered: true, crossTenantRows: 0, revokedSessionDenied: true, postBackupSessionAbsent: true, restrictedOwnerEscalationDenied: true },
    times: { backupStartedAt: '2026-12-01T12:00:00.100Z', backupCompletedAt: '2026-12-01T12:00:00.200Z',
      restoreStartedAt: '2026-12-01T12:00:00.300Z', restoreCompletedAt: '2026-12-01T12:00:00.500Z', serviceRecoveredAt: '2026-12-01T12:00:00.700Z',
      lastSourceWriteAt: '2026-12-01T12:00:00.250Z', restoredLatestWriteAt: '2026-12-01T12:00:00.000Z' },
    measurement: { scope: 'OWNED_CANONICAL_AUTH_AND_APPLICATION_QUERY', restoreProcessSeconds: 0.2, serviceRtoSeconds: 0.4, rpoSeconds: 0.25 }, cleanupVerified: true,
  }
}
const trust = { publicKeyPem: publicKey, keyId, candidate: 'a'.repeat(40), operator: 'synthetic-contract-operator', environment: 'qualification' }
function signedUnchecked(payload: ExecutedRestoreDrill) {
  const bytes = Buffer.from(JSON.stringify(payload))
  return { version: 1, keyId, payloadBase64: bytes.toString('base64'), signatureBase64: sign(null, bytes, pair.privateKey).toString('base64') }
}

describe('executed restore evidence admission (contract only)', () => {
  it('verifies the exact operator signature and exposes the measured scope', () => {
    const p = fixture(), envelope = signRestoreDrill(p, privateKey, keyId)
    expect(verifySignedRestoreDrill(envelope, publicKey, keyId)).toEqual(p)
    const result = probeRestoreDrill(envelope, trust, now)
    expect(result.state).toBe('pass')
    expect(result.observedValue).toMatchObject({ scope: 'OWNED_CANONICAL_AUTH_AND_APPLICATION_QUERY', serviceRtoSeconds: 0.4, rpoSeconds: 0.25 })
  })
  it('refuses altered payload bytes, a different operator key or a wrong key identifier', () => {
    const envelope = signRestoreDrill(fixture(), privateKey, keyId)
    expect(probeRestoreDrill({ ...envelope, payloadBase64: Buffer.from(JSON.stringify({ ...fixture(), operator: 'other' })).toString('base64') }, trust, now).state).toBe('unknown')
    const other = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString()
    expect(probeRestoreDrill(envelope, { ...trust, publicKeyPem: other }, now).state).toBe('unknown')
    expect(probeRestoreDrill(envelope, { ...trust, keyId: 'other' }, now).state).toBe('unknown')
  })
  it.each(['candidate', 'operator', 'environment'] as const)('refuses a mismatched trusted %s', field => {
    expect(probeRestoreDrill(signRestoreDrill(fixture(), privateKey, keyId), { ...trust, [field]: field === 'environment' ? 'production' : 'different' }, now).state).toBe('unknown')
  })
  it.each(['2026-11-01T12:00:01.000Z', '2026-12-31T12:00:00.700Z', '2027-01-01T12:00:00.000Z'])('does not promote future or aged evidence at %s', time => {
    expect(probeRestoreDrill(signRestoreDrill(fixture(), privateKey, keyId), trust, new Date(time)).state).toBe('unknown')
  })
  it.each(['row', 'checksum', 'table', 'extra', 'auth', 'foreign-positive-control', 'privileges', 'cleanup', 'measurement', 'post-backup-session', 'unmeasured-recovery-point'] as const)('rejects even signed false-positive %s claims', defect => {
    const p = fixture()
    if (defect === 'row') p.verification[0].tables[0].actual!.rowCount = 0
    if (defect === 'checksum') p.verification[0].tables[0].actual!.checksum = '0'.repeat(32)
    if (defect === 'table') p.verification[0].tables.pop()
    if (defect === 'extra') p.verification[0].unexpectedTables.push('unlisted')
    if (defect === 'auth') p.manifests.pop()
    if (defect === 'foreign-positive-control') { p.application.source.foreignRows = 0; p.application.restored.foreignRows = 0 }
    if (defect === 'privileges') p.privilegeMismatches.push({ unexpectedGrant: true })
    if (defect === 'post-backup-session') Object.assign(p.application, { postBackupSessionAbsent: false })
    if (defect === 'unmeasured-recovery-point') { p.times.lastSourceWriteAt = p.times.restoredLatestWriteAt; p.measurement.rpoSeconds = 0 }
    if (defect === 'cleanup') Object.assign(p, { cleanupVerified: false })
    if (defect === 'measurement') p.measurement.serviceRtoSeconds = 0
    expect(() => assertExecutedRestoreDrill(p)).toThrow()
    expect(probeRestoreDrill(signedUnchecked(p), trust, now).state).toBe('unknown')
  })
  it('keeps an absent configured record unknown and reads the actual signed file without substituting a status flag', () => {
    expect(probeConfiguredRestoreDrill({}, now).state).toBe('unknown')
    const dir = mkdtempSync(path.join(tmpdir(), 'ue-restore-contract-'))
    try {
      const receipt = path.join(dir, 'receipt.json'), key = path.join(dir, 'public.pem')
      writeFileSync(receipt, JSON.stringify(signRestoreDrill(fixture(), privateKey, keyId)), { mode: 0o600 })
      writeFileSync(key, publicKey, { mode: 0o600 })
      const env = { GITHUB_SHA: trust.candidate, UE_ENVIRONMENT: 'qualification', UE_RESTORE_DRILL_OPERATOR: trust.operator,
        UE_RESTORE_DRILL_KEY_ID: keyId, UE_RESTORE_DRILL_RECEIPT_FILE: receipt, UE_RESTORE_DRILL_PUBLIC_KEY_FILE: key }
      expect(probeConfiguredRestoreDrill(env, now).state).toBe('pass')
      expect(probeConfiguredRestoreDrill({ ...env, UE_ENVIRONMENT: undefined, GITHUB_ACTIONS: 'true' }, now).state).toBe('unknown')
      writeFileSync(receipt, JSON.stringify({ status: 'PASS', restored: true, candidate: trust.candidate }))
      expect(probeConfiguredRestoreDrill(env, now).state).toBe('unknown')
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})
