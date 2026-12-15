import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createNarRecord } from '../record'
import type { NarRecord } from '../types'
import { uploadNarToAzureImmutableBlob, verifyNarAzureObject } from './azure-blob'

const m = vi.hoisted(() => ({
  getBlockBlobClient: vi.fn(), getProperties: vi.fn(), downloadToBuffer: vi.fn(),
  createIfNotExists: vi.fn(), uploadData: vi.fn(), setImmutabilityPolicy: vi.fn(), setLegalHold: vi.fn(),
}))
vi.mock('@azure/storage-blob', () => ({
  BlobServiceClient: { fromConnectionString: () => ({
    getContainerClient: () => ({
      containerName: 'audit-records', createIfNotExists: m.createIfNotExists, getBlockBlobClient: m.getBlockBlobClient,
    }),
  }) },
}))

const until = '2099-01-01T00:00:00.000Z'
const path = 'org-1/2026/12/10/record-1.nar.json'
let original: NarRecord
let ledger: NarRecord

beforeEach(async () => {
  vi.resetAllMocks()
  vi.stubEnv('AZURE_STORAGE_CONNECTION_STRING', 'AccountName=unitstorage')
  vi.stubEnv('NAR_AUDIT_CONTAINER_NAME', 'audit-records')
  vi.stubEnv('NAR_SIGNING_SECRET', 'unit-signing-secret')
  vi.stubEnv('NAR_SIGNING_KEY_ID', 'unit-current')
  vi.stubEnv('NAR_LEGAL_HOLD', 'true')
  vi.stubEnv('NAR_IMMUTABILITY_LOCK_MODE', 'locked')
  const input = {
    decision: {
      id: 'decision-1', organizationId: 'org-1', domain: 'platform' as const,
      actor: { id: 'actor-1', type: 'user' as const },
      resourceId: 'resource-1', resourceType: 'workflow',
      policy: { id: 'platform.workflow.authorization', version: '1.0.0', domain: 'platform' },
      input: { id: 'activity-1' }, outcome: { status: 'approved' as const },
      createdAt: '2026-12-10T12:00:00.123Z',
    },
    decisionType: 'platform.workflow.executed', actionType: 'workflow:execute',
    isGenesis: true, keyId: 'unit-current', secret: 'unit-signing-secret',
    recordId: 'record-1', createdAt: '2026-12-10T12:00:00.123Z',
  }
  original = await createNarRecord(input)
  ledger = await createNarRecord({ ...input, storage: {
    type: 'azure_blob', immutable: true, retentionUntil: until, uri: `https://unitstorage.blob.core.windows.net/audit-records/${path}`,
  } })
  const bytes = Buffer.from(JSON.stringify(original))
  m.getBlockBlobClient.mockReturnValue({
    getProperties: m.getProperties, downloadToBuffer: m.downloadToBuffer,
    uploadData: m.uploadData, setImmutabilityPolicy: m.setImmutabilityPolicy, setLegalHold: m.setLegalHold,
  })
  m.getProperties.mockResolvedValue({
    etag: '"generation-7"', contentLength: bytes.length, immutabilityPolicyMode: 'Locked',
    immutabilityPolicyExpiresOn: new Date(until), legalHold: true,
  })
  m.downloadToBuffer.mockResolvedValue(bytes)
})

afterEach(() => vi.unstubAllEnvs())

it('reads and authenticates the original object against the storage-bound ledger and live provider policy', async () => {
  await expect(verifyNarAzureObject(ledger)).resolves.toEqual({ status: 'verified' })
  expect(m.getBlockBlobClient).toHaveBeenCalledExactlyOnceWith(path)
  expect(m.downloadToBuffer).toHaveBeenCalledExactlyOnceWith(
    0, Buffer.byteLength(JSON.stringify(original)), { conditions: { ifMatch: '"generation-7"' } },
  )
})

it('does not retrieve an object outside the configured account and path', async () => {
  if (!ledger.storage) throw new Error('Expected ledger storage binding')
  ledger.storage.uri = 'https://another-account.invalid/other/object'
  await expect(verifyNarAzureObject(ledger)).resolves.toMatchObject({ status: 'unavailable' })
  expect(m.getBlockBlobClient).not.toHaveBeenCalled()
})

it.each([['Unlocked', until, true], ['Locked', '2098-01-01T00:00:00.000Z', true], ['Locked', until, false]])(
  'refuses policy mode %s, deadline %s, hold %s when the configured policy is not met', async (mode, deadline, legalHold) => {
    m.getProperties.mockResolvedValue({ immutabilityPolicyMode: mode, immutabilityPolicyExpiresOn: new Date(deadline), legalHold })
    await expect(verifyNarAzureObject(ledger)).resolves.toEqual({ status: 'conflict', reason: 'PROVIDER_OBJECT_RETENTION_UNVERIFIED' })
    expect(m.downloadToBuffer).not.toHaveBeenCalled()
  },
)

