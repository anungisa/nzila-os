import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createNarRecord } from '../record'
import type { NarRecord } from '../types'
import { canonicalStringify } from '../hash'
import { uploadNarToAzureImmutableBlob, verifyNarAzureObject, NarImmutableStorageRetentionError } from './azure-blob'

const m = vi.hoisted(() => ({
  getBlockBlobClient: vi.fn(), getProperties: vi.fn(), downloadToBuffer: vi.fn(),
  createIfNotExists: vi.fn(), upload: vi.fn(), withVersion: vi.fn(), setImmutabilityPolicy: vi.fn(), setLegalHold: vi.fn(),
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
  const blob = {
    getProperties: m.getProperties, downloadToBuffer: m.downloadToBuffer,
    upload: m.upload, withVersion: m.withVersion, setImmutabilityPolicy: m.setImmutabilityPolicy, setLegalHold: m.setLegalHold,
  }
  m.getBlockBlobClient.mockReturnValue(blob)
  m.withVersion.mockReturnValue(blob)
  m.upload.mockResolvedValue({ versionId: 'version-7' })
  m.getProperties.mockResolvedValue({
    etag: '"generation-7"', versionId: 'version-7', contentLength: bytes.length, immutabilityPolicyMode: 'Locked',
    immutabilityPolicyExpiresOn: new Date(until), legalHold: true,
  })
  m.downloadToBuffer.mockResolvedValue(bytes)
})

afterEach(() => vi.unstubAllEnvs())
it('uses stable prepared-object bytes across JSONB property reordering and verifies the original signer after receipt rotation',async()=>{
 const stable=Buffer.from(canonicalStringify(original));m.downloadToBuffer.mockResolvedValue(stable)
 await uploadNarToAzureImmutableBlob(original,7,true)
 // Reorder only top-level keys, retaining every nested signed member.
 const jsonbOriginal=Object.fromEntries(Object.entries(original).reverse()) as unknown as NarRecord
 await uploadNarToAzureImmutableBlob(jsonbOriginal,7,true)
 expect(m.upload.mock.calls[0][0]).toEqual(m.upload.mock.calls[1][0])
 const rotated={...ledger,seal:{...ledger.seal,keyId:'rotated-key'}}
 await expect(verifyNarAzureObject(rotated,{original:jsonbOriginal,secret:'unit-signing-secret'})).resolves.toEqual({status:'verified'})
 await expect(verifyNarAzureObject(rotated,{original:jsonbOriginal,secret:'wrong-key'})).resolves.toMatchObject({status:'conflict'})
})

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

it('reads a version-bound reference through the exact version client and conditional ETag', async () => {
  if (!ledger.storage) throw new Error('Expected ledger storage binding')
  ledger.storage.uri += '?versionid=version-7'
  await expect(verifyNarAzureObject(ledger)).resolves.toEqual({ status: 'verified' })
  expect(m.withVersion).toHaveBeenCalledWith('version-7')
  expect(m.downloadToBuffer).toHaveBeenCalledExactlyOnceWith(
    0, Buffer.byteLength(JSON.stringify(original)), { conditions: { ifMatch: '"generation-7"' } },
  )
})

it.each(['', 'version-7&comp=snapshot', '%broken'])('refuses a malformed version locator %s before accessing the provider', async version => {
  if (!ledger.storage) throw new Error('Expected ledger storage binding')
  ledger.storage.uri += '?versionid=' + version
  await expect(verifyNarAzureObject(ledger)).resolves.toEqual({ status: 'conflict', reason: 'PROVIDER_OBJECT_IDENTITY_INVALID' })
  expect(m.getBlockBlobClient).not.toHaveBeenCalled()
})

it('refuses a provider response for another version instead of authenticating the wrong object', async () => {
  if (!ledger.storage) throw new Error('Expected ledger storage binding')
  ledger.storage.uri += '?versionid=another-version'
  await expect(verifyNarAzureObject(ledger)).resolves.toEqual({ status: 'conflict', reason: 'PROVIDER_OBJECT_IDENTITY_MISMATCH' })
  expect(m.downloadToBuffer).not.toHaveBeenCalled()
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
    uri: `https://unitstorage.blob.core.windows.net/audit-records/${path}?versionid=version-7`,
  })
  expect(m.upload).toHaveBeenCalledExactlyOnceWith(bytes, bytes.length, {
    blobHTTPHeaders: { blobContentType: 'application/json; charset=utf-8' }, conditions: { ifNoneMatch: '*' },
    immutabilityPolicy: { expiriesOn: new Date(receipt.retentionUntil), policyMode: 'Locked' }, legalHold: true,
  })
  expect(m.setImmutabilityPolicy).not.toHaveBeenCalled()
  expect(m.setLegalHold).not.toHaveBeenCalled()
  expect(m.downloadToBuffer).toHaveBeenCalledExactlyOnceWith(
    0, bytes.length, { conditions: { ifMatch: '"generation-7"' } },
  )
  expect(m.getProperties.mock.invocationCallOrder[0]).toBeGreaterThan(m.upload.mock.invocationCallOrder[0])
})

