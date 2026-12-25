import { randomUUID } from 'node:crypto'
import { beforeEach, expect, it, vi } from 'vitest'
const ports = vi.hoisted(() => ({ query: vi.fn(), decide: vi.fn(), assertScope: vi.fn(), target: vi.fn(), facts: vi.fn(),
  classDecision: vi.fn(), documentRead: vi.fn(), classEnforce: vi.fn() }))
vi.mock('@/lib/authority/store/route-adapter', () => ({ decideCase: ports.decide, kernelDeps: {} }))
vi.mock('@/lib/authority/store/enforce', () => ({ enforceDocumentRead: ports.documentRead, enforceAuthority: ports.classEnforce }))
vi.mock('@/lib/authority/store/read-lock', () => ({ assertAuthorityReadSetScope: ports.assertScope }))
vi.mock('@/lib/documents/case-document-target', () => ({ loadTypedDocumentCaseTarget: ports.target }))
vi.mock('@/lib/documents/restricted-class-withholding', () => ({ readLinkedDocumentClassFactsIn: ports.facts,
  decideRestrictedClassRelease: ports.classDecision }))
import { readPortabilityProfileIn, portabilityProfileCommitment } from '../portability-profiles'
import type { PortabilityContent } from '../portability-contract'

beforeEach(() => { vi.resetAllMocks(); ports.decide.mockResolvedValue({ effect: 'allow' }); ports.documentRead.mockResolvedValue({ effect: 'allow' }); ports.classEnforce.mockResolvedValue({ effect: 'allow' }) })
function fixture() {
  const actor = { organizationId: randomUUID(), userId: 'canonical-actor' }, caseId = randomUUID(), documentId = randomUUID()
  const item: PortabilityContent = { profile: 'case_record_v1', dataClass: 'case_file', caseId, sourceSha256: 'a'.repeat(64), sourceBytes: 500 }
  const scope = { exec: { query: ports.query }, scope: {} as never }
  const record = { claimId: caseId, organizationId: actor.organizationId, claimNumber: 'SYNTHETIC', claimType: 'other', status: 'open', priority: 'low',
    incidentDate: null, location: null, description: 'Synthetic case record', desiredOutcome: null, filedDate: null,
    resolvedAt: null, closedAt: null, createdAt: null, updatedAt: null }
  const clock = { now: Date.now() }
  const setRows = (rows: unknown[]) => ports.query.mockImplementation(async (text: string) => ({ rows: text.includes(' AS now_ms') ? [{ now_ms: String(clock.now) }] : rows }))
  setRows([{ record, too_large: false }])
  const document: PortabilityContent = { profile: 'case_document_reference_v1', dataClass: 'document', caseId, documentId,
    informationClass: 'union_working', sourceSha256: 'b'.repeat(64), sourceBytes: 200 }
  const fact = { id: documentId, uploaded_by: 'record-uploader', privacy_label: null, contains_legal_privilege: false, third_party_sensitive: false }
  ports.target.mockResolvedValue({ kind: 'claim', id: caseId })
  ports.facts.mockResolvedValue(new Map([[documentId, fact]]))
  ports.classDecision.mockResolvedValue({ released: true, documentId, class: 'union_working', requiredAuthority: 'case:read_internal' })
  return { actor, caseId, documentId, item, document, scope, record, fact, clock, setRows,
    read: (content: PortabilityContent = item) => readPortabilityProfileIn({} as never, actor, content, scope) }
}

