import { isDeepStrictEqual } from 'node:util'
import { BlobServiceClient, StorageSharedKeyCredential } from '@azure/storage-blob'
import type { NarRecord, NarStorageRef } from '../types'
import { verifyNarRecord } from '../record'
import { canonicalStringify } from '../hash'

const DEFAULT_RETENTION_YEARS = 7

function requiredEnv(name: string): string {
  const value = process.env[name]
  if (!value || value.trim().length === 0) {
    throw new Error(`Missing env: ${name}`)
  }
  return value
}

function getBlobServiceClient(): BlobServiceClient {
  const connectionString = process.env.AZURE_STORAGE_CONNECTION_STRING
  if (connectionString && connectionString.trim().length > 0) {
    return BlobServiceClient.fromConnectionString(connectionString)
  }

  const accountName = requiredEnv('AZURE_STORAGE_ACCOUNT_NAME')
  const accountKey = requiredEnv('AZURE_STORAGE_ACCOUNT_KEY')
  return new BlobServiceClient(
    `https://${accountName}.blob.core.windows.net`,
    new StorageSharedKeyCredential(accountName, accountKey),
  )
}

function toRetentionUntil(createdAtIso: string, retentionYears: number): string {
  const createdAt = new Date(createdAtIso)
  const retention = new Date(createdAt)
  retention.setUTCFullYear(retention.getUTCFullYear() + retentionYears)
  // Azure sends the deadline at HTTP-date precision; never round retention down.
  return new Date(Math.ceil(retention.getTime() / 1000) * 1000).toISOString()
}

function getBlobPath(record: NarRecord): string {
  const yyyy = record.createdAt.slice(0, 4)
  const mm = record.createdAt.slice(5, 7)
  const dd = record.createdAt.slice(8, 10)
  return `${record.organizationId}/${yyyy}/${mm}/${dd}/${record.id}.nar.json`
}

function getContainerName(): string {
  return process.env.NAR_AUDIT_CONTAINER_NAME ?? process.env.AZURE_STORAGE_CONTAINER_NAME ?? 'audit-records'
}

function getAccountNameForUri(): string {
  const fromConn = process.env.AZURE_STORAGE_CONNECTION_STRING
  if (fromConn && fromConn.includes('AccountName=')) {
    const part = fromConn.split(';').find((item) => item.startsWith('AccountName='))
    if (part) return part.replace('AccountName=', '')
  }
  return requiredEnv('AZURE_STORAGE_ACCOUNT_NAME')
}

/** The immutable writer may not downgrade to an unlocked Azure policy. */
export async function uploadNarToAzureImmutableBlob(record: NarRecord, retentionYears = DEFAULT_RETENTION_YEARS, canonicalPayload = false): Promise<NarStorageRef> {
  if ((process.env.NAR_IMMUTABILITY_LOCK_MODE ?? 'locked').toLowerCase() !== 'locked') {
    throw new Error('NAR_IMMUTABLE_STORAGE_REQUIRES_LOCKED_POLICY')
  }
  if (!Number.isSafeInteger(retentionYears) || retentionYears < 1) {
    throw new Error('NAR_IMMUTABLE_STORAGE_RETENTION_INVALID')
  }
  const retentionUntil = toRetentionUntil(record.createdAt, retentionYears)
  if (Date.parse(retentionUntil) <= Date.now()) {
    throw new Error('NAR_IMMUTABLE_STORAGE_RETENTION_INVALID')
  }
  const service = getBlobServiceClient()
  const container = service.getContainerClient(getContainerName())
  await container.createIfNotExists()

  const blobPath = getBlobPath(record)
  const blob = container.getBlockBlobClient(blobPath)

  const payload = Buffer.from(canonicalPayload?canonicalStringify(record):JSON.stringify(record), 'utf8')
  let uploadedVersion: string | undefined
  try {
    const uploaded = await blob.upload(payload, payload.length, {
      blobHTTPHeaders: { blobContentType: 'application/json; charset=utf-8' },
      conditions: { ifNoneMatch: '*' },
      // Put Blob commits content, locked retention and the configured hold in one provider operation.
      // This SDK's parallel uploadData API does not expose these policy options.
      immutabilityPolicy: { expiriesOn: new Date(retentionUntil), policyMode: 'Locked' },
      legalHold: (process.env.NAR_LEGAL_HOLD ?? 'true').toLowerCase() === 'true',
    })
    uploadedVersion = uploaded.versionId
  } catch (error) {
    // A previous attempt may have completed remotely before its readback failed.
    // Only an explicit create-only conflict permits readback; never overwrite it.
    if (!isExistingBlobConflict(error)) throw error
  }

  // A provider write acknowledgement is not proof of immutability or of content.
  // Read back the live policy and the exact uploaded bytes before issuing a receipt.
  const props = await (uploadedVersion ? blob.withVersion(uploadedVersion) : blob).getProperties()
  const retentionFailure=requiredRetentionFailure(props,Date.parse(retentionUntil))
  if(retentionFailure)throw new NarImmutableStorageRetentionError(retentionFailure)
  if (!props.etag || props.contentLength !== payload.length) {
    throw new Error('NAR_IMMUTABLE_STORAGE_CONTENT_UNVERIFIED')
  }
  if (!validVersion(props.versionId) || (uploadedVersion && props.versionId !== uploadedVersion)) {
    throw new Error('NAR_IMMUTABLE_STORAGE_OBJECT_IDENTITY_UNVERIFIED')
  }
  const observed = await blob.withVersion(props.versionId).downloadToBuffer(0, payload.length, { conditions: { ifMatch: props.etag } })
  if (!payload.equals(observed)) {
    throw new Error('NAR_IMMUTABLE_STORAGE_CONTENT_UNVERIFIED')
  }

  const account = getAccountNameForUri()
  const uri = `https://${account}.blob.core.windows.net/${container.containerName}/${blobPath}?versionid=${encodeURIComponent(props.versionId)}`

  return {
    type: 'azure_blob',
    uri,
    immutable: true,
    retentionUntil,
  }
}

