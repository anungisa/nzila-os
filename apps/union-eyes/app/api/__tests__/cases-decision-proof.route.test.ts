import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ actor: vi.fn(), find: vi.fn(), inspect: vi.fn(), settle: vi.fn(), registered: vi.fn(), rows: [] as unknown[] }))
vi.mock('@/lib/audit/decision-proof-registry-runtime', () => ({ inspectRegisteredCaseProofs: m.registered }))
vi.mock('@/lib/cases/case-authorization', () => ({
  getCaseActor: m.actor, findReadableCase: m.find, caseAuthorizationResponse: () => null,
}))
vi.mock('@/services/platform-economics/entitlement-guard', () => ({ requireEntitlement: vi.fn(async () => undefined) }))
vi.mock('@/lib/api/authorization-denial', () => ({ authorizationDenialResponse: () => null }))
vi.mock('@/lib/auth/canonical-bootstrap', () => ({ currentStateContextEnabled: () => false }))
vi.mock('@/lib/db/with-rls-context', () => ({
  withRLSContext: async (fn: (tx: unknown) => Promise<unknown>) =>
    fn({ select: () => ({ from: () => ({ where: () => ({ limit: async () => m.rows }) }) }) }),
}))
vi.mock('@/lib/audit/platform-decision-obligation', async (original) => ({
  ...(await original<typeof import('@/lib/audit/platform-decision-obligation')>()),
  inspectPlatformDecisionProof: m.inspect,
  settlePlatformDecisionProof: m.settle,
}))

const { GET } = await import('../cases/[caseId]/decision-proof/route')
const caseId = '11111111-1111-4111-8111-111111111111'
const call = () => GET(new Request(`http://localhost/api/cases/${caseId}/decision-proof`), { params: Promise.resolve({ caseId }) })

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('UE_DECISION_PROOF_REGISTRY_MODE', undefined)
  m.registered.mockResolvedValue(new Map())
  m.actor.mockResolvedValue({ userId: 'member-1', organizationId: 'org-1', role: 'member' })
  m.find.mockResolvedValue({ claimId: caseId })
  m.rows = [{ claimId: caseId, metadata: { decision_proof: { committed: 'intake' }, escalationDecisionProof: { committed: 'escalation' } } }]
  m.inspect.mockImplementation(async (committed?: { committed: string }) =>
    committed?.committed === 'intake' ? { status: 'already_recorded', decisionId: 'd-intake' }
      : committed ? { status: 'pending', decisionId: 'd-escalation' } : null)
})
afterEach(() => vi.unstubAllEnvs())

describe('GET /api/cases/[caseId]/decision-proof (CR-15)', () => {
  it('answers 404 without inspecting any proof when the caller cannot read the case', async () => {
    m.find.mockResolvedValueOnce(null)
    const response = await call()
    expect(response.status).toBe(404)
    expect(m.inspect).not.toHaveBeenCalled()
  })

  it('reports each committed envelope state read-only and never seals', async () => {
    const response = await call()
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    const body = await response.json()
    expect(body).toMatchObject({ caseId, mode: 'platform_ledger' })
    expect(body.decisions).toEqual([
      expect.objectContaining({ stage: 'intake', state: 'verified', decisionId: 'd-intake' }),
      expect.objectContaining({ stage: 'escalation', state: 'pending', decisionId: 'd-escalation', resubmissionRequired: false }),
    ])
    expect(m.settle).not.toHaveBeenCalled()
  })

  it('reports no decisions for a case filed before envelopes existed', async () => {
    m.rows = [{ claimId: caseId, metadata: {} }]
    expect((await (await call()).json()).decisions).toEqual([])
  })

  it('prefers the scoped registration and uses only read-only fallback for an unregistered stage', async () => {
    vi.stubEnv('UE_DECISION_PROOF_REGISTRY_MODE', 'dual')
    m.registered.mockResolvedValue(new Map([['intake', { status: 'reconciliation_required', decisionId: 'registered', reason: 'private operator reason' }]]))
    const body = await (await call()).json()
    expect(m.registered).toHaveBeenCalledExactlyOnceWith('org-1', caseId)
    expect(m.inspect).toHaveBeenCalledExactlyOnceWith({ committed: 'escalation' })
    expect(body.decisions).toEqual([
      expect.objectContaining({ stage: 'intake', state: 'reconciliation_required', decisionId: 'registered' }),
      expect.objectContaining({ stage: 'escalation', state: 'pending' }),
    ])
    expect(JSON.stringify(body)).not.toContain('private operator reason')
    expect(m.settle).not.toHaveBeenCalled()
  })
})