it('uses only the exact tenant case identifier and fixed source fields after transaction scope and current kernel authority', async () => {
  const f = fixture()
  expect(await f.read()).toEqual({ profile: 'case_record_v1', caseId: f.caseId, record: f.record })
  expect(ports.assertScope).toHaveBeenCalledWith(f.scope.exec, f.scope.scope, { principalUserId: f.actor.userId,
    organizationId: f.actor.organizationId, resourceId: f.caseId })
  expect(ports.decide.mock.calls.slice(0, 2).map(([, input]) => input.action)).toEqual(['case:export_sealed_evidence', 'case:read_internal'])
  expect(ports.decide.mock.calls.every(([, , deps]) => deps.now().getTime() === f.clock.now)).toBe(true)
  const [query, params] = ports.query.mock.calls.find(([query]) => query.includes('FROM public.claims'))!
  expect(params).toEqual([f.actor.organizationId, f.caseId])
  expect(query).toContain('FOR SHARE')
  expect(query).not.toContain('pg_catalog')
  expect(query).not.toContain('claim_updates')
  expect(query).not.toContain('audit_logs')
  expect(query).not.toContain('documents')
  expect(query).not.toMatch(/SELECT\s+c\.\*/)
})

it.each(['missing-scope', 'stale-scope', 'export-denied', 'internal-denied'] as const)(
  'refuses %s source reads even when an alternative caller bypasses the classification reader', async kind => {
    const f = fixture()
    if (kind === 'stale-scope') ports.assertScope.mockRejectedValue(Error('controlled scope mismatch'))
    if (kind.endsWith('denied')) ports.decide.mockImplementation(async (_tx, input) => ({ effect:
      input.action === (kind === 'export-denied' ? 'case:export_sealed_evidence' : 'case:read_internal') ? 'deny' : 'allow' }))
    if (kind === 'missing-scope') await expect(readPortabilityProfileIn({} as never, f.actor, f.item, undefined as never))
      .rejects.toThrow('EXIT_PORTABILITY_READ_SCOPE_REQUIRED')
    else if (kind === 'stale-scope') await expect(f.read()).rejects.toThrow('controlled scope mismatch')
    else expect(await f.read()).toBeNull()
    expect(ports.query.mock.calls.filter(([query]) => !query.includes(' AS now_ms'))).toHaveLength(0); expect(ports.facts).not.toHaveBeenCalled()
  },
)

it.each(['missing', 'duplicate', 'too-large', 'foreign-organization', 'foreign-case', 'unlisted-field', 'oversized-field'] as const)(
  'refuses %s source instead of truncating or exporting unclassified data', async kind => {
    const f = fixture()
    if (kind === 'missing') f.setRows([])
    if (kind === 'duplicate') f.setRows([{ record: f.record, too_large: false }, { record: f.record, too_large: false }])
    if (kind === 'too-large') f.setRows([{ record: { ...f.record, description: null }, too_large: true }])
    if (kind === 'foreign-organization') f.record.organizationId = randomUUID()
    if (kind === 'foreign-case') f.record.claimId = randomUUID()
    if (kind === 'unlisted-field') Object.assign(f.record, { memberSsn: 'withheld-sensitive-field' })
    if (kind === 'oversized-field') f.record.description = 'x'.repeat(131073)
    expect(await f.read()).toBeNull()
  },
)

it('releases a document reference only after exact typed source linkage, current class facts and class authority', async () => {
  const f = fixture()
  expect(await f.read(f.document)).toEqual({ profile: 'case_document_reference_v1', caseId: f.caseId,
    documentId: f.documentId, informationClass: 'union_working', contentIncluded: false })
  expect(ports.assertScope.mock.calls.map(([, , input]) => input.resourceId)).toEqual([f.caseId, f.documentId])
  expect(ports.facts).toHaveBeenCalledWith({}, f.actor.organizationId, f.caseId, [f.documentId], { lockDocuments: true })
  expect(ports.classDecision).toHaveBeenCalledWith({ id: f.documentId, submittedBy: 'record-uploader', privacyLabel: null,
    containsLegalPrivilege: false, thirdPartySensitive: false, admitted: true }, f.actor.userId, expect.any(Function))
  expect(ports.query.mock.calls.filter(([query]) => !query.includes(' AS now_ms'))).toHaveLength(1)
  expect(ports.query.mock.calls.find(([query]) => query.includes('document_links'))![0]).toContain('LIMIT 2')
  expect(ports.documentRead).toHaveBeenCalledWith(f.scope.exec, { now: expect.any(Function) }, { principalUserId: f.actor.userId,
    organizationId: f.actor.organizationId, documentId: f.documentId, authenticated: true })
})

