import { describe, expect, it, vi } from 'vitest'
import { computeNarHash, signNarHash } from './hash'
import type { NarRecord } from './types'
import { createNarV2Seal, narV2SealTranscript, verifyLegacyNarRecordCryptographically, verifyNarV2Seal, NAR_V2_MAX_SECRET_UTF8_BYTES, type NarV2SealInput, type NarV2ExpectedBinding } from './seal-v2'

const { providerRead } = vi.hoisted(() => ({ providerRead: vi.fn() }))
vi.mock('@nzila/os-core/secrets', () => ({ getSecret: providerRead }))
const secret = '0123456789abcdef'.repeat(2) // Published synthetic test vector, never a provider credential.
const input = (): NarV2SealInput => ({ format: 'nzila.nar.seal.v2', domain: 'nzila.nar.record', signatureAlgorithm: 'hmac-sha256', hashAlgorithm: 'sha256',
  organizationId: '00000000-0000-4000-8000-000000000001', recordHash: 'b'.repeat(64), previousHash: null, signedAt: '2026-12-16T12:00:00.000Z',
  identity: { provider: 'azure_key_vault_secret', vaultOrigin: 'https://vector-vault.vault.azure.net', secretName: 'nar-signing-secret', providerVersion: 'a'.repeat(32), keyId: 'a'.repeat(32) } })
const expected = (value = input()): NarV2ExpectedBinding => ({ organizationId: value.organizationId, recordHash: value.recordHash, previousHash: value.previousHash, identity: { ...value.identity } })
const legacy = (): NarRecord => {
  const record: NarRecord = { id: 'legacy-record', decisionRecordId: 'legacy-decision', organizationId: input().organizationId,
    decisionType: 'legacy.synthetic', actionType: 'record', actorId: 'legacy-actor', actorType: 'user', resourceType: 'synthetic', resourceId: 'legacy-resource',
    policyId: 'synthetic-policy', policyVersion: '1', inputHash: 'c'.repeat(64), outcomeHash: 'd'.repeat(64), createdAt: input().signedAt,
    payload: { synthetic: true } as unknown as NarRecord['payload'],
    seal: { algorithm: 'sha256', keyId: 'legacy-named-key', hash: '', signature: '', signedAt: input().signedAt } }
  record.seal.hash = computeNarHash(record); record.seal.signature = signNarHash(record.seal.hash, secret)
  return record
}
const legacyBinding = (record = legacy()) => ({ organizationId: record.organizationId, recordHash: record.seal.hash, keyId: record.seal.keyId })

it('matches an independently computed fixed transcript and published HMAC-SHA256 known-answer vector', () => {
  const transcript = '["nzila.nar.seal.v2","nzila.nar.record","hmac-sha256","sha256","00000000-0000-4000-8000-000000000001","' + 'b'.repeat(64)
    + '",null,"2026-12-16T12:00:00.000Z","azure_key_vault_secret","https://vector-vault.vault.azure.net","nar-signing-secret","' + 'a'.repeat(32) + '","' + 'a'.repeat(32) + '"]'
  expect(narV2SealTranscript(input())).toBe(transcript)
  const sealed = createNarV2Seal(input(), secret)
  expect(sealed.signature).toBe('2c854b9635b6f0a6a18b9ee6e269e71652a0883dc25812110f0f78761e217882')
  expect(verifyNarV2Seal(sealed, expected(), secret)).toEqual({ valid: true, format: 'v2', error: null, identityBinding: 'transcript_bound',
    governingAuthority: 'not_evaluated', providerVerified: false, sourceActivated: false })
  expect(providerRead).not.toHaveBeenCalled()
})

