import { createHmac, timingSafeEqual } from 'node:crypto'
/** Explicit versioned envelope. The legacy record/hash stays byte-compatible. */
import type { NarRecord, NarRecordInput } from './types'
import { computeNarHash } from './hash'
import { createNarRecord } from './record'
import { createNarV2Seal, verifyNarV2Seal, verifyLegacyNarRecordCryptographically, type NarV2Seal, type NarV2ProviderIdentity, type NarSealCryptographicResult } from './seal-v2'

export interface NarV2GovernanceBinding { governanceVersionId: string; governanceContentSha256: string; preparedIntentSha256?: string }
export interface NarV2RecordEnvelope {
  format: 'nzila.nar.record.v2'
  record: NarRecord
  seal: NarV2Seal
  governanceVersionId?: string
  governanceContentSha256?: string
  governanceSignature?: string
  preparedIntentSha256?: string
}
export async function createNarV2RecordEnvelope(input: NarRecordInput, identity: NarV2ProviderIdentity, secret: string, governance?: NarV2GovernanceBinding, options?: { signedAt?: string }): Promise<NarV2RecordEnvelope> {
  if (input.keyId !== undefined && input.keyId !== identity.keyId) throw Error('NAR_V2_RECORD_KEY_ID_MISMATCH')
  const record = await createNarRecord({ ...input, keyId: identity.keyId, secret })
  const seal = createNarV2Seal({ format: 'nzila.nar.seal.v2', domain: 'nzila.nar.record', signatureAlgorithm: 'hmac-sha256', hashAlgorithm: 'sha256',
    organizationId: record.organizationId, recordHash: record.seal.hash, previousHash: record.seal.previousHash ?? null,
    signedAt: options?.signedAt ?? record.createdAt, identity }, secret)
  if (governance && !validGovernance(governance)) throw Error('NAR_V2_GOVERNANCE_BINDING_INVALID')
  return { format: 'nzila.nar.record.v2', record, seal, ...(governance ? { ...governance, governanceSignature: governanceMac(seal, governance, secret).toString('hex') } : {}) }
}
export async function verifyNarV2RecordEnvelope(value: unknown, identity: NarV2ProviderIdentity, secret: string): Promise<NarSealCryptographicResult> {
  const invalid: NarSealCryptographicResult = { valid: false, format: 'v2', identityBinding: 'unverified', error: 'format_invalid', governingAuthority: 'not_evaluated', providerVerified: false, sourceActivated: false }
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype,null].includes(Object.getPrototypeOf(value))) return invalid
    const own=Reflect.ownKeys(value)
    if (![3,6,7].includes(own.length) || own.some(key=>typeof key!=='string'||!['format','record','seal','governanceVersionId','governanceContentSha256','governanceSignature','preparedIntentSha256'].includes(key)
      ||Object.getOwnPropertyDescriptor(value,key)?.get!==undefined||Object.getOwnPropertyDescriptor(value,key)?.set!==undefined) ||
      !Object.hasOwn(value, 'record') || !Object.hasOwn(value, 'seal') || !('format' in value) || value.format !== 'nzila.nar.record.v2') return invalid
    const envelope = value as NarV2RecordEnvelope, record = envelope.record
    if (!record || !record.seal || record.seal.keyId !== identity.keyId || record.seal.signedAt !== record.createdAt ||
        computeNarHash(record) !== record.seal.hash) return { ...invalid, error: 'binding_mismatch' }
    const checked = verifyNarV2Seal(envelope.seal, { organizationId: record.organizationId, recordHash: record.seal.hash,
      previousHash: record.seal.previousHash ?? null, identity }, secret)
    if (!checked.valid) return checked
    if(own.length>=6){
      if(!validGovernance(envelope)||(own.length===7&&envelope.preparedIntentSha256===undefined)||typeof envelope.governanceSignature!=='string'||!/^[a-f0-9]{64}$/.test(envelope.governanceSignature)||
          !timingSafeEqual(governanceMac(envelope.seal,envelope as NarV2GovernanceBinding,secret),Buffer.from(envelope.governanceSignature,'hex')))return {...invalid,error:'binding_mismatch'}
    }
    const legacy = await verifyLegacyNarRecordCryptographically(record, { organizationId: record.organizationId, recordHash: record.seal.hash, keyId: identity.keyId }, secret)
    return legacy.valid ? checked : { ...invalid, error: 'signature_invalid' }
  } catch { return invalid }
}

const validGovernance=(v:{governanceVersionId?:unknown;governanceContentSha256?:unknown;preparedIntentSha256?:unknown})=>typeof v.governanceVersionId==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v.governanceVersionId)
 &&typeof v.governanceContentSha256==='string'&&/^[a-f0-9]{64}$/.test(v.governanceContentSha256)
 &&(v.preparedIntentSha256===undefined||typeof v.preparedIntentSha256==='string'&&/^[a-f0-9]{64}$/.test(v.preparedIntentSha256))
const governanceMac=(seal:NarV2Seal,v:NarV2GovernanceBinding,secret:string)=>createHmac('sha256',secret).update(JSON.stringify(v.preparedIntentSha256===undefined?['nzila.nar.governance.v1',seal.signature,v.governanceVersionId,v.governanceContentSha256]:['nzila.nar.governance.v2',seal.signature,v.governanceVersionId,v.governanceContentSha256,v.preparedIntentSha256]),'utf8').digest()