it('refuses an unlocked configuration before any provider mutation', async () => {
  vi.stubEnv('NAR_IMMUTABILITY_LOCK_MODE', 'unlocked')
  await expect(uploadNarToAzureImmutableBlob(original)).rejects.toThrow('NAR_IMMUTABLE_STORAGE_REQUIRES_LOCKED_POLICY')
  expect(m.createIfNotExists).not.toHaveBeenCalled()
  expect(m.upload).not.toHaveBeenCalled()
})

it.each([undefined, 'another-version'])('does not issue a new storage receipt with unverified version identity %s', async versionId => {
  m.getProperties.mockResolvedValueOnce({
    etag: '"generation-7"', versionId, contentLength: Buffer.byteLength(JSON.stringify(original)),
    immutabilityPolicyMode: 'Locked', immutabilityPolicyExpiresOn: new Date(until), legalHold: true,
  })
  await expect(uploadNarToAzureImmutableBlob(original)).rejects.toThrow('NAR_IMMUTABLE_STORAGE_OBJECT_IDENTITY_UNVERIFIED')
  expect(m.downloadToBuffer).not.toHaveBeenCalled()
})

it.each([
  { immutabilityPolicyMode: 'Unlocked', immutabilityPolicyExpiresOn: new Date(until), legalHold: true },
  { immutabilityPolicyMode: 'Locked', immutabilityPolicyExpiresOn: new Date('2027-01-01T00:00:00Z'), legalHold: true },
  { immutabilityPolicyMode: 'Locked', immutabilityPolicyExpiresOn: new Date(until), legalHold: false },
])('refuses an acknowledged upload with unverified provider retention: %j', async (props) => {
  m.getProperties.mockResolvedValueOnce(props)
  await expect(uploadNarToAzureImmutableBlob(original)).rejects.toThrow('NAR_IMMUTABLE_STORAGE_RETENTION_UNVERIFIED')
  expect(m.upload).toHaveBeenCalledOnce()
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

it.each([
  { statusCode: 409, code: 'BlobAlreadyExists' },
  { statusCode: 412, code: 'ConditionNotMet' },
])('recovers a prior locked upload after lost readback with exact conditional bytes: %j', async (conflict) => {
  m.downloadToBuffer.mockRejectedValueOnce(new Error('readback interrupted'))
  await expect(uploadNarToAzureImmutableBlob(original)).rejects.toThrow('readback interrupted')
  m.upload.mockRejectedValueOnce(Object.assign(new Error('already created'), conflict))
  const recovered = await uploadNarToAzureImmutableBlob(original)
  expect(recovered).toMatchObject({ type: 'azure_blob', immutable: true })
  expect(m.upload).toHaveBeenCalledTimes(2)
  expect(m.upload.mock.calls.every(([, , options]) => options.conditions.ifNoneMatch === '*')).toBe(true)
  expect(m.setImmutabilityPolicy).not.toHaveBeenCalled()
  expect(m.setLegalHold).not.toHaveBeenCalled()
  expect(m.downloadToBuffer).toHaveBeenLastCalledWith(
    0, Buffer.byteLength(JSON.stringify(original)), { conditions: { ifMatch: '"generation-7"' } },
  )
})

it('recovers a locked upload when policy application succeeded but the policy readback was unavailable', async () => {
  m.getProperties.mockRejectedValueOnce(new Error('policy readback unavailable'))
  await expect(uploadNarToAzureImmutableBlob(original)).rejects.toThrow('policy readback unavailable')
  expect(m.setImmutabilityPolicy).not.toHaveBeenCalled()
  expect(m.setLegalHold).not.toHaveBeenCalled()
  expect(m.downloadToBuffer).not.toHaveBeenCalled()
  m.upload.mockRejectedValueOnce(Object.assign(new Error('already created'), { statusCode: 409, code: 'BlobAlreadyExists' }))
  await expect(uploadNarToAzureImmutableBlob(original)).resolves.toMatchObject({ immutable: true })
  expect(m.setImmutabilityPolicy).not.toHaveBeenCalled()
  expect(m.setLegalHold).not.toHaveBeenCalled()
  expect(m.downloadToBuffer).toHaveBeenCalledOnce()
})

it('does not alter an existing conflicting object or claim a receipt for different bytes', async () => {
  m.upload.mockRejectedValueOnce(Object.assign(new Error('already created'), { statusCode: 409, code: 'BlobAlreadyExists' }))
  const altered = Buffer.from(JSON.stringify(original))
  altered[0] ^= 1
  m.downloadToBuffer.mockResolvedValueOnce(altered)
  await expect(uploadNarToAzureImmutableBlob(original)).rejects.toThrow('NAR_IMMUTABLE_STORAGE_CONTENT_UNVERIFIED')
  expect(m.setImmutabilityPolicy).not.toHaveBeenCalled()
  expect(m.setLegalHold).not.toHaveBeenCalled()
})

it('requires reconciliation for an existing object without the locked retention policy', async () => {
  m.upload.mockRejectedValueOnce(Object.assign(new Error('already created'), { statusCode: 409, code: 'BlobAlreadyExists' }))
  m.getProperties.mockResolvedValueOnce({
    etag: '"generation-7"', contentLength: Buffer.byteLength(JSON.stringify(original)),
    immutabilityPolicyMode: 'Unlocked', immutabilityPolicyExpiresOn: new Date(until), legalHold: true,
  })
  await expect(uploadNarToAzureImmutableBlob(original)).rejects.toThrow('NAR_IMMUTABLE_STORAGE_RETENTION_UNVERIFIED')
  expect(m.setImmutabilityPolicy).not.toHaveBeenCalled()
  expect(m.downloadToBuffer).not.toHaveBeenCalled()
})

it.each([
  { statusCode: 503, code: 'ServerBusy' },
  { statusCode: 409, code: 'ContainerBeingDeleted' },
  { statusCode: 412, code: 'LeaseIdMismatchWithBlobOperation' },
  { code: 'BlobAlreadyExists' },
])('does not mistake another provider failure for a recoverable upload conflict: %j', async (failure) => {
  const error = Object.assign(new Error('provider failure'), failure)
  m.upload.mockRejectedValueOnce(error)
  await expect(uploadNarToAzureImmutableBlob(original)).rejects.toBe(error)
  expect(m.getProperties).not.toHaveBeenCalled()
  expect(m.setImmutabilityPolicy).not.toHaveBeenCalled()
})

it('keeps an existing upload pending when conditional readback is unavailable', async () => {
  m.upload.mockRejectedValueOnce(Object.assign(new Error('already created'), { statusCode: 409, code: 'BlobAlreadyExists' }))
  const error = Object.assign(new Error('generation changed'), { statusCode: 412 })
  m.downloadToBuffer.mockRejectedValueOnce(error)
  await expect(uploadNarToAzureImmutableBlob(original)).rejects.toBe(error)
  expect(m.setImmutabilityPolicy).not.toHaveBeenCalled()
})

it.each(['InvalidHeaderValue', 'FeatureVersionMismatch'])('refuses a rejected atomic policy request (%s) and never repairs an unlocked object on retry', async (code) => {
  const outage = Object.assign(new Error('policy application refused'), { statusCode: 400, code })
  m.upload.mockRejectedValueOnce(outage)
  await expect(uploadNarToAzureImmutableBlob(original)).rejects.toBe(outage)
  expect(m.getProperties).not.toHaveBeenCalled()
  expect(m.downloadToBuffer).not.toHaveBeenCalled()

  m.upload.mockRejectedValueOnce(Object.assign(new Error('already created'), { statusCode: 409, code: 'BlobAlreadyExists' }))
  m.getProperties.mockResolvedValueOnce({
    etag: '"partial-policy"', contentLength: Buffer.byteLength(JSON.stringify(original)),
    immutabilityPolicyMode: 'Unlocked', immutabilityPolicyExpiresOn: new Date(until), legalHold: false,
  })
  await expect(uploadNarToAzureImmutableBlob(original)).rejects.toThrow('NAR_IMMUTABLE_STORAGE_RETENTION_UNVERIFIED')
  expect(m.setImmutabilityPolicy).not.toHaveBeenCalled()
  expect(m.setLegalHold).not.toHaveBeenCalled()
  expect(m.downloadToBuffer).not.toHaveBeenCalled()
})

it('does not repair a missing legal hold merely because a locked object occupies the retry path', async () => {
  m.getProperties.mockResolvedValueOnce({
    etag: '"missing-hold"', contentLength: Buffer.byteLength(JSON.stringify(original)),
    immutabilityPolicyMode: 'Locked', immutabilityPolicyExpiresOn: new Date(until), legalHold: false,
  })
  await expect(uploadNarToAzureImmutableBlob(original)).rejects.toThrow('NAR_IMMUTABLE_STORAGE_RETENTION_UNVERIFIED')
  m.upload.mockRejectedValueOnce(Object.assign(new Error('already created'), { statusCode: 412, code: 'ConditionNotMet' }))
  m.getProperties.mockResolvedValueOnce({
    etag: '"missing-hold"', contentLength: Buffer.byteLength(JSON.stringify(original)),
    immutabilityPolicyMode: 'Locked', immutabilityPolicyExpiresOn: new Date(until), legalHold: false,
  })
  await expect(uploadNarToAzureImmutableBlob(original)).rejects.toThrow('NAR_IMMUTABLE_STORAGE_RETENTION_UNVERIFIED')
  expect(m.setLegalHold).not.toHaveBeenCalled()
  expect(m.setImmutabilityPolicy).not.toHaveBeenCalled()
  expect(m.downloadToBuffer).not.toHaveBeenCalled()
})

it.each([
  { immutabilityPolicyMode: 'Locked', immutabilityPolicyExpiresOn: new Date('2027-01-01T00:00:00Z'), legalHold: true },
  { immutabilityPolicyMode: 'Locked', immutabilityPolicyExpiresOn: new Date(until), legalHold: false },
])('refuses inadequate policy on an existing object without mutating it: %j', async (props) => {
  m.upload.mockRejectedValueOnce(Object.assign(new Error('already created'), { statusCode: 409, code: 'BlobAlreadyExists' }))
  m.getProperties.mockResolvedValueOnce(props)
  await expect(uploadNarToAzureImmutableBlob(original)).rejects.toThrow('NAR_IMMUTABLE_STORAGE_RETENTION_UNVERIFIED')
  expect(m.setImmutabilityPolicy).not.toHaveBeenCalled()
  expect(m.setLegalHold).not.toHaveBeenCalled()
  expect(m.downloadToBuffer).not.toHaveBeenCalled()
})

it('allows concurrent read-only recovery only after each attempt independently verifies the same locked object', async () => {
  m.upload.mockRejectedValue(Object.assign(new Error('already created'), { statusCode: 409, code: 'BlobAlreadyExists' }))
  const [left, right] = await Promise.all([
    uploadNarToAzureImmutableBlob(original), uploadNarToAzureImmutableBlob(original),
  ])
  expect(left).toEqual(right)
  expect(m.getProperties).toHaveBeenCalledTimes(2)
  expect(m.downloadToBuffer).toHaveBeenCalledTimes(2)
  expect(m.upload.mock.calls.every(([, , options]) => options.conditions.ifNoneMatch === '*')).toBe(true)
  expect(m.downloadToBuffer.mock.calls.every(([, , options]) => options.conditions.ifMatch === '"generation-7"')).toBe(true)
  expect(m.setImmutabilityPolicy).not.toHaveBeenCalled()
  expect(m.setLegalHold).not.toHaveBeenCalled()
})

it('does not borrow another concurrent attempt\'s successful readback when its own provider read fails', async () => {
  m.upload.mockRejectedValue(Object.assign(new Error('already created'), { statusCode: 409, code: 'BlobAlreadyExists' }))
  m.downloadToBuffer.mockRejectedValueOnce(new Error('provider unavailable'))
  const outcomes = await Promise.allSettled([
    uploadNarToAzureImmutableBlob(original), uploadNarToAzureImmutableBlob(original),
  ])
  expect(outcomes.map(result => result.status).sort()).toEqual(['fulfilled', 'rejected'])
  expect(m.setImmutabilityPolicy).not.toHaveBeenCalled()
  expect(m.setLegalHold).not.toHaveBeenCalled()
})


it('uses only the supplied exact credential when ambient legacy key resolution disagrees', async () => {
  vi.stubEnv('NAR_SIGNING_SECRET', 'unrelated-current-environment-secret')
  await expect(verifyNarAzureObject(ledger,{secret:'unit-signing-secret'})).resolves.toEqual({status:'verified'})
})

it('refuses an incorrect exact credential even if the ambient current credential could verify the object', async () => {
  await expect(verifyNarAzureObject(ledger,{secret:'wrong-exact-version-secret'})).resolves.toEqual({status:'conflict',reason:'PROVIDER_OBJECT_SEAL_INVALID'})
})

it('refuses absent explicit credential material before any provider read instead of falling back', async () => {
  await expect(verifyNarAzureObject(ledger,{secret:undefined as unknown as string})).resolves.toEqual({status:'unavailable',reason:'LEDGER_SIGNING_KEY_UNAVAILABLE'})
  expect(m.getProperties).not.toHaveBeenCalled()
})

it.each([
  ['POLICY_UNLOCKED',{immutabilityPolicyMode:'Unlocked',immutabilityPolicyExpiresOn:new Date(until),legalHold:true}],
  ['RETENTION_TOO_SHORT',{immutabilityPolicyMode:'Locked',immutabilityPolicyExpiresOn:new Date('2027-01-01T00:00:00Z'),legalHold:true}],
  ['LEGAL_HOLD_MISSING',{immutabilityPolicyMode:'Locked',immutabilityPolicyExpiresOn:new Date(until),legalHold:false}],
] as const)('retains the distinct redacted %s observation for full qualification while preserving legacy failures',async(reason,policy)=>{
  const props={etag:'"generation-7"',versionId:'version-7',contentLength:Buffer.byteLength(JSON.stringify(original)),...policy}
  m.getProperties.mockResolvedValue(props)
  await expect(verifyNarAzureObject(ledger,{secret:'unit-signing-secret',policyFailureReasons:true})).resolves.toEqual({status:'conflict',reason:'PROVIDER_OBJECT_'+reason})
  await expect(verifyNarAzureObject(ledger)).resolves.toEqual({status:'conflict',reason:'PROVIDER_OBJECT_RETENTION_UNVERIFIED'})
  try{await uploadNarToAzureImmutableBlob(original);expect.fail('inadequate retention must fail')}
  catch(error){expect(error).toBeInstanceOf(NarImmutableStorageRetentionError);expect(error).toMatchObject({message:'NAR_IMMUTABLE_STORAGE_RETENTION_UNVERIFIED',policyFailure:reason})}
  expect(m.downloadToBuffer).not.toHaveBeenCalled()
  expect(m.setImmutabilityPolicy).not.toHaveBeenCalled()
  expect(m.setLegalHold).not.toHaveBeenCalled()
})
