import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createNarRecord } from '../record'
import type { NarRecord } from '../types'
import { verifyNarAzureObject } from './azure-blob'

const m = vi.hoisted(() => ({
  getBlockBlobClient: vi.fn(), getProperties: vi.fn(), downloadToBuffer: vi.fn(),
}))
vi.mock('@azure/storage-blob', () => ({
  BlobServiceClient: { fromConnectionString: () => ({
    getContainerClient: () => ({ getBlockBlobClient: m.getBlockBlobClient }),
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
  m.getBlockBlobClient.mockReturnValue({ getProperties: m.getProperties, downloadToBuffer: m.downloadToBuffer })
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
