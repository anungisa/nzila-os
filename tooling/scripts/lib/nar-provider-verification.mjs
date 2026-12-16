import { createHash } from 'node:crypto'

export const MAX_LEDGER_INPUT_BYTES = 5 * 1024 * 1024
const sha256 = value => createHash('sha256').update(value).digest('hex')
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const text = value => typeof value === 'string' && value.length > 0 && value.length <= 2048

/** Parse bounded owner-supplied ledger bytes, never a source of signing authority. */
export function parseLedgerInput(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0 || bytes.length > MAX_LEDGER_INPUT_BYTES) throw new Error('LEDGER_INPUT_INVALID')
  let record
  try { record = JSON.parse(bytes.toString('utf8')) } catch { throw new Error('LEDGER_INPUT_INVALID') }
  const fields = ['id', 'decisionRecordId', 'organizationId', 'decisionType', 'actionType', 'actorId', 'actorType',
    'resourceType', 'resourceId', 'policyId', 'policyVersion', 'inputHash', 'outcomeHash', 'createdAt']
  if (!plain(record) || !fields.every(key => text(record[key])) || !plain(record.payload) || !plain(record.seal) ||
      record.seal.algorithm !== 'sha256' || !text(record.seal.keyId) || !text(record.seal.signedAt) ||
      !/^[a-f0-9]{64}$/.test(record.seal.hash ?? '') || !/^[a-f0-9]{64}$/.test(record.seal.signature ?? '') ||
      !plain(record.storage) || record.storage.type !== 'azure_blob' || record.storage.immutable !== true ||
      !text(record.storage.uri) || !text(record.storage.retentionUntil) ||
      !Number.isFinite(Date.parse(record.storage.retentionUntil)) || !Number.isFinite(Date.parse(record.createdAt))) {
    throw new Error('LEDGER_INPUT_INVALID')
  }
  return { record, inputSha256: sha256(bytes) }
}

/** Ports admit no signing, upload, mutation or receipt persistence operation. */
export async function verifyProviderReadback({ bytes, candidateSha }, ports) {
  if (!/^[a-f0-9]{40}$/.test(candidateSha ?? '')) return { status: 'invalid', stage: 'admission', code: 'EXACT_CANDIDATE_REQUIRED' }
  let input
  try { input = parseLedgerInput(bytes) } catch { return { status: 'invalid', stage: 'input', code: 'LEDGER_INPUT_INVALID' } }
  const base = {
    record: 'NAR_READ_ONLY_PROVIDER_VERIFICATION_V1', candidateSha, inputSha256: input.inputSha256,
    ledgerRecordIdSha256: sha256(input.record.id), objectUriSha256: sha256(input.record.storage.uri),
    requiredRetentionUntil: input.record.storage.retentionUntil,
    evidenceClass: 'OWNER_SUPPLIED_LEDGER_SEAL_AND_EXISTING_PROVIDER_READBACK',
    ledgerOriginVerified: false, signingAuthorizationVerified: false, providerWritePerformed: false,
    uploadRetryOrphanOrRotationQualified: false,
  }
  try { await ports.assertCandidate() } catch { return { ...base, status: 'invalid', stage: 'admission', code: 'CANDIDATE_NOT_EXACT_CLEAN' } }
  let seal
  try { seal = await ports.verifySeal(input.record) }
  catch { return { ...base, status: 'unavailable', stage: 'seal', code: 'SIGNING_KEY_OR_SEAL_VERIFICATION_UNAVAILABLE' } }
  if (seal.keyStatus === 'unavailable') return { ...base, status: 'unavailable', stage: 'seal', code: 'SIGNING_KEY_UNAVAILABLE' }
  if (seal.valid !== true) return { ...base, status: 'conflict', stage: 'seal', code: 'LEDGER_SEAL_INVALID' }
  let provider
  try { provider = await ports.verifyObject(input.record) }
  catch { return { ...base, status: 'unavailable', stage: 'provider', code: 'PROVIDER_READ_UNAVAILABLE' } }
  try { await ports.assertCandidate() } catch { return { ...base, status: 'invalid', stage: 'admission', code: 'CANDIDATE_CHANGED_DURING_READBACK' } }
  if (provider.status === 'verified') return { ...base, status: 'verified', stage: 'provider', code: 'EXISTING_OBJECT_VERIFIED' }
  if (provider.status === 'conflict') return { ...base, status: 'conflict', stage: 'provider', code: 'PROVIDER_OBJECT_CONFLICT' }
  return { ...base, status: 'unavailable', stage: 'provider', code: 'PROVIDER_READ_UNAVAILABLE' }
}

export const readbackExitCode = status => ({ verified: 0, invalid: 2, conflict: 3, unavailable: 4 }[status] ?? 2)
