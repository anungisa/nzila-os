import { createHmac, timingSafeEqual } from 'node:crypto'
import { computeNarHash } from './hash'
import { verifyNarRecord } from './record'
import type { NarRecord } from './types'

export interface NarV2ProviderIdentity {
  provider: 'azure_key_vault_secret'
  vaultOrigin: string
  secretName: 'nar-signing-secret'
  providerVersion: string
  keyId: string
}
export interface NarV2SealInput {
  format: 'nzila.nar.seal.v2'
  domain: 'nzila.nar.record'
  signatureAlgorithm: 'hmac-sha256'
  hashAlgorithm: 'sha256'
  organizationId: string
  recordHash: string
  previousHash: string | null
  signedAt: string
  identity: NarV2ProviderIdentity
}
export interface NarV2Seal extends NarV2SealInput { signature: string }
export interface NarV2ExpectedBinding {
  organizationId: string
  recordHash: string
  previousHash: string | null
  identity: NarV2ProviderIdentity
}
export interface NarLegacyExpectedBinding { organizationId: string; recordHash: string; keyId: string }
export interface NarSealCryptographicResult {
  valid: boolean
  format: 'v2' | 'legacy'
  /** Legacy keyId AND seal.signedAt are outside the original HMAC payload. A valid archive authenticates neither. */
  identityBinding: 'transcript_bound' | 'legacy_key_id_unbound' | 'unverified'
  error: 'format_invalid' | 'expected_binding_invalid' | 'binding_mismatch' | 'key_unavailable' | 'signature_invalid' | null
  governingAuthority: 'not_evaluated'
  providerVerified: false
  sourceActivated: false
}

const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const uuid = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)
const text = (value: unknown): value is string => typeof value === 'string' && value.length >= 1 && value.length <= 255 && value === value.trim() && !/[\x00-\x1f\x7f]/.test(value)
const exact = (value: unknown, keys: readonly string[]): value is Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return false
  const own = Reflect.ownKeys(value)
  return own.length === keys.length && own.every(key => typeof key === 'string' && keys.includes(key)
    && Object.getOwnPropertyDescriptor(value, key)?.get === undefined && Object.getOwnPropertyDescriptor(value, key)?.set === undefined)
}
const providerKeys = ['provider', 'vaultOrigin', 'secretName', 'providerVersion', 'keyId']
const inputKeys = ['format', 'domain', 'signatureAlgorithm', 'hashAlgorithm', 'organizationId', 'recordHash', 'previousHash', 'signedAt', 'identity']
const provider = (value: unknown): value is NarV2ProviderIdentity => exact(value, providerKeys)
  && value.provider === 'azure_key_vault_secret' && value.secretName === 'nar-signing-secret'
  && typeof value.vaultOrigin === 'string' && /^https:\/\/[a-z][a-z0-9-]{1,22}[a-z0-9]\.vault\.azure\.net$/.test(value.vaultOrigin) && !value.vaultOrigin.includes('--')
  && typeof value.providerVersion === 'string' && /^[a-f0-9]{32}$/.test(value.providerVersion) && value.keyId === value.providerVersion
const instant = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value
const input = (value: unknown, signature = false): value is NarV2SealInput => exact(value, signature ? [...inputKeys, 'signature'] : inputKeys)
  && value.format === 'nzila.nar.seal.v2' && value.domain === 'nzila.nar.record'
  && value.signatureAlgorithm === 'hmac-sha256' && value.hashAlgorithm === 'sha256'
  && uuid(value.organizationId) && digest(value.recordHash) && (value.previousHash === null || digest(value.previousHash))
  && instant(value.signedAt) && provider(value.identity) && (!signature || digest(value.signature))
const expected = (value: unknown): value is NarV2ExpectedBinding => exact(value, ['organizationId', 'recordHash', 'previousHash', 'identity'])
  && uuid(value.organizationId) && digest(value.recordHash) && (value.previousHash === null || digest(value.previousHash)) && provider(value.identity)

/** A fixed-order JSON array is the versioned wire transcript. No target serialization, object ordering,
 * environment, clock or caller-supplied authority flag participates. The legacy record hash is unchanged.
 */
function transcript(value: NarV2SealInput): string {
  return JSON.stringify([value.format, value.domain, value.signatureAlgorithm, value.hashAlgorithm,
    value.organizationId, value.recordHash, value.previousHash, value.signedAt, value.identity.provider,
    value.identity.vaultOrigin, value.identity.secretName, value.identity.providerVersion, value.identity.keyId])
}
export function narV2SealTranscript(value: NarV2SealInput): string {
  if (!input(value)) throw new Error('NAR_V2_SEAL_INPUT_INVALID')
  return transcript(value)
}
export const NAR_V2_MAX_SECRET_UTF8_BYTES = 32_768
const key = (value: unknown): value is string => {
  if (typeof value !== 'string' || !value.trim()) return false
  const bytes = Buffer.byteLength(value, 'utf8')
  return bytes >= 32 && bytes <= NAR_V2_MAX_SECRET_UTF8_BYTES
}
const result = (format: NarSealCryptographicResult['format'], valid: boolean, error: NarSealCryptographicResult['error']): NarSealCryptographicResult => ({
  valid, format, error, identityBinding: valid ? format === 'v2' ? 'transcript_bound' : 'legacy_key_id_unbound' : 'unverified',
  governingAuthority: 'not_evaluated', providerVerified: false, sourceActivated: false,
})

