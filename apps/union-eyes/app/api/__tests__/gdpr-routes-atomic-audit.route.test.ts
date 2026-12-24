import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const m = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  getOrganizationIdForUser: vi.fn(),
  createDataAccessRequest: vi.fn(),
  updateRequestStatus: vi.fn(),
  notifyDataAccessRequest: vi.fn(),
  saveCookieConsent: vi.fn(),
  getUserRequests: vi.fn(),
  persistAtomicAudit: vi.fn(),
  guardPublicIntake: vi.fn(),
  orgRows: [] as unknown[],
  tx: {} as Record<string, unknown>,
}));

vi.mock('@/lib/api-auth-guard', () => ({
  withApiAuth: (handler: unknown) => handler,
  getCurrentUser: m.getCurrentUser,
}));
vi.mock('@/lib/organization-utils', () => ({ getOrganizationIdForUser: m.getOrganizationIdForUser }));
vi.mock('@/lib/db/with-rls-context', () => ({
  withRLSContext: vi.fn(async (_ctx: unknown, fn: (t: unknown) => Promise<unknown>) => fn(m.tx)),
  withSystemContext: vi.fn(async (fn: (t: unknown) => Promise<unknown>) => fn(m.tx)),
}));
vi.mock('@/lib/public-intake/guard', () => ({ guardPublicIntake: m.guardPublicIntake }));
vi.mock('@/lib/audit/atomic-audit', () => ({ persistAtomicAudit: m.persistAtomicAudit }));
vi.mock('@/lib/gdpr/consent-manager', () => {
  class CookieConsentOwnershipError extends Error {}
  return {
    CookieConsentOwnershipError,
    CookieConsentManager: { saveCookieConsent: m.saveCookieConsent, getCookieConsent: vi.fn() },
    GdprRequestManager: {
      createDataAccessRequest: m.createDataAccessRequest,
      updateRequestStatus: m.updateRequestStatus,
      notifyDataAccessRequest: m.notifyDataAccessRequest,
      getUserRequests: m.getUserRequests,
    },
  };
});
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/db/schema', async () => ({ ...(await vi.importActual<Record<string, unknown>>('@/db/schema')), organizations: { id: 'id' } }));
vi.mock('drizzle-orm', async (importOriginal) => ({ ...(await importOriginal<typeof import('drizzle-orm')>()), eq: vi.fn(() => 'eq') }));

const ORG = '11111111-1111-4111-8111-111111111111';
const OTHER_ORG = '22222222-2222-4222-8222-222222222222';
const CONSENT_ID = '33333333-3333-4333-8333-333333333333';