it('refuses provider-version relabeling even when both provider versions contain exactly equal key material', () => {
  const original = createNarV2Seal(input(), secret)
  const relabeled = { ...original, identity: { ...original.identity, providerVersion: 'e'.repeat(32), keyId: 'e'.repeat(32) } }
  expect(verifyNarV2Seal(relabeled, expected(relabeled), secret)).toMatchObject({ valid: false, error: 'signature_invalid' })
  expect(createNarV2Seal({ ...input(), identity: relabeled.identity }, secret).signature).not.toBe(original.signature)
})
it.each(['organizationId', 'recordHash', 'previousHash', 'signedAt', 'vaultOrigin'] as const)('authenticates %s in the transcript even when the expected binding is changed with it', field => {
  const changed = createNarV2Seal(input(), secret)
  if (field === 'organizationId') changed.organizationId = '00000000-0000-4000-8000-000000000002'
  if (field === 'recordHash') changed.recordHash = 'c'.repeat(64)
  if (field === 'previousHash') changed.previousHash = 'c'.repeat(64)
  if (field === 'signedAt') changed.signedAt = '2026-12-16T12:01:00.000Z'
  if (field === 'vaultOrigin') changed.identity.vaultOrigin = 'https://different-vault.vault.azure.net'
  expect(verifyNarV2Seal(changed, expected(changed), secret)).toMatchObject({ valid: false, error: 'signature_invalid' })
})
it.each([
  ['domain', 'another.domain'], ['signatureAlgorithm', 'sha256'], ['hashAlgorithm', 'sha512'], ['format', 'nzila.nar.seal.v1'],
  ['recordHash', 'b'.repeat(63)], ['recordHash', 'B'.repeat(64)], ['signature', '00'], ['signature', 'g'.repeat(64)],
  ['signedAt', 'Infinity'], ['signedAt', '2026-02-30T12:00:00.000Z'], ['signedAt', '2026-12-16T12:00:00Z'], ['previousHash', 'latest'],
])('rejects unsupported or malformed %s=%s before cryptographic comparison', (field, value) => {
  expect(verifyNarV2Seal({ ...createNarV2Seal(input(), secret), [field]: value }, expected(), secret)).toMatchObject({ valid: false, error: 'format_invalid' })
})
it.each(['format', 'domain', 'signatureAlgorithm', 'hashAlgorithm', 'identity', 'previousHash', 'signedAt'])('refuses missing v2 %s without a legacy fallback', field => {
  const changed: Record<string, unknown> = { ...createNarV2Seal(input(), secret) }; delete changed[field]
  expect(verifyNarV2Seal(changed, expected(), secret)).toMatchObject({ valid: false, error: 'format_invalid' })
})
it('rejects extra fields, authority assertions, mismatched expected identity and unavailable signing material', () => {
  const sealed = createNarV2Seal(input(), secret)
  expect(verifyNarV2Seal({ ...sealed, governingAuthority: 'approved' }, expected(), secret)).toMatchObject({ valid: false, error: 'format_invalid' })
  expect(verifyNarV2Seal({ ...sealed, identity: { ...sealed.identity, enabled: true } }, expected(), secret)).toMatchObject({ valid: false, error: 'format_invalid' })
  expect(verifyNarV2Seal(sealed, { ...expected(), recordHash: 'c'.repeat(64) }, secret)).toMatchObject({ valid: false, error: 'binding_mismatch' })
  expect(verifyNarV2Seal(sealed, { ...expected(), governingAuthority: true } as NarV2ExpectedBinding, secret)).toMatchObject({ valid: false, error: 'expected_binding_invalid' })
  expect(verifyNarV2Seal(sealed, expected(), 'short-key')).toMatchObject({ valid: false, error: 'key_unavailable' })
  expect(verifyNarV2Seal(sealed, expected(), 'x'.repeat(32))).toMatchObject({ valid: false, error: 'signature_invalid' })
  expect(() => createNarV2Seal(input(), 'short-key')).toThrow('KEY_UNAVAILABLE')
})
it.each(['latest', 'nar-default', 'A'.repeat(32)])('rejects non-exact provider key identity %s', keyId => {
  const value = input(); value.identity.keyId = keyId
  expect(() => createNarV2Seal(value, secret)).toThrow('INPUT_INVALID')
})
it('copies the accepted provider identity so caller mutation cannot silently relabel a returned seal', () => {
  const value = input(), sealed = createNarV2Seal(value, secret)
  value.identity.keyId = 'f'.repeat(32)
  expect(sealed.identity.keyId).toBe('a'.repeat(32))
  expect(verifyNarV2Seal(sealed, expected(), secret).valid).toBe(true)
})
it('bounds explicit secret material by UTF8 bytes, accepting the ceiling and rejecting oversize values', async () => {
  const ceiling = 'x'.repeat(NAR_V2_MAX_SECRET_UTF8_BYTES), oversized = 'é'.repeat(NAR_V2_MAX_SECRET_UTF8_BYTES / 2 + 1)
  const sealed = createNarV2Seal(input(), ceiling)
  expect(verifyNarV2Seal(sealed, expected(), ceiling).valid).toBe(true)
  expect(() => createNarV2Seal(input(), oversized)).toThrow('KEY_UNAVAILABLE')
  expect(verifyNarV2Seal(sealed, expected(), oversized)).toMatchObject({ valid: false, error: 'key_unavailable' })
  expect(await verifyLegacyNarRecordCryptographically(legacy(), legacyBinding(), oversized)).toMatchObject({ valid: false, error: 'key_unavailable' })
})

