import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  withApi: vi.fn(),
  listTenantExits: vi.fn(),
  proposeTenantExit: vi.fn(),
  readTenantExit: vi.fn(),
  verifyTenantExit: vi.fn(),
  authorizeTenantExit: vi.fn(),
  exportTenantExit: vi.fn(),
  deliverTenantExit: vi.fn(),
  revokeTenantExitAccess: vi.fn(),
  cancelTenantExit: vi.fn(),
  readTenantExitPart: vi.fn(),
  readBlobBounded: vi.fn(),
  inspectDecisionProofExitInventory: vi.fn(),
}));

class OrganizationExportError extends Error { constructor(readonly code: string) { super(code); } }
class TenantExitError extends Error {
  constructor(readonly code: string) { super(code); }
}
const apiError = (status: number) => (message: string) => Object.assign(new Error(message), { status });

vi.mock('@/lib/api/framework', async () => {
  const { z } = await import('zod');
  return {
    withApi: m.withApi,
    zUUID: z.guid(),
    ApiError: { badRequest: apiError(400), notFound: apiError(404), forbidden: apiError(403), conflict: apiError(409), capabilityUnavailable: apiError(501) },
  };
});
vi.mock('@/db/db', () => ({ db: 'tx' }));
vi.mock('@/lib/blob-client', () => ({ readBlobBounded: m.readBlobBounded }));
vi.mock('@/lib/audit/decision-proof-registry-runtime', () => ({
  inspectDecisionProofExitInventory: m.inspectDecisionProofExitInventory,
}));
vi.mock('@/lib/tenant-exit/organization-export', () => ({ OrganizationExportError }));
vi.mock('@/lib/tenant-exit/programme', async () => {
  const { z } = await import('zod');
  return {
    TenantExitError,
    proposeTenantExitInput: z.object({}).passthrough(),
    tenantExitActionInput: z.object({}).passthrough(),
    listTenantExits: m.listTenantExits, proposeTenantExit: m.proposeTenantExit, readTenantExit: m.readTenantExit, verifyTenantExit: m.verifyTenantExit,
    authorizeTenantExit: m.authorizeTenantExit, exportTenantExit: m.exportTenantExit, deliverTenantExit: m.deliverTenantExit,
    revokeTenantExitAccess: m.revokeTenantExitAccess, cancelTenantExit: m.cancelTenantExit, readTenantExitPart: m.readTenantExitPart,
  };
});

const ID = '4f0b1e0a-5b1c-4c2e-9a53-0f4d3a1d7a10';
const actor = { organizationId: 'org_1', userId: 'admin_1' };
const ctx = (extra: Record<string, unknown> = {}) => ({ ...actor, request: new Request('https://app.test'), params: { id: ID }, ...extra });
const config = (index = 0) => m.withApi.mock.calls[index][0];

