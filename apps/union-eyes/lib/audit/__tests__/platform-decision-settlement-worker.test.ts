import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  locked: true,
  pages: [] as unknown[][],
  settledIds: [] as string[],
  inspect: vi.fn(),
  settle: vi.fn(),
  selects: 0,
}))
vi.mock('@/lib/db/with-rls-context', () => ({
  withSystemContext: async (fn: (tx: unknown) => Promise<unknown>) => fn({
    execute: async () => [{ locked: m.locked }],
    select: () => {
      m.selects += 1
      return { from: () => ({ where: () => ({ orderBy: () => ({ limit: async () => m.pages.shift() ?? [] }) }) }) }
    },
  }),
}))
vi.mock('@nzila/db/platform', () => ({
  platformDb: {},
}))
vi.mock('../platform-decision-obligation', async (original) => ({
  ...(await original<typeof import('../platform-decision-obligation')>()),
  settlePlatformDecisionProof: m.settle,
  inspectPlatformDecisionProof: m.inspect,
}))

const { authorizePlatformDecision, readPlatformDecisionEnvelope } = await import('../platform-decision-obligation')
const { runDecisionProofSettlement } = await import('../platform-decision-settlement-worker')

const org = '22222222-2222-4222-8222-222222222222'
const envelope = (caseId: string) => authorizePlatformDecision('union.case.escalated', caseId, {
  organizationId: org, resourceId: caseId, actionType: 'case:escalate',
  actor: { id: 'steward-1', type: 'user', authorityScope: ['case:escalate'] }, authorityScope: ['case:escalate'],
  input: { caseId, reason: 'committed reason' }, policy: { id: 'labour.case.escalation', version: '1.0.0', domain: 'labour' },
}, { operation: 'POST /api/cases/[caseId]/escalate' })
const row = (claimId: string, metadata: Record<string, unknown>, at = '2026-12-01T00:00:00Z') =>
  ({ claimId, organizationId: org, metadata, createdAt: new Date(at) })

beforeEach(() => {
  m.locked = true; m.pages = []; m.settledIds = []; m.selects = 0
  vi.stubEnv('UE_DECISION_PROOF_SETTLEMENT_BATCH', '3')
  vi.stubEnv('UE_DECISION_PROOF_SETTLEMENT_WINDOW_DAYS', '30')
  m.inspect.mockReset()
  m.inspect.mockImplementation(async (committed: { decisionId: string }) =>
    ({ status: m.settledIds.includes(committed.decisionId) ? 'already_recorded' : 'pending', decisionId: committed.decisionId }))
  m.settle.mockReset()
  m.settle.mockImplementation(async (committed: { decisionId: string }) => ({ status: 'recorded', decisionId: committed.decisionId }))
})
afterEach(() => {
  expect(m.settle).not.toHaveBeenCalled()
  vi.unstubAllEnvs()
})