describe('explicit genuine legacy archive compatibility, with no v2 fallback or authority assertion', () => {
  it.each(['record.seal', 'seal.hash'])('rejects %s accessors without executing getters or reading a provider', async location => {
    const record = legacy(), binding = legacyBinding(record), originalSeal = record.seal, originalHash = originalSeal.hash
    let reads = 0
    if (location === 'record.seal') Object.defineProperty(record, 'seal', { enumerable: true, get: () => { reads++; return originalSeal } })
    else Object.defineProperty(originalSeal, 'hash', { enumerable: true, get: () => { reads++; return originalHash } })
    expect(await verifyLegacyNarRecordCryptographically(record, binding, secret)).toMatchObject({ valid: false, error: 'format_invalid' })
    expect(reads).toBe(0); expect(providerRead).not.toHaveBeenCalled()
  })
  it('preserves the original legacy record hash/signature and reports that legacy identity was not cryptographically bound', async () => {
    const record = legacy(), before = JSON.stringify(record)
    expect(await verifyLegacyNarRecordCryptographically(record, legacyBinding(record), secret)).toEqual({ valid: true, format: 'legacy', error: null,
      identityBinding: 'legacy_key_id_unbound', governingAuthority: 'not_evaluated', providerVerified: false, sourceActivated: false })
    expect(JSON.stringify(record)).toBe(before); expect(providerRead).not.toHaveBeenCalled()
    expect(verifyNarV2Seal(record.seal, expected(), secret)).toMatchObject({ valid: false, error: 'format_invalid' })
  })
  it('does not accept a stripped v2 signature as a legacy signature, even with the same record hash and key material', async () => {
    const record = legacy(), sealed = createNarV2Seal({ ...input(), recordHash: record.seal.hash }, secret)
    record.seal.signature = sealed.signature; record.seal.keyId = sealed.identity.keyId
    expect(await verifyLegacyNarRecordCryptographically(record, legacyBinding(record), secret)).toMatchObject({ valid: false, error: 'signature_invalid' })
  })
  it.each(['format', 'domain', 'identity', 'signatureAlgorithm'])('refuses legacy candidates carrying the v2 marker %s', async marker => {
    const record = legacy(); Object.assign(record.seal, { [marker]: input()[marker as keyof NarV2SealInput] })
    expect(await verifyLegacyNarRecordCryptographically(record, legacyBinding(record), secret)).toMatchObject({ valid: false, error: 'format_invalid' })
  })
  it('refuses legacy payload tampering, key relabeling against the trusted binding and a missing explicit secret', async () => {
    const record = legacy(), binding = legacyBinding(record)
    record.seal.keyId = 'another-key'
    expect(await verifyLegacyNarRecordCryptographically(record, binding, secret)).toMatchObject({ valid: false, error: 'binding_mismatch' })
    record.seal.keyId = binding.keyId; record.resourceId = 'tampered'
    expect(await verifyLegacyNarRecordCryptographically(record, binding, secret)).toMatchObject({ valid: false, error: 'binding_mismatch' })
    expect(await verifyLegacyNarRecordCryptographically(legacy(), legacyBinding(), '')).toMatchObject({ valid: false, error: 'key_unavailable' })
  })
})