describe('governed tenant exit routes (OPS-07)', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    m.withApi.mockImplementation((_cfg: unknown, handler: (c: Record<string, unknown>) => Promise<unknown>) => (c = {}) => handler(c));
  });

  it('proposes as the acting administrator and reports a second live programme as a conflict', async () => {
    const { POST, GET } = await import('../admin/tenant-exit/programmes/route');
    expect(config(0)).toMatchObject({ rlsOrgContext: true, auth: { minRole: 'admin' } });
    m.proposeTenantExit.mockResolvedValueOnce({ programme: { id: ID }, replayed: false });
    await POST(ctx({ body: { reason: 'x' } }));
    expect(m.proposeTenantExit).toHaveBeenCalledWith('tx', actor, { reason: 'x' });
    m.proposeTenantExit.mockRejectedValueOnce(new TenantExitError('live_programme_exists'));
    await expect(POST(ctx({ body: {} }))).rejects.toMatchObject({ status: 409 });
    m.listTenantExits.mockResolvedValueOnce([]);
    expect(await GET(ctx())).toEqual({ programmes: [] });
  });

  it('dispatches each step to its service with the real ports and maps refusals', async () => {
    const { POST, GET } = await import('../admin/tenant-exit/programmes/[id]/route');
    for (const service of [m.authorizeTenantExit, m.exportTenantExit, m.deliverTenantExit, m.cancelTenantExit]) service.mockResolvedValue({ id: ID });
    await POST(ctx({ body: { action: 'authorize' } }));
    expect(m.authorizeTenantExit).toHaveBeenCalledWith('tx', actor, ID);
    await POST(ctx({ body: { action: 'export' } }));
    const exportPorts = m.exportTenantExit.mock.calls[0][3];
    await exportPorts.readAttachment('container-a', 'path/doc.pdf', 10);
    expect(m.readBlobBounded).toHaveBeenCalledWith('path/doc.pdf', 10, 'container-a');
    await POST(ctx({ body: { action: 'deliver', recipient: 'Successor', receiptSha256: 'a'.repeat(64) } }));
    expect(m.deliverTenantExit).toHaveBeenCalledWith('tx', actor, ID, { action: 'deliver', recipient: 'Successor', receiptSha256: 'a'.repeat(64) });
    m.deliverTenantExit.mockRejectedValueOnce(new TenantExitError('export_verification_failed'));
    await expect(POST(ctx({ body: { action: 'deliver', recipient: 'Successor', receiptSha256: 'a'.repeat(64) } })))
      .rejects.toMatchObject({ status: 409, message: 'export_verification_failed' });
    m.revokeTenantExitAccess.mockRejectedValueOnce(new TenantExitError('revocation_verification_unavailable'));
    await expect(POST(ctx({ body: { action: 'revoke_access' } })))
      .rejects.toMatchObject({ status: 409, message: 'revocation_verification_unavailable' });
    expect(m.revokeTenantExitAccess).toHaveBeenCalledWith('tx', actor, ID);
    await POST(ctx({ body: { action: 'cancel', reason: 'Board withdrew it' } }));
    expect(m.cancelTenantExit).toHaveBeenCalled();
    m.authorizeTenantExit.mockRejectedValueOnce(new TenantExitError('approval_required'));
    await expect(POST(ctx({ body: { action: 'authorize' } }))).rejects.toMatchObject({ status: 409, message: 'approval_required' });
    m.authorizeTenantExit.mockRejectedValueOnce(new TenantExitError('not_found'));
    await expect(POST(ctx({ body: { action: 'authorize' } }))).rejects.toMatchObject({ status: 404 });
    await expect(POST(ctx({ params: { id: 'nope' }, body: { action: 'authorize' } }))).rejects.toMatchObject({ status: 400 });
    m.readTenantExit.mockResolvedValueOnce({ id: ID });
    m.verifyTenantExit.mockResolvedValueOnce({ deletionExecutedByProduct: false });
    m.inspectDecisionProofExitInventory.mockResolvedValueOnce({ state: 'registry_unavailable' });
    expect(await GET(ctx())).toEqual({ programme: { id: ID },
      verification: { deletionExecutedByProduct: false, decisionProofs: { state: 'registry_unavailable' } } });
    expect(m.inspectDecisionProofExitInventory).toHaveBeenCalledExactlyOnceWith(actor.organizationId);
  });

  it('does not query proof inventory for a programme outside the bound organization', async () => {
    const { GET } = await import('../admin/tenant-exit/programmes/[id]/route');
    m.readTenantExit.mockRejectedValueOnce(new TenantExitError('not_found'));
    await expect(GET(ctx())).rejects.toMatchObject({ status: 404 });
    expect(m.inspectDecisionProofExitInventory).not.toHaveBeenCalled();
  });

  it('serves one decrypted part base64-encoded, refusing a bad sequence and a missing part', async () => {
    const { GET } = await import('../admin/tenant-exit/programmes/[id]/parts/[sequence]/route');
    m.readTenantExitPart.mockResolvedValueOnce({ sequence: 2, relation: 'public.documents', sha256: 'b'.repeat(64), bytes: Buffer.from('hello') });
    expect(await GET(ctx({ params: { id: ID, sequence: '2' } }))).toEqual({ sequence: 2, relation: 'public.documents', sha256: 'b'.repeat(64), bytesBase64: Buffer.from('hello').toString('base64') });
    expect(m.readTenantExitPart).toHaveBeenCalledWith('tx', actor, ID, 2);
    await expect(GET(ctx({ params: { id: ID, sequence: '0' } }))).rejects.toMatchObject({ status: 400 });
    m.readTenantExitPart.mockRejectedValueOnce(new TenantExitError('part_not_found'));
    await expect(GET(ctx({ params: { id: ID, sequence: '9' } }))).rejects.toMatchObject({ status: 404 });
    m.readTenantExitPart.mockRejectedValueOnce(new TenantExitError('export_verification_failed'));
    await expect(GET(ctx({ params: { id: ID, sequence: '2' } }))).rejects.toMatchObject({ status: 409, message: 'export_verification_failed' });
  });
  it('answers501 for missing portability/content authority on capture and legacy release', async () => {
    const { POST } = await import('../admin/tenant-exit/programmes/[id]/route');
    m.exportTenantExit.mockRejectedValueOnce(new OrganizationExportError('export_classification_unavailable'));
    await expect(POST(ctx({ body: { action: 'export' } }))).rejects.toMatchObject({ status: 501, message: 'export_classification_unavailable' });
    const { GET } = await import('../admin/tenant-exit/programmes/[id]/parts/[sequence]/route');
    m.readTenantExitPart.mockRejectedValueOnce(new OrganizationExportError('export_classification_unavailable'));
    await expect(GET(ctx({ params: { id: ID, sequence: '1' } }))).rejects.toMatchObject({ status: 501, message: 'export_classification_unavailable' });
    expect(m.readBlobBounded).not.toHaveBeenCalled();
  });

});