const post = (path: string, body: unknown) =>
  new NextRequest(`http://localhost/api/gdpr/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('gdpr/data-export', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.getCurrentUser.mockResolvedValue({ id: 'u1' });
    m.getOrganizationIdForUser.mockResolvedValue(ORG);
    m.persistAtomicAudit.mockResolvedValue(undefined);
  });

  it('answers 501 and files, audits and notifies nothing: nothing here would ever process the request', async () => {
    const { POST } = await import('../gdpr/data-export/route');
    const response = await POST(post('data-export', { organizationId: ORG }));

    expect(response.status).toBe(501);
    expect(JSON.stringify(await response.json())).toContain('/api/privacy/dsar');
    expect(m.createDataAccessRequest).not.toHaveBeenCalled();
    expect(m.updateRequestStatus).not.toHaveBeenCalled();
    expect(m.notifyDataAccessRequest).not.toHaveBeenCalled();
    expect(m.persistAtomicAudit).not.toHaveBeenCalled();
  });

  it('is refused to a caller who is not signed in', async () => {
    const { POST } = await import('../gdpr/data-export/route');
    m.getCurrentUser.mockResolvedValue(null);
    expect((await POST(post('data-export', { organizationId: ORG }))).status).toBe(401);
  });

  it.each([
    ['rejected', /was rejected/],
    ['cancelled', /was cancelled/],
    ['pending', /has not been processed/],
    ['in_progress', /was not completed/],
  ])('reports an earlier %s request as what it is, never as still being processed', async (status, words) => {
    m.getUserRequests.mockResolvedValue([{ id: 'req1', status }]);
    const { GET } = await import('../gdpr/data-export/route');
    const response = await GET(new NextRequest('http://localhost/api/gdpr/data-export?requestId=req1'));
    const text = JSON.stringify(await response.json());
    expect(response.status).toBe(200);
    expect(text).toContain(`"status":"${status}"`);
    expect(text).toMatch(words);
    expect(text).not.toMatch(/still being processed/);
  });
});

describe('gdpr/cookie-consent POST (public)', () => {
  const body = { consentId: CONSENT_ID, organizationId: ORG, analytics: true };

  beforeEach(() => {
    vi.clearAllMocks();
    m.getCurrentUser.mockResolvedValue(null);
    m.guardPublicIntake.mockImplementation(async (request: Request) => ({ ok: true, json: await request.json() }));
    m.persistAtomicAudit.mockResolvedValue(undefined);
    m.saveCookieConsent.mockResolvedValue({ id: 'cc1', functional: false, analytics: true, marketing: false });
    const rows = () => m.orgRows;
    m.tx.select = () => ({ from: () => ({ where: () => ({ limit: async () => rows() }) }) });
    m.orgRows = [{ id: ORG }];
  });

  it('saves the preference and audits it on the same transaction, attributing an anonymous visitor to the system actor', async () => {
    const { POST } = await import('../gdpr/cookie-consent/route');
    const response = await POST(post('cookie-consent', body));

    expect(response.status).toBe(200);
    expect(m.saveCookieConsent).toHaveBeenCalledWith(expect.objectContaining({ organizationId: ORG, consentId: CONSENT_ID, analytics: true }), m.tx);
    expect(m.persistAtomicAudit).toHaveBeenCalledWith(
      m.tx,
      expect.objectContaining({ organizationId: ORG, userId: 'system:cookie-consent', action: 'gdpr.cookie_consent.save', resourceId: 'cc1' }),
    );
  });

  it('is bounded per client before it reads or writes anything', async () => {
    const { POST } = await import('../gdpr/cookie-consent/route');
    m.guardPublicIntake.mockResolvedValueOnce({ ok: false, response: new Response('{}', { status: 429 }) });

    const response = await POST(post('cookie-consent', body));

    expect(response.status).toBe(429);
    expect(m.guardPublicIntake).toHaveBeenCalledWith(expect.anything(), { bucket: 'write' });
    expect(m.saveCookieConsent).not.toHaveBeenCalled();
    expect(m.persistAtomicAudit).not.toHaveBeenCalled();
  });

  it('attributes the change to a signed-in member', async () => {
    const { POST } = await import('../gdpr/cookie-consent/route');
    m.getCurrentUser.mockResolvedValue({ id: 'member_1' });
    await POST(post('cookie-consent', body));

    expect(m.persistAtomicAudit).toHaveBeenCalledWith(m.tx, expect.objectContaining({ userId: 'member_1' }));
  });

  it('writes nothing for an organization that does not exist (a visitor cannot seed another tenant\u2019s audit chain)', async () => {
    const { POST } = await import('../gdpr/cookie-consent/route');
    m.orgRows = [];
    const response = await POST(post('cookie-consent', body));

    expect(response.status).toBe(400);
    expect(m.saveCookieConsent).not.toHaveBeenCalled();
    expect(m.persistAtomicAudit).not.toHaveBeenCalled();
  });

  it('answers 403 when the record belongs to another member or organization, writing no audit', async () => {
    const { POST } = await import('../gdpr/cookie-consent/route');
    const { CookieConsentOwnershipError } = await import('@/lib/gdpr/consent-manager');
    m.saveCookieConsent.mockRejectedValueOnce(new CookieConsentOwnershipError());

    const response = await POST(post('cookie-consent', body));

    expect(response.status).toBe(403);
    expect(m.persistAtomicAudit).not.toHaveBeenCalled();
  });

  it('fails the save when its audit cannot be written', async () => {
    const { POST } = await import('../gdpr/cookie-consent/route');
    m.persistAtomicAudit.mockRejectedValueOnce(new Error('audit unavailable'));

    const response = await POST(post('cookie-consent', body));

    expect(response.status).toBe(500);
  });
});
