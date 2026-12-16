import { beforeEach, expect, it, vi } from 'vitest'
import { AuthorityStoreError } from '@/lib/authority/store/executor'
const m = vi.hoisted(() => ({ create: vi.fn(), actor: vi.fn() }))
vi.mock('@/lib/cases/case-authorization', () => ({ getCaseActor: m.actor, caseAuthorizationResponse: () => null }))
vi.mock('@/lib/db/with-rls-context', () => ({ withRLSContext: async (work: (tx: unknown) => Promise<unknown>) => work('tenant-tx') }))
vi.mock('@/lib/authority/store/route-adapter', () => ({ drizzleExecutor: (tx: unknown) => tx, kernelDeps: {} }))
vi.mock('@/lib/authority/store/workaid-disclosure', () => ({ createWorkAidShare: m.create }))
const { POST } = await import('../workaid/shares/route')
const matterId = '11111111-1111-4111-8111-111111111111'
const request = (body: unknown) => POST(new Request('https://example.test/api/workaid/shares', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }))
beforeEach(() => { vi.clearAllMocks(); m.actor.mockResolvedValue({ organizationId: 'canonical-org', userId: 'canonical-actor' }); m.create.mockResolvedValue(['share-id']) })
it('rejects missing purpose before any release mutation', async () => { expect((await request({ matterId, categories: ['case_summary'], confirm: true })).status).toBe(400); expect(m.create).not.toHaveBeenCalled() })
it('rejects unexpected organization or authority fields instead of accepting caller authority', async () => { expect((await request({ matterId, purpose: 'Member purpose', confirm: true, organizationId: 'foreign-org' })).status).toBe(400); expect(m.create).not.toHaveBeenCalled() })
it('passes exact purpose and canonical actor to existing authority store without claiming external delivery', async () => { const response = await request({ matterId, purpose: 'Member purpose', categories: ['case_summary'], confirm: true }); expect(response.status).toBe(201); expect(m.create).toHaveBeenCalledWith('tenant-tx', {}, expect.objectContaining({ organizationId: 'canonical-org', actorUserId: 'canonical-actor', matterId, purpose: 'Member purpose' })); expect(await response.json()).toMatchObject({ delivered: false, counselAcknowledged: false }) })
it('exposes purpose substitution as a conflict without exposing the member purpose', async () => { m.create.mockRejectedValue(new AuthorityStoreError('PRECONDITION', 'RELEASE_PURPOSE_MISMATCH: refresh exact confidential purpose')); const response = await request({ matterId, purpose: 'Different purpose', confirm: true }); expect(response.status).toBe(409); const body = await response.json(); expect(body).toMatchObject({ code: 'RELEASE_PURPOSE_MISMATCH' }); expect(JSON.stringify(body)).not.toContain('confidential') })
