import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { buildEvidencePackage } from '@/lib/evidence-export'
import { readExitRequestView, verifyExitDownload,readExitCandidatePage,readExitRequestPage, downloadExitArtifactInParts, type ExitDownloadProgress } from '../client'
import { TENANT_EXIT_BOUNDARIES, TENANT_EXIT_PURPOSE, TENANT_EXIT_MAX_BYTES } from '../contract'
const organizationId = '11111111-1111-4111-8111-111111111111',
  id = '22222222-2222-4222-8222-222222222222',
  artifactId = '33333333-3333-4333-8333-333333333333',
  caseId = '44444444-4444-4444-8444-444444444444',
  userId = 'canonical-person-text'
function fixture(large = false) {
  const pack = buildEvidencePackage({
      organizationId,
      caseId,
      exportedBy: userId,
      caseRecord: { organizationId, claimId: caseId, ...(large ? { description: 'x'.repeat(131072), desiredOutcome: 'y'.repeat(131072) } : {}) },
      notes: [],
      auditTrail: [],
    }),
    inventory = [{ kind: 'claim' as const, id: caseId, disposition: 'included' as const }],
    bytes = Buffer.from(
      JSON.stringify({
        purpose: TENANT_EXIT_PURPOSE,
        version: 1,
        requestId: id,
        artifactId,
        organizationId,
        exportedBy: userId,
        boundaries: TENANT_EXIT_BOUNDARIES,
        sourceCapture: {
          contract: 'single_read_committed_statement',
          snapshot: '1:2:',
          capturedAt: '2026-11-30T00:00:00.000001Z',
        },
        inventory,
        caseEvidence: [pack],
      }),
    ),
    sha256 = createHash('sha256').update(bytes).digest('hex'),
    raw = {
      id,
      organizationId,
      userId,
      operationId: id,
      reason: 'Controlled export',
      cases: [{ kind: 'claim', id: caseId }],
      status: 'partial_ready',
      revision: 1,
      institutionDisposition: 'blocked_missing_adopted_controller_retention_holds',
      blockReason: null,
      artifactId,
      transfer: null,
      createdAt: '2026-11-30T00:00:00.000001Z',
      updatedAt: '2026-11-30T00:00:00.000002Z',
      boundaries: TENANT_EXIT_BOUNDARIES,
      artifact: {
        state: 'stored_verified',
        id: artifactId,
        sha256,
        bytes: bytes.length,
        inventory,
        downloadRequiresCurrentCaseAuthority: true,
      },
    }
  const request = readExitRequestView(raw, { organizationId, userId }, { id })
  const response = (payload = bytes, headers: Record<string, string> = {}) =>
    new Response(payload, {
      headers: {
        'content-type': 'application/json',
        'X-Exit-Request-Id': id,
        'X-Exit-Artifact-Id': artifactId,
        'X-Artifact-Sha256': sha256,
        'X-Exit-Download-Receipt': 'a'.repeat(64),
        ...headers,
      },
    })
  return { request, raw, bytes, response }
}
beforeAll(() => vi.stubEnv('EVIDENCE_SEAL_KEY', 'a'.repeat(64)))
afterAll(() => vi.unstubAllEnvs())
describe('tenant-exit browser response and receipt binding', () => {
  it('accepts exact bytes for a real canonical text principal, preserving explicit partial scope', async () => {
    const f = fixture(),
      result = await verifyExitDownload(f.response(), new AbortController().signal, f.request)
    expect(Buffer.from(result.bytes)).toEqual(f.bytes)
    expect(result.receipt).toEqual({
      artifactId,
      sha256: f.request.artifact?.state === 'stored_verified' ? f.request.artifact.sha256 : '',
      bytes: f.bytes.length,
      confirmation: 'downloaded_and_digest_verified',
      downloadToken: 'a'.repeat(64),
    })
    expect(f.request.boundaries).toEqual(TENANT_EXIT_BOUNDARIES)
  })
  it.each(['organizationId', 'userId', 'id', 'operationId'] as const)(
    'rejects changed response %s rather than clearing a pending request',
    (field) => {
      const f = fixture()
      expect(() =>
        readExitRequestView(
          {
            ...f.raw,
            [field]: field === 'userId' ? 'foreign-person' : '55555555-5555-4555-8555-555555555555',
          },
          { organizationId, userId },
          { id, operationId: id },
        ),
      ).toThrow()
    },
  )
  it('rejects changed header, digest, bytes, unsupported complete-organization claim and aborted read', async () => {
    const f = fixture()
    await expect(
      verifyExitDownload(
        f.response(f.bytes, { 'X-Exit-Artifact-Id': id }),
        new AbortController().signal,
        f.request,
      ),
    ).rejects.toThrow()
    await expect(
      verifyExitDownload(f.response(Buffer.from('{}')), new AbortController().signal, f.request),
    ).rejects.toThrow()
    expect(() =>
      readExitRequestView(
        { ...f.raw, boundaries: { ...TENANT_EXIT_BOUNDARIES, organizationComplete: true } },
        { organizationId, userId },
      ),
    ).toThrow()
    const ac = new AbortController()
    ac.abort()
    await expect(verifyExitDownload(f.response(), ac.signal, f.request)).rejects.toThrow()
  })
  it('enforces the smaller artifact bound during reading, and rejects a substituted inner manifest despite a matching transport digest', async () => {
    const f = fixture()
    await expect(
      verifyExitDownload(
        f.response(f.bytes, { 'content-length': String(TENANT_EXIT_MAX_BYTES + 1) }),
        new AbortController().signal,
        f.request,
      ),
    ).rejects.toThrow(/oversize/)
    const payload = JSON.parse(f.bytes.toString())
    payload.caseEvidence[0].pack.caseRecord.organizationId = id
    const altered = Buffer.from(JSON.stringify(payload)),
      hash = createHash('sha256').update(altered).digest('hex')
    if (f.request.artifact?.state !== 'stored_verified') throw Error('fixture')
    const modified = {
      ...f.request,
      artifact: { ...f.request.artifact, sha256: hash, bytes: altered.length },
    }
    await expect(
      verifyExitDownload(
        f.response(altered, { 'X-Artifact-Sha256': hash }),
        new AbortController().signal,
        modified,
      ),
    ).rejects.toThrow(/BINDING/)
  })
})