function validVersion(version: unknown): version is string {
  return typeof version === 'string' && version.length > 0 && version.length <= 512 && !/[\u0000-\u001f\u007f]/.test(version)
}

function isExistingBlobConflict(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('statusCode' in error) || !('code' in error)) return false
  return (error.statusCode === 409 && error.code === 'BlobAlreadyExists') ||
    (error.statusCode === 412 && error.code === 'ConditionNotMet')
}

type NarProviderRetentionFailure = 'POLICY_UNLOCKED' | 'RETENTION_TOO_SHORT' | 'LEGAL_HOLD_MISSING'
/** The stable public error remains compatible; qualification may retain this redacted observation. */
export class NarImmutableStorageRetentionError extends Error {
  constructor(readonly policyFailure:NarProviderRetentionFailure){super('NAR_IMMUTABLE_STORAGE_RETENTION_UNVERIFIED');this.name='NarImmutableStorageRetentionError'}
}
function requiredRetentionFailure(props: {
  immutabilityPolicyMode?: string
  immutabilityPolicyExpiresOn?: Date
  legalHold?: boolean
}, requiredUntil: number): NarProviderRetentionFailure | null {
  if(props.immutabilityPolicyMode!=='Locked')return 'POLICY_UNLOCKED'
  const expires = props.immutabilityPolicyExpiresOn?.getTime()
  if(expires===undefined||!Number.isFinite(expires)||expires<requiredUntil||expires<=Date.now())return 'RETENTION_TOO_SHORT'
  if((process.env.NAR_LEGAL_HOLD??'true').toLowerCase()==='true'&&props.legalHold!==true)return 'LEGAL_HOLD_MISSING'
  return null
}

type ObjectVerification =
  | { status: 'verified' }
  | { status: 'unavailable' | 'conflict'; reason: string }

/** An explicit exact credential never falls back to ambient legacy resolution.
 * The retained original is additionally required when a prepared record was
 * signed by a different, separately authenticated historical credential. */
