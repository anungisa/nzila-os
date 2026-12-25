/** Real SDK serialization and error decoding over an owned in-memory HTTP transport; no Azure contact. */
import { Readable } from 'node:stream'
import { BlobServiceClient, type IHttpClient } from '@azure/storage-blob'
import { afterEach, expect, it, vi } from 'vitest'
import { createNarRecord, sealNarRecord } from '../record'
import { uploadNarToAzureImmutableBlob, verifyNarAzureObject } from './azure-blob'

const createService = BlobServiceClient.fromConnectionString.bind(BlobServiceClient)
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

async function fixture(hold = true, loseAcknowledgment = false) {
  vi.stubEnv('AZURE_STORAGE_CONNECTION_STRING',
    `DefaultEndpointsProtocol=https;AccountName=unitstorage;AccountKey=${Buffer.alloc(32, 1).toString('base64')};EndpointSuffix=core.windows.net`)
  vi.stubEnv('NAR_AUDIT_CONTAINER_NAME', 'audit-records')
  vi.stubEnv('NAR_IMMUTABILITY_LOCK_MODE', 'locked')
  vi.stubEnv('NAR_LEGAL_HOLD', String(hold))
  vi.stubEnv('NAR_SIGNING_KEY_ID', 'unit')
  vi.stubEnv('NAR_SIGNING_SECRET', 'synthetic-unit-secret')
  const record = await createNarRecord({
    recordId: 'record-1', createdAt: '2026-12-10T12:00:00.123Z', keyId: 'unit', secret: 'synthetic-unit-secret', isGenesis: true,
    decisionType: 'platform.workflow.executed', actionType: 'workflow:execute',
    decision: {
      id: 'decision-1', organizationId: 'org-1', domain: 'platform', resourceType: 'workflow', resourceId: 'workflow-1',
      actor: { id: 'actor-1', type: 'user' }, input: {}, outcome: { status: 'approved' },
      policy: { id: 'platform.workflow.execution', version: '1.0.0', domain: 'platform' }, createdAt: '2026-12-10T12:00:00.123Z',
    },
  })
  const requests: Array<{ method: string; url: string; headers: Record<string, string> }> = []
  let content: Buffer | undefined
  let policy: Record<string, string> = {}
  let lost = false
  let head = 'version-1'
  const httpClient: IHttpClient = { async sendRequest(request) {
    requests.push({ method: request.method, url: request.url, headers: request.headers.toJson() })
    const headers = request.headers.clone()
    for (const { name } of headers.headersArray()) headers.remove(name)
    const reply = (status: number, values: Record<string, string> = {}, bodyAsText = '') => {
      for (const [name, value] of Object.entries(values)) headers.set(name, value)
      return { request, status, headers, bodyAsText }
    }
    if (request.method === 'PUT' && request.url.includes('restype=container')) return reply(201)
    if (request.method === 'PUT') {
      if (content) return reply(409, { 'x-ms-error-code': 'BlobAlreadyExists', 'content-type': 'application/xml' },
        '<Error><Code>BlobAlreadyExists</Code><Message>Owned fixture already exists</Message></Error>')
      content = Buffer.from(request.body as Buffer)
      policy = {
        'x-ms-immutability-policy-until-date': request.headers.get('x-ms-immutability-policy-until-date') ?? '',
        'x-ms-immutability-policy-mode': request.headers.get('x-ms-immutability-policy-mode') ?? '',
        'x-ms-legal-hold': request.headers.get('x-ms-legal-hold') ?? '',
      }
      if (loseAcknowledgment && !lost) { lost = true; throw new Error('owned transport lost write acknowledgment') }
      return reply(201, { etag: '"generation-1"', 'x-ms-version-id': 'version-1' })
    }
    if (!content) throw new Error('Owned fixture object absent')
    const version = new URL(request.url).searchParams.get('versionid') ?? head
    const observed = version === 'version-1' ? content : Buffer.from('other head bytes')
    const values = { ...policy, etag: version === 'version-1' ? '"generation-1"' : '"generation-2"', 'x-ms-version-id': version, 'content-length': String(observed.length),
      'last-modified': 'Thu, 10 Dec 2026 12:00:01 GMT', 'content-type': 'application/octet-stream' }
    if (request.method === 'HEAD') return reply(200, values)
    if (request.method === 'GET') return { ...reply(206, { ...values, 'content-range': `bytes 0-${observed.length - 1}/${observed.length}` }),
      readableStreamBody: Readable.from([observed]) }
    throw new Error('Unexpected owned transport operation')
  } }
  vi.spyOn(BlobServiceClient, 'fromConnectionString').mockImplementation(connectionString =>
    createService(connectionString, { httpClient, retryOptions: { maxTries: 1 } }))
  return { record, requests, replaceHead: () => { head = 'version-2' } }
}

it.each([true, false])('commits create-only content, locked retention and configured hold=%s in one real SDK request', async hold => {
  const { record, requests } = await fixture(hold)
  const receipt = await uploadNarToAzureImmutableBlob(record)
  const writes = requests.filter(request => request.method === 'PUT' && !request.url.includes('restype=container'))
  expect(writes).toHaveLength(1)
  expect(writes[0].headers).toMatchObject({
    'if-none-match': '*', 'x-ms-immutability-policy-mode': 'Locked', 'x-ms-legal-hold': String(hold),
    'x-ms-immutability-policy-until-date': new Date(receipt.retentionUntil).toUTCString(),
  })
  expect(requests.filter(request => request.method === 'GET')[0].headers['if-match']).toBe('"generation-1"')
  expect(new URL(requests.filter(request => request.method === 'GET')[0].url).searchParams.get('versionid')).toBe('version-1')
  expect(receipt.uri).toContain('?versionid=version-1')
  expect(requests.some(request => /comp=(?:immutabilitypolicy|legalhold)/i.test(request.url))).toBe(false)
  expect(receipt.immutable).toBe(true)
})

it('recovers the same atomically protected object after a lost acknowledgment using the real SDK conflict response', async () => {
  const { record, requests } = await fixture(true, true)
  await expect(uploadNarToAzureImmutableBlob(record)).rejects.toThrow('owned transport lost write acknowledgment')
  await expect(uploadNarToAzureImmutableBlob(record)).resolves.toMatchObject({ immutable: true })
  const writes = requests.filter(request => request.method === 'PUT' && !request.url.includes('restype=container'))
  expect(writes).toHaveLength(2)
  expect(writes.every(request => request.headers['if-none-match'] === '*')).toBe(true)
  expect(requests.some(request => /comp=(?:immutabilitypolicy|legalhold)/i.test(request.url))).toBe(false)
})

it('authenticates the receipted immutable version even after a different version becomes the base object', async () => {
  const { record, requests, replaceHead } = await fixture()
  const storage = await uploadNarToAzureImmutableBlob(record)
  const { seal: _seal, ...unsealed } = record
  const ledger = await sealNarRecord({ ...unsealed, storage }, {
    keyId: 'unit', secret: 'synthetic-unit-secret', signedAt: record.createdAt,
  })
  replaceHead()
  await expect(verifyNarAzureObject(ledger)).resolves.toEqual({ status: 'verified' })
  const reads = requests.filter(request => request.method === 'GET')
  expect(reads).toHaveLength(2)
  expect(reads.every(request => new URL(request.url).searchParams.get('versionid') === 'version-1')).toBe(true)
})