describe('tenant-exit list response validation before rendering',()=>{
 it('validates candidate identifiers and cursor before displaying export selections',()=>{
  expect(readExitCandidatePage({items:[{id:caseId,claimNumber:'CASE-1',claimType:'other'}],nextCursor:null}).items[0].id).toBe(caseId)
  expect(()=>readExitCandidatePage({items:[{id:42,claimNumber:null,claimType:null}],nextCursor:null})).toThrow()
  expect(()=>readExitCandidatePage({items:[],nextCursor:{id:'wrong',createdAt:null}})).toThrow()
 })
 it('binds every listed private request to the current principal and tenant',()=>{
  const f=fixture(),page={items:[f.raw],nextCursor:null}
  expect(readExitRequestPage(page,{organizationId,userId}).items).toEqual([f.request])
  expect(()=>readExitRequestPage(page,{organizationId:artifactId,userId})).toThrow('EXIT_RESPONSE_BINDING_REFUSED')
  expect(()=>readExitRequestPage(page,{organizationId,userId:'someone-else'})).toThrow('EXIT_RESPONSE_BINDING_REFUSED')
  expect(()=>readExitRequestPage({items:[{}],nextCursor:null},{organizationId,userId})).toThrow()
 })
})


function partTransport(f: ReturnType<typeof fixture>, transform?: (body: Record<string, unknown>) => void) {
  return vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    const prior = JSON.parse(String(init?.body)).checkpoint
    const offset = prior?.nextOffset ?? 0, end = Math.min(offset + 256 * 1024, f.bytes.length)
    const body = { artifactId, sha256: f.raw.artifact.sha256, totalBytes: f.bytes.length, offset,
      bytesBase64: f.bytes.subarray(offset, end).toString('base64'), complete: end === f.bytes.length,
      downloadToken: end === f.bytes.length ? 'a'.repeat(64) : null,
      checkpoint: { purpose: 'ue_tenant_exit_part_checkpoint_v1', version: 1, organizationId, userId, requestId: id,
        artifactId, sha256: f.raw.artifact.sha256, bytes: f.bytes.length, nextOffset: end,
        prefixSha256: createHash('sha256').update(f.bytes.subarray(0, end)).digest('hex'), seal: 'b'.repeat(64) },
    }
    transform?.(body)
    return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })
  })
}

it('resumes the exact selected-case part after a failed response, retaining operation and verified prefix', async () => {
  const f = fixture(true), base = partTransport(f)
  let retained: ExitDownloadProgress | null = null, fail = true
  const transport = vi.fn(async (...args: Parameters<typeof fetch>) => {
    const offset = JSON.parse(String(args[1]?.body)).checkpoint?.nextOffset
    if (offset && fail) { fail = false; throw Error('owned lost part response') }
    return base(...args)
  })
  const controller = new AbortController()
  await expect(downloadExitArtifactInParts(f.request, controller.signal, null, p => { retained = p }, transport)).rejects.toThrow('owned lost part response')
  expect(retained).toMatchObject({ requestId: id, artifactId, offset: 256 * 1024 })
  const result = await downloadExitArtifactInParts(f.request, controller.signal, retained, p => { retained = p }, transport)
  expect(Buffer.from(result.bytes)).toEqual(f.bytes)
  expect(result.receipt.artifactId).toBe(artifactId)
  expect(JSON.parse(String(transport.mock.calls[1][1]?.body))).toEqual(JSON.parse(String(transport.mock.calls[2][1]?.body)))
})

it.each(['offset', 'artifact', 'prefix', 'early-receipt', 'bytes'])(
  'refuses %s substitution without retaining false progress or acknowledging content', async kind => {
    const f = fixture(true), progress = vi.fn()
    const transport = partTransport(f, body => {
      if (kind === 'offset') body.offset = 99
      if (kind === 'artifact') body.artifactId = id
      if (kind === 'prefix') (body.checkpoint as { prefixSha256: string }).prefixSha256 = 'f'.repeat(64)
      if (kind === 'early-receipt') body.downloadToken = 'a'.repeat(64)
      if (kind === 'bytes') body.bytesBase64 = '%%%%'
    })
    await expect(downloadExitArtifactInParts(f.request, new AbortController().signal, null, progress, transport)).rejects.toThrow()
    expect(progress).not.toHaveBeenCalled()
  },
)

it('refuses retained bytes under another canonical actor without making a request', async () => {
  const f = fixture(true), controller = new AbortController()
  let state: ExitDownloadProgress | null = null
  await expect(downloadExitArtifactInParts(f.request, controller.signal, null, p => { state = p; controller.abort() }, partTransport(f))).rejects.toThrow()
  expect(state).not.toBeNull()
  const transport = vi.fn()
  await expect(downloadExitArtifactInParts({ ...f.request, userId: 'different-canonical-user' }, new AbortController().signal, state, vi.fn(), transport)).rejects.toThrow('EXIT_RESUME_BINDING_REFUSED')
  expect(transport).not.toHaveBeenCalled()
})
