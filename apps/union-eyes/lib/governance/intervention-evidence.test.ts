/** Actual bounded hashing and transaction-bound proof; canonical document/provider/audit ports are controlled. */
import { createHash, randomUUID } from 'node:crypto'
import { beforeEach, expect, it, vi } from 'vitest'
import type { InterventionEvidenceProof } from './intervention-evidence'
const m = vi.hoisted(() => ({ locate: vi.fn(), read: vi.fn(), intake: vi.fn(), audit: vi.fn(), lock: vi.fn(), versions: [] as unknown[], txid: '100' }))
vi.mock('@/lib/documents/download-issuance', () => ({ locateDocumentDownload: m.locate }))
vi.mock('@/lib/blob-client', () => ({ readBlobBounded: m.read }))
vi.mock('@/lib/documents/intake-storage', () => ({ blobIntakeStorage: { read: m.intake } }))
vi.mock('@/lib/audit/atomic-audit', () => ({ persistAtomicAudit: m.audit }))
vi.mock('@/lib/authority/store/read-lock', () => ({ lockAuthorityReadSet: m.lock }))
vi.mock('@/lib/authority/store/route-adapter', () => ({ drizzleExecutor: () => exec }))
vi.mock('@/lib/authority/store/governance-instruments', async () => {
  const { createHash } = await import('node:crypto')
  return { readInstrumentHistory: async () => ({ versions: m.versions }),
    instrumentContentHash: (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex') }
})
const { verifyInterventionEvidenceIn, assertInterventionEvidenceProof } = await import('./intervention-evidence')
const ORG = randomUUID(), POLICY = randomUUID(), DOC = randomUUID(), VERSION = randomUUID()
const bytes = Buffer.from('Synthetic governing instrument bytes')
const sha = (value: Buffer | string) => createHash('sha256').update(value).digest('hex')
const content = { schema: 'ue.institutional-intervention.v1', parentOrganizationId: randomUUID(), constituentOrganizationId: ORG,
  governingInstrument: 'Controlled governing document', evidenceReferences: [{ documentId: DOC, sha256: sha(bytes) }],
  allowedPowers: ['review_governance_recovery'], maximumTermDays: 30, effectiveAt: '2026-01-01T00:00:00Z', expiresAt: '2027-01-01T00:00:00Z',
  delegation: 'prohibited', constituentAdmission: 'independent_target_kernel_required', restoration: 'review_each_suspended_mandate' }
const input = { organizationId: ORG, userId: 'canonical-member', policyVersionId: POLICY, policyContentSha256: sha(JSON.stringify(content)) }
const exec = { query: vi.fn(async (text: string) => ({ rows: text.includes('txid_current') ? [{ transaction: m.txid }] : [] })) }
const tx = {} as Parameters<typeof verifyInterventionEvidenceIn>[0]
const location = () => ({ kind: 'located', id: DOC, versionId: VERSION, fingerprint: 'f'.repeat(64),
  contentHash: sha(bytes), blobPath: `documents/${ORG}/${DOC}/v1.pdf`, sizeBytes: bytes.length, byteProof: null })
beforeEach(() => {
  vi.clearAllMocks(); m.txid = '100'
  m.versions = [{ id: POLICY, approvedAt: '2026-01-02T00:00:00Z', version: 1, content, contentSha256: input.policyContentSha256 }]
  m.locate.mockResolvedValue(location()); m.read.mockResolvedValue(bytes); m.intake.mockResolvedValue(bytes); m.audit.mockResolvedValue(undefined)
})
it('verifies actual bytes, exact version and a second authority readback, auditing only redacted identities', async () => {
  const proof = await verifyInterventionEvidenceIn(tx, input)
  await expect(assertInterventionEvidenceProof(exec as never, proof, input)).resolves.toBeUndefined()
  expect(m.locate).toHaveBeenCalledWith(tx, expect.objectContaining({ documentId: DOC, organizationId: ORG, isStaff: false }), { lock: true })
  expect(m.locate).toHaveBeenCalledWith(tx, expect.anything(), { versionId: VERSION, lock: true })
  const audit = m.audit.mock.calls[0][1]
  expect(audit).toMatchObject({ action: 'governance.intervention.source_verified', details: { evidence: [expect.objectContaining({ documentId: DOC, versionId: VERSION, contentSha256: sha(bytes) })] } })
  expect(JSON.stringify(audit)).not.toContain('v1.pdf'); expect(JSON.stringify(audit)).not.toContain(bytes.toString())
})
it('rejects forged, serialized, foreign-actor and previous-transaction proofs', async () => {
  await expect(assertInterventionEvidenceProof(exec as never, {} as InterventionEvidenceProof, input)).rejects.toThrow('INTERVENTION_SOURCE_PROOF_REQUIRED')
  const proof = await verifyInterventionEvidenceIn(tx, input)
  await expect(assertInterventionEvidenceProof(exec as never, JSON.parse(JSON.stringify(proof)), input)).rejects.toThrow('INTERVENTION_SOURCE_PROOF_REQUIRED')
  await expect(assertInterventionEvidenceProof(exec as never, proof, { ...input, userId: 'other' })).rejects.toThrow('INTERVENTION_SOURCE_PROOF_REQUIRED')
  m.txid = '101'
  await expect(assertInterventionEvidenceProof(exec as never, proof, input)).rejects.toThrow('INTERVENTION_SOURCE_PROOF_TRANSACTION_MISMATCH')
})
it.each([{ kind: 'denied' }, { ...location(), versionId: null }, { ...location(), id: randomUUID() },
  { ...location(), sizeBytes: 5*1024*1024+1 }, { ...location(), contentHash: '0'.repeat(64) }])('refuses unverified source identity or size %j before provider read', async located => {
  m.locate.mockResolvedValue(located)
  await expect(verifyInterventionEvidenceIn(tx, input)).rejects.toThrow('INTERVENTION_SOURCE_UNVERIFIED')
  expect(m.read).not.toHaveBeenCalled(); expect(m.audit).not.toHaveBeenCalled()
})
it('refuses incorrect provider bytes and redacts provider errors', async () => {
  m.read.mockResolvedValue(Buffer.alloc(bytes.length))
  await expect(verifyInterventionEvidenceIn(tx, input)).rejects.toThrow('INTERVENTION_SOURCE_CONTENT_MISMATCH')
  m.read.mockRejectedValue(new Error('SYNTHETIC_PROVIDER_SECRET'))
  await expect(verifyInterventionEvidenceIn(tx, input)).rejects.toThrow('INTERVENTION_SOURCE_PROVIDER_UNAVAILABLE')
  expect(m.audit).not.toHaveBeenCalled()
})
it('refuses changed authority or identity after reading and never returns a proof after audit failure', async () => {
  m.locate.mockResolvedValueOnce(location()).mockResolvedValueOnce({ ...location(), fingerprint: 'e'.repeat(64) })
  await expect(verifyInterventionEvidenceIn(tx, input)).rejects.toThrow('INTERVENTION_SOURCE_CHANGED')
  expect(m.audit).not.toHaveBeenCalled()
  m.locate.mockResolvedValue(location()); m.audit.mockRejectedValue(new Error('controlled mandatory audit failure'))
  await expect(verifyInterventionEvidenceIn(tx, input)).rejects.toThrow('controlled mandatory audit failure')
})
it('uses the accepted intake storage primitive for a member-submitted source', async () => {
  m.locate.mockResolvedValue({ ...location(), byteProof: 'member_submission' })
  await verifyInterventionEvidenceIn(tx, input)
  expect(m.intake).toHaveBeenCalledWith(location().blobPath, bytes.length); expect(m.read).not.toHaveBeenCalled()
})