describe('historical platform decision-proof reconciliation (CR-23)', () => {
  it('reports a skipped run and reads nothing while another run holds the worker lock', async () => {
    m.locked = false
    const report = await runDecisionProofSettlement()
    expect(report).toMatchObject({ skipped: true, candidates: 0 })
    expect(m.selects).toBe(0)
    expect(m.settle).not.toHaveBeenCalled()
  })

  it('preserves verified settlements but never signs self-hashed historical metadata without a ledger', async () => {
    const done = envelope('case-done'), unsigned = envelope('case-unsigned')
    m.settledIds = [done.decisionId]
    m.pages = [[row('case-done', { escalationDecisionProof: done }), row('case-unsigned', { escalationDecisionProof: unsigned })]]
    const report = await runDecisionProofSettlement()
    expect(m.inspect.mock.calls).toEqual([[done, { requireProviderObject: true }], [unsigned, { requireProviderObject: true }]])
    expect(report).toMatchObject({
      skipped: false, candidates: 2, alreadySettled: 1, recorded: 0, deferred: 0, pending: [],
      reconciliation: [{ decisionId: unsigned.decisionId, claimId: 'case-unsigned', reason: 'UNAUTHENTICATED_METADATA_WITHOUT_LEDGER_RECORD' }],
    })
  })

  it.each(['LEDGER_READ_UNAVAILABLE', 'PROVIDER_OBJECT_UNAVAILABLE', 'LEDGER_SIGNING_KEY_UNAVAILABLE'])(
    'keeps %s distinct from absent historical authority and creates no proof', async (reason) => {
      const original = envelope('case-unavailable')
      m.pages = [[row('case-unavailable', { escalationDecisionProof: original })]]
      m.inspect.mockResolvedValue({ status: 'reconciliation_required', decisionId: original.decisionId, reason })
      const report = await runDecisionProofSettlement()
      expect(report).toMatchObject({ recorded: 0, alreadySettled: 0, pending: [],
        reconciliation: [{ decisionId: original.decisionId, claimId: 'case-unavailable', reason }] })
    },
  )

  it('retains tampered historical metadata as reconciliation without requesting a signature', async () => {
    const original = envelope('case-tampered')
    const tampered = { ...original, decision: { ...original.decision, input: { caseId: 'case-tampered', reason: 'rewritten' } } }
    const parsed = readPlatformDecisionEnvelope(tampered)
    expect(parsed.kind).toBe('tampered')
    if (parsed.kind !== 'tampered') throw new Error('Expected tampered fixture')
    m.pages = [[row('case-tampered', { escalationDecisionProof: tampered })]]
    m.inspect.mockResolvedValue({ status: 'reconciliation_required', decisionId: parsed.decisionId, reason: parsed.reason })
    const report = await runDecisionProofSettlement()
    expect(report).toMatchObject({ recorded: 0, alreadySettled: 0,
      reconciliation: [{ claimId: 'case-tampered', decisionId: original.decisionId, reason: 'INPUT_DIGEST_MISMATCH' }] })
  })

  it('also refuses unsigned unregistered metadata when the registered lane is installed', async () => {
    const original = envelope('case-unregistered')
    m.pages = [[row('case-unregistered', { escalationDecisionProof: original })]]
    const report = await runDecisionProofSettlement(new Date(), true)
    expect(report.reconciliation).toEqual([{ decisionId: original.decisionId, claimId: 'case-unregistered',
      reason: 'UNAUTHENTICATED_METADATA_WITHOUT_LEDGER_RECORD' }])
  })

  it('refuses a verification receipt for a different decision', async () => {
    const original = envelope('case-original')
    m.pages = [[row('case-original', { escalationDecisionProof: original })]]
    m.inspect.mockResolvedValue({ status: 'already_recorded', decisionId: envelope('case-other').decisionId })
    const report = await runDecisionProofSettlement()
    expect(report.alreadySettled).toBe(0)
    expect(report.reconciliation[0]?.reason).toBe('OBLIGATION_VERIFICATION_ID_MISMATCH')
  })

  it('pages past a backlog of settled envelopes so a newer pending one is reached, deferring beyond the batch', async () => {
    const backlog = Array.from({ length: 500 }, (_, i) => {
      const claimId = `case-old-${i}`
      const settled = envelope(claimId)
      m.settledIds.push(settled.decisionId)
      return row(claimId, { escalationDecisionProof: settled })
    })
    const fresh = ['a', 'b', 'c', 'd'].map((k) => envelope(`case-${k}`))
    m.pages = [backlog, fresh.map((e, i) => row(`case-${'abcd'[i]}`, { escalationDecisionProof: e }))]
    const report = await runDecisionProofSettlement()
    expect(report).toMatchObject({ alreadySettled: 500, recorded: 0, deferred: 1, candidates: 504 })
    expect(report.reconciliation.map(({ decisionId }) => decisionId)).toEqual(fresh.slice(0, 3).map(({ decisionId }) => decisionId))
  })

  it('reports inconsistent verification for reconciliation instead of counting a ledger ID match', async () => {
    const original = envelope('case-origin')
    m.pages = [[row('case-origin', { escalationDecisionProof: original }), row('case-wrong', { escalationDecisionProof: original })]]
    m.inspect.mockResolvedValue({ status: 'reconciliation_required', decisionId: original.decisionId, reason: 'LEDGER_RECORD_CONFLICT' })
    const report = await runDecisionProofSettlement()
    expect(report.alreadySettled).toBe(0)
    expect(report.reconciliation.map(({ reason }) => reason)).toEqual(['LEDGER_RECORD_CONFLICT', 'OBLIGATION_BINDING_INVALID'])
    expect(m.inspect).toHaveBeenCalledExactlyOnceWith(original, { requireProviderObject: true })
    expect(m.settle).not.toHaveBeenCalled()
  })

  it.each([
    ['UE_DECISION_PROOF_SETTLEMENT_WINDOW_DAYS', '0'],
    ['UE_DECISION_PROOF_SETTLEMENT_WINDOW_DAYS', '3651'],
    ['UE_DECISION_PROOF_SETTLEMENT_BATCH', '2.5'],
    ['UE_DECISION_PROOF_SETTLEMENT_BATCH', 'oops'],
  ])('refuses an invalid setting %s=%s before discovery', async (name, value) => {
    vi.stubEnv(name, value)
    await expect(runDecisionProofSettlement()).rejects.toThrow(name)
    expect(m.selects).toBe(0)
  })
})