it.each([
  ['content', 'PROVIDER_OBJECT_CONTENT_MISMATCH'],
  ['signature', 'PROVIDER_OBJECT_SEAL_INVALID'],
])('refuses a same-size alteration to the %s', async (part, reason) => {
  const changed = part === 'content'
    ? { ...original, actorId: 'actor-2' } : { ...original, seal: { ...original.seal, signature: '0'.repeat(64) } }
  m.downloadToBuffer.mockResolvedValue(Buffer.from(JSON.stringify(changed)))
  await expect(verifyNarAzureObject(ledger)).resolves.toEqual({ status: 'conflict', reason })
})

it('distinguishes a missing object from a temporary provider outage', async () => {
  m.getProperties.mockRejectedValueOnce(Object.assign(new Error('object not found'), { statusCode: 404 }))
  await expect(verifyNarAzureObject(ledger)).resolves.toEqual({ status: 'conflict', reason: 'PROVIDER_OBJECT_MISSING' })
  m.downloadToBuffer.mockRejectedValueOnce(Object.assign(new Error('provider busy'), { statusCode: 503 }))
  await expect(verifyNarAzureObject(ledger)).resolves.toEqual({ status: 'unavailable', reason: 'PROVIDER_OBJECT_READ_UNAVAILABLE' })
})

it('issues an immutable storage receipt only after locked policy and exact conditional content readback', async () => {
  const bytes = Buffer.from(JSON.stringify(original))
  const receipt = await uploadNarToAzureImmutableBlob(original)
  expect(receipt).toEqual({
    type: 'azure_blob', immutable: true, retentionUntil: '2033-12-10T12:00:01.000Z',
    uri: `https://unitstorage.blob.core.windows.net/audit-records/${path}`,
  })
  expect(m.uploadData).toHaveBeenCalledExactlyOnceWith(bytes, {
    blobHTTPHeaders: { blobContentType: 'application/json; charset=utf-8' }, conditions: { ifNoneMatch: '*' },
  })
  expect(m.setImmutabilityPolicy).toHaveBeenLastCalledWith({
    expiriesOn: new Date(receipt.retentionUntil), policyMode: 'Locked',
  })
  expect(m.setLegalHold).toHaveBeenCalledExactlyOnceWith(true)
  expect(m.downloadToBuffer).toHaveBeenCalledExactlyOnceWith(
    0, bytes.length, { conditions: { ifMatch: '"generation-7"' } },
  )
  expect(m.getProperties.mock.invocationCallOrder[0]).toBeGreaterThan(m.setLegalHold.mock.invocationCallOrder[0])
})

it('refuses an unlocked configuration before any provider mutation', async () => {
  vi.stubEnv('NAR_IMMUTABILITY_LOCK_MODE', 'unlocked')
  await expect(uploadNarToAzureImmutableBlob(original)).rejects.toThrow('NAR_IMMUTABLE_STORAGE_REQUIRES_LOCKED_POLICY')
  expect(m.createIfNotExists).not.toHaveBeenCalled()
  expect(m.uploadData).not.toHaveBeenCalled()
})

it.each([
  { immutabilityPolicyMode: 'Unlocked', immutabilityPolicyExpiresOn: new Date(until), legalHold: true },
  { immutabilityPolicyMode: 'Locked', immutabilityPolicyExpiresOn: new Date('2027-01-01T00:00:00Z'), legalHold: true },
  { immutabilityPolicyMode: 'Locked', immutabilityPolicyExpiresOn: new Date(until), legalHold: false },
])('refuses an acknowledged upload with unverified provider retention: %j', async (props) => {
  m.getProperties.mockResolvedValueOnce(props)
  await expect(uploadNarToAzureImmutableBlob(original)).rejects.toThrow('NAR_IMMUTABLE_STORAGE_RETENTION_UNVERIFIED')
  expect(m.uploadData).toHaveBeenCalledOnce()
  expect(m.downloadToBuffer).not.toHaveBeenCalled()
})

it('refuses a same-size alteration and a temporary readback failure after upload', async () => {
  const changed = Buffer.from(JSON.stringify(original))
  changed[0] ^= 1
  m.downloadToBuffer.mockResolvedValueOnce(changed)
  await expect(uploadNarToAzureImmutableBlob(original)).rejects.toThrow('NAR_IMMUTABLE_STORAGE_CONTENT_UNVERIFIED')
  m.downloadToBuffer.mockRejectedValueOnce(new Error('provider read unavailable'))
  await expect(uploadNarToAzureImmutableBlob(original)).rejects.toThrow('provider read unavailable')
})

it('refuses missing version evidence before reading provider content', async () => {
  m.getProperties.mockResolvedValueOnce({
    contentLength: Buffer.byteLength(JSON.stringify(original)), immutabilityPolicyMode: 'Locked',
    immutabilityPolicyExpiresOn: new Date(until), legalHold: true,
  })
  await expect(uploadNarToAzureImmutableBlob(original)).rejects.toThrow('NAR_IMMUTABLE_STORAGE_CONTENT_UNVERIFIED')
  expect(m.downloadToBuffer).not.toHaveBeenCalled()
})
