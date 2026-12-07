import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  withApi: vi.fn(),
  withRLSContext: vi.fn(),
  runRetention: vi.fn(),
  retentionDue: vi.fn(),
  placeLegalHold: vi.fn(),
  releaseLegalHold: vi.fn(),
  listLegalHolds: vi.fn(),
  preparePrivacyNotice: vi.fn(),
  changePrivacyNotice: vi.fn(),
  listPrivacyNotices: vi.fn(),
}));

class LegalHoldError extends Error {
  constructor(readonly code: string) { super(code); }
}
const apiError = (status: number) => (message: string) => Object.assign(new Error(message), { status });

vi.mock('@/lib/api/framework', () => ({
  withApi: m.withApi,
  z: require('zod').z,
  zUUID: require('zod').guid(),
  ApiError: { badRequest: apiError(400), notFound: apiError(404), forbidden: apiError(403), conflict: apiError(409) },
}));
vi.mock('@/db/db', () => ({ db: { execute: vi.fn().mockResolvedValue([]) } }));
vi.mock('@/lib/db/with-rls-context', () => ({ withRLSContext: m.withRLSContext }));
vi.mock('@/lib/retention/disposition', () => ({ runRetention: m.runRetention, retentionDue: m.retentionDue }));
vi.mock('@/lib/retention/legal-holds', async () => ({
  ...(await vi.importActual<typeof import('@/lib/retention/legal-holds')>('@/lib/retention/legal-holds')),
  LegalHoldError, placeLegalHold: m.placeLegalHold, releaseLegalHold: m.releaseLegalHold, listLegalHolds: m.listLegalHolds,
}));
vi.mock('@/lib/operations/privacy-notices', async () => ({
  ...(await vi.importActual<typeof import('@/lib/operations/privacy-notices')>('@/lib/operations/privacy-notices')),
  preparePrivacyNotice: m.preparePrivacyNotice, changePrivacyNotice: m.changePrivacyNotice, listPrivacyNotices: m.listPrivacyNotices,
}));
vi.mock('@/lib/operations/control-api', () => ({
  assertOperationalRequestOrganization: vi.fn(),
  operationalApiError: (error: unknown) => { throw error; },
}));

const ID = '4f0b1e0a-5b1c-4c2e-9a53-0f4d3a1d7a10';
const NOTICE = '5f0b1e0a-5b1c-4c2e-9a53-0f4d3a1d7a11';
const ctx = (extra: Record<string, unknown> = {}) => ({ organizationId: 'org_1', userId: 'admin_1', request: new Request('https://app.test'), params: {}, ...extra });
const config = (index = 0) => m.withApi.mock.calls[index][0];

