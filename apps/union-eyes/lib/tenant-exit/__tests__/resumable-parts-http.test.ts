import { beforeEach, expect, it, vi } from 'vitest'
const m = vi.hoisted(() => ({ actor: vi.fn(), entitlement: vi.fn(), part: vi.fn(), resume: vi.fn(), transaction: vi.fn() }))
vi.mock('@/lib/auth/canonical-context', () => ({ withCanonicalApiContext: (work: () => Promise<unknown>) => work() }))
vi.mock('@/lib/cases/case-authorization', () => ({ getCaseActor: m.actor, caseAuthorizationResponse: () => null }))
vi.mock('@/lib/db/with-rls-context', () => ({ withRLSContext: m.transaction }))
vi.mock('@/services/platform-economics/entitlement-guard', () => ({ requireEntitlement: m.entitlement }))
vi.mock('../service', () => ({ downloadTenantExitArtifactPartIn: m.part, resumeTenantExitArtifactIn: m.resume, TenantExitError: class extends Error {} }))
const { GET, POST } = await import('../../../app/api/tenant-exit/requests/[id]/artifact/parts/route')
const id = '11111111-1111-4111-8111-111111111111'
const actor = { userId: 'synthetic', organizationId: id }
const context = { params: Promise.resolve({ id }) }
beforeEach(() => {
  vi.clearAllMocks(); m.actor.mockResolvedValue(actor); m.entitlement.mockResolvedValue(undefined)
  m.transaction.mockImplementation((work: (tx: string) => Promise<unknown>) => work('owned-tx'))
})
it('returns bounded part bytes and checkpoint after canonical actor, entitlement and tenant transaction admission', async () => {
  m.part.mockResolvedValue({ artifactId: id, bytes: Buffer.from('owned bytes'), checkpoint: { seal: 'synthetic' }, downloadToken: null })
  const response = await POST(new Request('https://app.test/api/parts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ checkpoint: { seal: 'prior' } }) }), context)
  expect(response.status).toBe(200); expect(response.headers.get('cache-control')).toBe('private, no-store')
  expect(await response.json()).toEqual({ artifactId: id, bytesBase64: Buffer.from('owned bytes').toString('base64'), checkpoint: { seal: 'synthetic' }, downloadToken: null })
  expect(m.entitlement).toHaveBeenCalledWith(id, 'grievance_case_suite')
  expect(m.part).toHaveBeenCalledWith('owned-tx', actor, id, { seal: 'prior' })
})
it('recovers own durable checkpoint without starting another part release', async () => {
  m.resume.mockResolvedValue({ checkpoint: null })
  const response = await GET(new Request('https://app.test/api/parts'), context)
  expect(await response.json()).toEqual({ checkpoint: null }); expect(m.part).not.toHaveBeenCalled()
  expect(m.resume).toHaveBeenCalledWith('owned-tx', actor, id)
})
it('refuses cross-site requests and undeclared body authority claims before the part port', async () => {
  for (const [body, origin] of [[{}, 'https://foreign.test'], [{ authorized: true }, 'https://app.test']] as const) {
    const response = await POST(new Request('https://app.test/api/parts', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) }), context)
    expect(response.status).toBe(origin.includes('foreign') ? 403 : 400)
  }
  expect(m.part).not.toHaveBeenCalled()
})