export interface NarAzureObjectVerificationOptions { secret: string; original?: NarRecord; policyFailureReasons?: boolean }
/** Read back the original pre-storage object for an already authenticated ledger record. */
export async function verifyNarAzureObject(record: NarRecord, options?: NarAzureObjectVerificationOptions): Promise<ObjectVerification> {
  if(options!==undefined&&(typeof options.secret!=='string'||!options.secret.trim()))return {status:'unavailable',reason:'LEDGER_SIGNING_KEY_UNAVAILABLE'}
  const { storage, ...ledgerOriginal } = record
  let original=ledgerOriginal
  if(options?.original){
    const {seal:_originalSeal,storage:originalStorage,...before}=options.original
    const {seal:_finalSeal,...after}=ledgerOriginal
    if(originalStorage!==undefined||!isDeepStrictEqual(JSON.parse(JSON.stringify(before)),JSON.parse(JSON.stringify(after)))||
      !(await verifyNarRecord(options.original,options.secret)).valid)return {status:'conflict',reason:'PROVIDER_OBJECT_ORIGINAL_BINDING_INVALID'}
    original=options.original
  }
  if (storage?.type !== 'azure_blob' || storage.immutable !== true) {
    return { status: 'conflict', reason: 'PROVIDER_OBJECT_IMMUTABLE_REFERENCE_REQUIRED' }
  }
  const requiredUntil = Date.parse(storage.retentionUntil)
  if (!Number.isFinite(requiredUntil)) return { status: 'conflict', reason: 'PROVIDER_OBJECT_RETENTION_INVALID' }

  let bytes: Buffer
  try {
    const container = getContainerName()
    const path = getBlobPath(record)
    const expectedUri = `https://${getAccountNameForUri()}.blob.core.windows.net/${container}/${path}`
    // An authenticated historical reference for a different account still needs the correct provider configuration.
    let version: string | undefined
    if (storage.uri !== expectedUri) {
      const prefix = expectedUri + '?versionid='
      if (!storage.uri.startsWith(prefix)) return { status: 'unavailable', reason: 'PROVIDER_OBJECT_LOCATION_UNAVAILABLE' }
      try { version = decodeURIComponent(storage.uri.slice(prefix.length)) }
      catch { return { status: 'conflict', reason: 'PROVIDER_OBJECT_IDENTITY_INVALID' } }
      if (!validVersion(version) || storage.uri !== prefix + encodeURIComponent(version)) {
        return { status: 'conflict', reason: 'PROVIDER_OBJECT_IDENTITY_INVALID' }
      }
    }
    const base = getBlobServiceClient().getContainerClient(container).getBlockBlobClient(path)
    const blob = version ? base.withVersion(version) : base
    const props = await blob.getProperties()
    if (version && props.versionId !== version) return { status: 'conflict', reason: 'PROVIDER_OBJECT_IDENTITY_MISMATCH' }
    const retentionFailure=requiredRetentionFailure(props,requiredUntil)
    if(retentionFailure)return {status:'conflict',reason:options?.policyFailureReasons?'PROVIDER_OBJECT_'+retentionFailure:'PROVIDER_OBJECT_RETENTION_UNVERIFIED'}
    if (!props.etag) return { status: 'unavailable', reason: 'PROVIDER_OBJECT_ETAG_UNAVAILABLE' }
    const expectedLength = Buffer.byteLength(JSON.stringify(original), 'utf8')
    if (props.contentLength !== expectedLength) return { status: 'conflict', reason: 'PROVIDER_OBJECT_CONTENT_MISMATCH' }
    const observed = validVersion(props.versionId) ? base.withVersion(props.versionId) : blob
    bytes = await observed.downloadToBuffer(0, expectedLength, { conditions: { ifMatch: props.etag } })
    if (bytes.length !== expectedLength) return { status: 'conflict', reason: 'PROVIDER_OBJECT_CONTENT_MISMATCH' }
  } catch (error) {
    const statusCode = error && typeof error === 'object' && 'statusCode' in error ? error.statusCode : undefined
    return statusCode === 404
      ? { status: 'conflict', reason: 'PROVIDER_OBJECT_MISSING' }
      : { status: 'unavailable', reason: 'PROVIDER_OBJECT_READ_UNAVAILABLE' }
  }

  let candidate: unknown
  try {
    candidate = JSON.parse(bytes.toString('utf8'))
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    return { status: 'conflict', reason: 'PROVIDER_OBJECT_CONTENT_MISMATCH' }
  }
  const seal = candidate && typeof candidate === 'object' && 'seal' in candidate ? candidate.seal : null
  if (!seal || typeof seal !== 'object' || !('hash' in seal) || !('signature' in seal) ||
      typeof seal.hash !== 'string' || typeof seal.signature !== 'string') {
    return { status: 'conflict', reason: 'PROVIDER_OBJECT_CONTENT_MISMATCH' }
  }
  const expected: NarRecord = { ...original, seal: { ...original.seal, hash: seal.hash, signature: seal.signature } }
  if (!isDeepStrictEqual(candidate, JSON.parse(JSON.stringify(expected)))) {
    return { status: 'conflict', reason: 'PROVIDER_OBJECT_CONTENT_MISMATCH' }
  }
  const verification = await verifyNarRecord(expected,options?.secret)
  if (verification.keyStatus === 'unavailable') return { status: 'unavailable', reason: 'LEDGER_SIGNING_KEY_UNAVAILABLE' }
  return verification.valid ? { status: 'verified' } : { status: 'conflict', reason: 'PROVIDER_OBJECT_SEAL_INVALID' }
}