describe('retention, legal hold and privacy notice routes (AFP-10)', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    m.withApi.mockImplementation((_cfg: unknown, handler: (c: any) => Promise<unknown>) => (c: any = {}) => handler(c));
    m.withRLSContext.mockImplementation((_c: unknown, work: (tx: unknown) => Promise<unknown>) => Promise.resolve(work('tx')));
    for (const service of [m.preparePrivacyNotice, m.changePrivacyNotice, m.listPrivacyNotices, m.placeLegalHold, m.releaseLegalHold, m.listLegalHolds, m.retentionDue]) service.mockResolvedValue({});
  });

  it('applies the retention schedule as the acting administrator in the tenant transaction, with an empty strict body', async () => {
    const { POST } = await import('../admin/retention/route');
    m.runRetention.mockResolvedValue({ receipts: [], disposition: 'expire', cryptographicErasure: false });
    await POST(ctx());
    const post = m.withApi.mock.calls.find((call) => call[0].body)![0];
    expect(post).toMatchObject({ rlsOrgContext: true, auth: { minRole: 'admin' } });
    expect(post.body.safeParse({ everything: true }).success).toBe(false);
    expect(m.runRetention).toHaveBeenCalledWith(expect.anything(), { organizationId: 'org_1', userId: 'admin_1' });
    await expect(POST(ctx({ userId: undefined }))).rejects.toMatchObject({ status: 400 });
  });

  it('places a hold only over known data classes, with authority and reason, as the acting administrator', async () => {
    const { POST } = await import('../admin/retention/legal-holds/route');
    const post = m.withApi.mock.calls.find((call) => call[0].body)![0];
    expect(post).toMatchObject({ rlsOrgContext: true, auth: { minRole: 'admin' }, successStatus: 201 });
    expect(post.body.safeParse({ dataClasses: ['everything'], reason: 'A reason long enough', legalAuthority: 'Order' }).success).toBe(false);
    expect(post.body.safeParse({ dataClasses: ['document'], reason: 'short', legalAuthority: 'Order' }).success).toBe(false);
    const body = { dataClasses: ['document'], reason: 'Preservation order in a dispute', legalAuthority: 'Tribunal order' };
    await POST(ctx({ body }));
    expect(m.placeLegalHold).toHaveBeenCalledWith(expect.anything(), { organizationId: 'org_1', userId: 'admin_1' }, body);
  });

  it('releases a hold only by id, and answers 403 to the administrator who placed it', async () => {
    const { POST } = await import('../admin/retention/legal-holds/[id]/release/route');
    await expect(POST(ctx({ params: { id: 'nope' }, body: { reason: 'The dispute was settled' } }))).rejects.toMatchObject({ status: 400 });
    m.releaseLegalHold.mockRejectedValueOnce(new LegalHoldError('same_person'));
    await expect(POST(ctx({ params: { id: ID }, body: { reason: 'The dispute was settled' } }))).rejects.toMatchObject({ status: 403 });
    m.releaseLegalHold.mockRejectedValueOnce(new LegalHoldError('already_released'));
    await expect(POST(ctx({ params: { id: ID }, body: { reason: 'The dispute was settled' } }))).rejects.toMatchObject({ status: 409 });
  });

  it('prepares a privacy notice for a canonical incident id, keeping the content to its digest in the service', async () => {
    const { POST } = await import('../admin/operations/incidents/[id]/notices/route');
    const post = m.withApi.mock.calls.find((call) => call[0].body)![0];
    expect(post).toMatchObject({ auth: { required: true, minRole: 'president' }, successStatus: 201 });
    expect(post.body.safeParse({ recipientKind: 'press', recipientScope: 'All', content: 'x'.repeat(30) }).success).toBe(false);
    await expect(POST(ctx({ params: { id: 'nope' }, body: {} }))).rejects.toMatchObject({ status: 400 });
    const body = { recipientKind: 'supervisory_authority', recipientScope: 'Commissioner', content: 'Notice text for the commissioner of record' };
    await POST(ctx({ params: { id: ID }, body }));
    expect(m.preparePrivacyNotice).toHaveBeenCalledWith('tx', { userId: 'admin_1', organizationId: 'org_1' }, ID, body);
  });

  it('changes a notice only by canonical ids and a declared action, delivery always with evidence', async () => {
    const { POST } = await import('../admin/operations/incidents/[id]/notices/[noticeId]/route');
    const post = m.withApi.mock.calls[0][0];
    expect(post.body.safeParse({ action: 'deliver', method: 'mail' }).success).toBe(false);
    expect(post.body.safeParse({ action: 'close' }).success).toBe(false);
    await expect(POST(ctx({ params: { id: ID, noticeId: 'nope' }, body: { action: 'approve' } }))).rejects.toMatchObject({ status: 400 });
    await POST(ctx({ params: { id: ID, noticeId: NOTICE }, body: { action: 'approve' } }));
    expect(m.changePrivacyNotice).toHaveBeenCalledWith('tx', { userId: 'admin_1', organizationId: 'org_1' }, ID, NOTICE, { action: 'approve' });
    expect(config()).toMatchObject({ auth: { required: true, minRole: 'president' } });
  });
});
