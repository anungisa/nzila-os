import { beforeEach, expect, it, vi } from 'vitest'
const m = vi.hoisted(() => ({ read: vi.fn(), transaction: vi.fn(), config: undefined as unknown }))
vi.mock('@/lib/api/framework', async () => ({ ApiError: (await import('@/lib/api/errors')).ApiError,
  withApi: (config: unknown, handler: (context: unknown) => Promise<unknown>) => { m.config = config; return handler } }))
vi.mock('@/lib/db/with-rls-context', () => ({ withRLSContext: m.transaction }))
vi.mock('@/lib/retention/information-inventory', () => ({ readInformationInventory: m.read }))
const { GET } = await import('../admin/retention/inventory/route')
const organizationId = '11111111-1111-4111-8111-111111111111'
const invoke = (organization: string | undefined = organizationId, expected = organizationId) => (GET as unknown as (input: unknown) => Promise<unknown>)({ request: new Request('https://example.test/api/admin/retention/inventory', { headers: { 'x-ue-expected-organization': expected } }), organizationId: organization, userId: 'canonical-admin' })
beforeEach(() => { vi.clearAllMocks(); m.transaction.mockImplementation(async (_scope, work) => work('tenant-transaction')); m.read.mockResolvedValue({ state: 'adoption_required', inventory: null, exportAuthorized: false, externalCopiesVerified: false }) })
it('binds canonical administrator and organization to the actual inventory service', async () => { expect(await invoke()).toMatchObject({ state: 'adoption_required', inventory: null }); expect(m.config).toMatchObject({ auth: { required: true, minRole: 'admin' } }); expect(m.read).toHaveBeenCalledExactlyOnceWith('tenant-transaction', { organizationId, userId: 'canonical-admin' }) })
it('rejects a changed organization before entering any transaction', async () => { await expect(invoke(organizationId, '22222222-2222-4222-8222-222222222222')).rejects.toThrow('selected organization changed'); expect(m.read).not.toHaveBeenCalled(); expect(m.transaction).not.toHaveBeenCalled() })
it('preserves service denials rather than fabricating an empty inventory', async () => { m.read.mockRejectedValue(new Error('Authority unavailable')); await expect(invoke()).rejects.toThrow('Authority unavailable') })
