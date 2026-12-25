import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  withApi: vi.fn(),
  expireRetainedImportSources: vi.fn(),
}));

vi.mock('@/lib/api/framework', () => ({
  withApi: m.withApi,
  z: require('zod').z,
  zUUID: require('zod').guid(),
  ApiError: { badRequest: (msg: string) => Object.assign(new Error(msg), { status: 400 }) },
}));
vi.mock('@/lib/ingestion/reconciliation', () => ({ expireRetainedImportSources: m.expireRetainedImportSources }));

const BATCH_ID = '4f0b1e0a-5b1c-4c2e-9a53-0f4d3a1d7a10';
const loadRoute = () => import('../admin/ingest/batches/[id]/retention/route');

describe('POST /api/admin/ingest/batches/[id]/retention (AFP-10; platform 0126)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.withApi.mockImplementation((_cfg: unknown, handler: (ctx: any) => Promise<unknown>) => (ctx: any = {}) => handler(ctx));
    m.expireRetainedImportSources.mockResolvedValue({ expired: 2, retentionDays: 180 });
  });

  it('applies the retention rule in the administrator\'s own tenant transaction, as the acting user, with an empty strict body', async () => {
    vi.resetModules();
    const { POST } = await loadRoute();
    const result = await POST({ params: { id: BATCH_ID }, organizationId: 'org_1', userId: 'admin_1' });
    const [config] = m.withApi.mock.calls[0];
    expect(config).toMatchObject({ rlsOrgContext: true, auth: { minRole: 'admin' } });
    expect(config.body.safeParse({ expire: 'everything' }).success).toBe(false);
    expect(m.expireRetainedImportSources).toHaveBeenCalledWith({ organizationId: 'org_1', batchId: BATCH_ID, actorId: 'admin_1' });
    expect(result).toEqual({ expired: 2, retentionDays: 180 });
  });

  it('expires nothing without an organization and an acting user, or for an id that is not a UUID', async () => {
    const { POST } = await loadRoute();
    await expect(POST({ params: { id: BATCH_ID }, userId: 'admin_1' })).rejects.toMatchObject({ status: 400 });
    await expect(POST({ params: { id: BATCH_ID }, organizationId: 'org_1' })).rejects.toMatchObject({ status: 400 });
    await expect(POST({ params: { id: 'batch_1' }, organizationId: 'org_1', userId: 'admin_1' })).rejects.toMatchObject({ status: 400 });
    expect(m.expireRetainedImportSources).not.toHaveBeenCalled();
  });
});