/** Explicit opt-in cryptographic primitive only. It does not resolve a secret or select/activate a signer. */
export function createNarV2Seal(value: NarV2SealInput, secret: string): NarV2Seal {
  if (!input(value)) throw new Error('NAR_V2_SEAL_INPUT_INVALID')
  if (!key(secret)) throw new Error('NAR_V2_SIGNING_KEY_UNAVAILABLE')
  return { ...value, identity: { ...value.identity }, signature: createHmac('sha256', secret).update(transcript(value), 'utf8').digest('hex') }
}

/** Expected identity comes from a separately qualified integration. Matching bytes prove no institutional authority. */
export function verifyNarV2Seal(value: unknown, binding: NarV2ExpectedBinding, secret: string): NarSealCryptographicResult {
  if (!input(value, true)) return result('v2', false, 'format_invalid')
  if (!expected(binding)) return result('v2', false, 'expected_binding_invalid')
  if (value.organizationId !== binding.organizationId || value.recordHash !== binding.recordHash || value.previousHash !== binding.previousHash
    || providerKeys.some(name => value.identity[name as keyof NarV2ProviderIdentity] !== binding.identity[name as keyof NarV2ProviderIdentity]))
    return result('v2', false, 'binding_mismatch')
  if (!key(secret)) return result('v2', false, 'key_unavailable')
  const signature = createHmac('sha256', secret).update(transcript(value), 'utf8').digest()
  return timingSafeEqual(signature, Buffer.from((value as NarV2Seal).signature, 'hex'))
    ? result('v2', true, null) : result('v2', false, 'signature_invalid')
}

/** Explicit archive compatibility lane, never a fallback from v2. Key IDs and seal.signedAt on legacy seals
 * were outside the HMAC payload: a valid legacy result supplies neither key-identity nor seal-timestamp authority.
 * Secret lookup is never automatic.
 */
export async function verifyLegacyNarRecordCryptographically(
  record: NarRecord, binding: NarLegacyExpectedBinding, secret: string,
): Promise<NarSealCryptographicResult> {
  const recordKeys = ['id', 'decisionRecordId', 'organizationId', 'decisionType', 'actionType', 'actorId', 'actorType', 'resourceType',
    'resourceId', 'policyId', 'policyVersion', 'inputHash', 'outcomeHash', 'createdAt', 'payload', 'seal']
  if (record && Object.hasOwn(record, 'storage')) recordKeys.push('storage')
  if (!exact(record, recordKeys)) return result('legacy', false, 'format_invalid')
  const seal: unknown = record.seal
  const legacyKeys = ['algorithm', 'keyId', 'hash', 'signature', 'signedAt']
  if (seal && typeof seal === 'object' && Object.hasOwn(seal, 'previousHash')) legacyKeys.push('previousHash')
  if (!exact(seal, legacyKeys) || seal.algorithm !== 'sha256' || !text(seal.keyId)
    || !digest(seal.hash) || !digest(seal.signature) || typeof seal.signedAt !== 'string' || !Number.isFinite(Date.parse(seal.signedAt))
    || (Object.hasOwn(seal, 'previousHash') && seal.previousHash !== undefined && !digest(seal.previousHash)))
    return result('legacy', false, 'format_invalid')
  if (!exact(binding, ['organizationId', 'recordHash', 'keyId']) || !text(binding.organizationId) || !digest(binding.recordHash) || !text(binding.keyId))
    return result('legacy', false, 'expected_binding_invalid')
  if (record.organizationId !== binding.organizationId || seal.hash !== binding.recordHash || seal.keyId !== binding.keyId)
    return result('legacy', false, 'binding_mismatch')
  if (typeof secret !== 'string' || !secret.trim() || Buffer.byteLength(secret, 'utf8') > NAR_V2_MAX_SECRET_UTF8_BYTES) return result('legacy', false, 'key_unavailable')
  try {
    if (computeNarHash(record) !== binding.recordHash) return result('legacy', false, 'binding_mismatch')
    const checked = await verifyNarRecord(record, secret)
    return checked.valid ? result('legacy', true, null) : result('legacy', false, 'signature_invalid')
  } catch { return result('legacy', false, 'format_invalid') }
}
