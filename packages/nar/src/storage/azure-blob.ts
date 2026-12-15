import { isDeepStrictEqual } from 'node:util'
import { BlobServiceClient, BlockBlobClient, StorageSharedKeyCredential } from '@azure/storage-blob'
import type { NarRecord, NarStorageRef } from '../types'
import { verifyNarRecord } from '../record'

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

async function enforceImmutability(
  blob: BlockBlobClient,
  retentionUntil: Date,
): Promise<void> {
  const expiresOn = new Date(retentionUntil)

  await blob.setImmutabilityPolicy({
    expiriesOn: expiresOn,
    policyMode: 'Unlocked',
  })

  await blob.setImmutabilityPolicy({
    expiriesOn: expiresOn,
    policyMode: 'Locked',
  })

  if ((process.env.NAR_LEGAL_HOLD ?? 'true').toLowerCase() === 'true') {
    await blob.setLegalHold(true)
  }
}

/** The immutable writer may not downgrade to an unlocked Azure policy. */
export async function uploadNarToAzureImmutableBlob(record: NarRecord, retentionYears = DEFAULT_RETENTION_YEARS): Promise<NarStorageRef> {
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

  const payload = Buffer.from(JSON.stringify(record), 'utf8')
  let uploaded = false
  try {
    await blob.uploadData(payload, {
      blobHTTPHeaders: { blobContentType: 'application/json; charset=utf-8' },
      conditions: { ifNoneMatch: '*' },
    })
    uploaded = true
  } catch (error) {
    // A previous attempt may have completed remotely before its readback failed.
    // Only an explicit create-only conflict permits readback; never overwrite it.
    if (!isExistingBlobConflict(error)) throw error
  }

  if (uploaded) await enforceImmutability(blob, new Date(retentionUntil))

  // A provider write acknowledgement is not proof of immutability or of content.
  // Read back the live policy and the exact uploaded bytes before issuing a receipt.
  const props = await blob.getProperties()
  if (!hasRequiredRetention(props, Date.parse(retentionUntil))) {
    throw new Error('NAR_IMMUTABLE_STORAGE_RETENTION_UNVERIFIED')
  }
  if (!props.etag || props.contentLength !== payload.length) {
    throw new Error('NAR_IMMUTABLE_STORAGE_CONTENT_UNVERIFIED')
  }
  const observed = await blob.downloadToBuffer(0, payload.length, { conditions: { ifMatch: props.etag } })
  if (!payload.equals(observed)) {
    throw new Error('NAR_IMMUTABLE_STORAGE_CONTENT_UNVERIFIED')
  }

  const account = getAccountNameForUri()
  const uri = `https://${account}.blob.core.windows.net/${container.containerName}/${blobPath}`

  return {
    type: 'azure_blob',
    uri,
    immutable: true,
    retentionUntil,
  }
}

function isExistingBlobConflict(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('statusCode' in error) || !('code' in error)) return false
  return (error.statusCode === 409 && error.code === 'BlobAlreadyExists') ||
    (error.statusCode === 412 && error.code === 'ConditionNotMet')
}

function hasRequiredRetention(props: {
  immutabilityPolicyMode?: string
  immutabilityPolicyExpiresOn?: Date
  legalHold?: boolean
}, requiredUntil: number): boolean {
  const expires = props.immutabilityPolicyExpiresOn?.getTime()
  return props.immutabilityPolicyMode === 'Locked' && expires !== undefined &&
    Number.isFinite(expires) && expires >= requiredUntil && expires > Date.now() &&
    ((process.env.NAR_LEGAL_HOLD ?? 'true').toLowerCase() !== 'true' || props.legalHold === true)
}

type ObjectVerification =
  | { status: 'verified' }
  | { status: 'unavailable' | 'conflict'; reason: string }

/** Read back the original pre-storage object for an already authenticated ledger record. */
export async function verifyNarAzureObject(record: NarRecord): Promise<ObjectVerification> {
  const { storage, ...original } = record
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
    if (storage.uri !== expectedUri) return { status: 'unavailable', reason: 'PROVIDER_OBJECT_LOCATION_UNAVAILABLE' }
    const blob = getBlobServiceClient().getContainerClient(container).getBlockBlobClient(path)
    const props = await blob.getProperties()
    if (!hasRequiredRetention(props, requiredUntil)) {
      return { status: 'conflict', reason: 'PROVIDER_OBJECT_RETENTION_UNVERIFIED' }
    }
    if (!props.etag) return { status: 'unavailable', reason: 'PROVIDER_OBJECT_ETAG_UNAVAILABLE' }
    const expectedLength = Buffer.byteLength(JSON.stringify(original), 'utf8')
    if (props.contentLength !== expectedLength) return { status: 'conflict', reason: 'PROVIDER_OBJECT_CONTENT_MISMATCH' }
    bytes = await blob.downloadToBuffer(0, expectedLength, { conditions: { ifMatch: props.etag } })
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
  const verification = await verifyNarRecord(expected)
  if (verification.keyStatus === 'unavailable') return { status: 'unavailable', reason: 'LEDGER_SIGNING_KEY_UNAVAILABLE' }
  return verification.valid ? { status: 'verified' } : { status: 'conflict', reason: 'PROVIDER_OBJECT_SEAL_INVALID' }
}