it.each(['unlinked', 'multiple-links', 'ambiguous', 'foreign-case', 'formal-target', 'inactive', 'document-source-denied', 'class-denied', 'class-changed'] as const)(
  'withholds %s document references without names, locations, content hashes or bytes', async kind => {
    const f = fixture()
    if (kind === 'unlinked') ports.target.mockResolvedValue(null)
    if (kind === 'multiple-links') f.setRows([{ present: 1 }, { present: 1 }])
    if (kind === 'ambiguous') ports.target.mockRejectedValue(Error('multiple authoritative links'))
    if (kind === 'foreign-case') ports.target.mockResolvedValue({ kind: 'claim', id: randomUUID() })
    if (kind === 'formal-target') ports.target.mockResolvedValue({ kind: 'grievance', id: f.caseId })
    if (kind === 'inactive') ports.facts.mockResolvedValue(new Map())
    if (kind === 'document-source-denied') ports.documentRead.mockResolvedValue({ effect: 'deny' })
    if (kind === 'class-denied') ports.classDecision.mockResolvedValue({ released: false, withheld: { reason: 'recipient_lacks_class_authority' } })
    if (kind === 'class-changed') ports.classDecision.mockResolvedValue({ released: true, documentId: f.documentId, class: 'privileged' })
    if (kind === 'ambiguous') await expect(f.read(f.document)).rejects.toThrow('multiple authoritative links')
    else expect(await f.read(f.document)).toBeNull()
    expect(ports.query.mock.calls.filter(([query]) => !query.includes(' AS now_ms'))).toHaveLength(1)
    if (kind === 'multiple-links') expect(ports.target).not.toHaveBeenCalled()
  },
)

it('passes the database evaluation time to the per-document kernel class action', async () => {
  const f = fixture()
  ports.classDecision.mockImplementation(async (_subject, _reader, mayRead) => ({ released: await mayRead('union_working', f.documentId),
    documentId: f.documentId, class: 'union_working' }))
  expect(await f.read(f.document)).not.toBeNull()
  expect(ports.classEnforce).toHaveBeenCalledWith(f.scope.exec, { now: expect.any(Function) }, expect.objectContaining({
    principalUserId: f.actor.userId, action: 'case:read_internal', documentId: f.documentId }), { authenticated: true })
  expect(ports.classEnforce.mock.calls[0][1].now().getTime()).toBe(f.clock.now)
})

it('never materializes provider bytes for a declared document-byte profile', async () => {
  const f = fixture()
  const item: PortabilityContent = { ...f.document, profile: 'document_bytes_v1', versionId: randomUUID() }
  expect(await f.read(item)).toBeNull()
  expect(ports.assertScope).not.toHaveBeenCalled(); expect(ports.target).not.toHaveBeenCalled()
  expect(ports.facts).not.toHaveBeenCalled(); expect(ports.query).not.toHaveBeenCalled()
})

it('computes the same content commitment for equivalent PostgreSQL key order and refuses non-JSON or unbounded sources', () => {
  expect(portabilityProfileCommitment({ b: 2, a: { y: false, x: null } })).toEqual(portabilityProfileCommitment({ a: { x: null, y: false }, b: 2 }))
  for (const value of [undefined, NaN, { omitted: undefined }, new Date(), 'x'.repeat(384 * 1024)])
    expect(() => portabilityProfileCommitment(value)).toThrow()
  const cyclic: Record<string, unknown> = {}; cyclic.self = cyclic
  expect(() => portabilityProfileCommitment(cyclic)).toThrow('EXIT_PORTABILITY_PROFILE_INVALID')
})
