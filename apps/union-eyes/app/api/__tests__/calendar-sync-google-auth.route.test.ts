import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const m = vi.hoisted(() => ({
  withRoleAuth: vi.fn(),
  getAuthorizationUrl: vi.fn(),
  standardErrorResponse: vi.fn(),
  issueCalendarOAuthState: vi.fn(),
  setCalendarOAuthStateCookie: vi.fn(),
}));

vi.mock('@/lib/external-calendar-sync/oauth-state', () => ({
  issueCalendarOAuthState: m.issueCalendarOAuthState,
  setCalendarOAuthStateCookie: m.setCalendarOAuthStateCookie,
}));
vi.mock('@/lib/api-auth-guard', () => ({ withRoleAuth: m.withRoleAuth, BaseAuthContext: {} }));
vi.mock('@/lib/external-calendar-sync/google-calendar-service', () => ({ getAuthorizationUrl: m.getAuthorizationUrl }));
vi.mock('@/lib/api/standardized-responses', () => ({
  ErrorCode: { AUTH_REQUIRED: 'AUTH_REQUIRED', FORBIDDEN: 'FORBIDDEN', INTERNAL_ERROR: 'INTERNAL_ERROR', SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE' },
  standardErrorResponse: m.standardErrorResponse,
}));

async function loadRoute() {
  return import('../calendar-sync/google/auth/route');
}

describe('calendar-sync/google/auth route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('GOOGLE_CALENDAR_CLIENT_ID', 'client');
    vi.stubEnv('GOOGLE_CALENDAR_CLIENT_SECRET', 'not-a-secret');
    vi.stubEnv('CALENDAR_OAUTH_STATE_SECRET', 'not-a-secret');
    m.issueCalendarOAuthState.mockReturnValue('signed-state');
    m.withRoleAuth.mockImplementation((_role: string, handler: any) => (request: NextRequest, context: any = { userId: 'u1' }) => handler(request, context));
    m.getAuthorizationUrl.mockReturnValue('https://accounts.google.com/o/oauth2/v2/auth');
    m.standardErrorResponse.mockImplementation((code: string, message: string) =>
      new Response(JSON.stringify({ code, message }), { status: code === 'AUTH_REQUIRED' ? 401 : code === 'FORBIDDEN' ? 403 : code === 'SERVICE_UNAVAILABLE' ? 503 : 500 }));
  });

  afterEach(() => vi.unstubAllEnvs());

  it('says the integration is not configured, and starts nothing, without a client or a signing key', async () => {
    const { GET } = await loadRoute();
    for (const missing of ['GOOGLE_CALENDAR_CLIENT_ID', 'GOOGLE_CALENDAR_CLIENT_SECRET', 'CALENDAR_OAUTH_STATE_SECRET']) {
      vi.stubEnv('GOOGLE_CALENDAR_CLIENT_ID', 'client');
      vi.stubEnv('GOOGLE_CALENDAR_CLIENT_SECRET', 'not-a-secret');
      vi.stubEnv('CALENDAR_OAUTH_STATE_SECRET', 'not-a-secret');
      vi.stubEnv('CALENDAR_TOKEN_ENCRYPTION_KEY', '');
      vi.stubEnv(missing, '');
      const response = await GET(new NextRequest('http://localhost/api/calendar-sync/google/auth'), { userId: 'u1', organizationId: 'org-1' });
      expect(response.status, missing).toBe(503);
    }
    expect(m.issueCalendarOAuthState).not.toHaveBeenCalled();
    expect(m.getAuthorizationUrl).not.toHaveBeenCalled();
  });

  it('returns auth required when user context is missing', async () => {
    const { GET } = await loadRoute();

    const response = await GET(new NextRequest('http://localhost/api/calendar-sync/google/auth'), { userId: null });

    expect(response.status).toBe(401);
  });

  it('rejects missing organization context without starting OAuth', async () => {
    const { GET } = await loadRoute();
    const response = await GET(new NextRequest('http://localhost/api/calendar-sync/google/auth'), { userId: 'u1' });
    expect(response.status).toBe(403);
    expect(m.getAuthorizationUrl).not.toHaveBeenCalled();
  });

  it('redirects to Google authorization URL for authenticated users', async () => {
    const { GET } = await loadRoute();

    const response = await GET(new NextRequest('http://localhost/api/calendar-sync/google/auth'), { userId: 'u1', organizationId: 'org-1' });

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toContain('accounts.google.com');
    expect(m.getAuthorizationUrl).toHaveBeenCalledWith('signed-state');
    expect(m.setCalendarOAuthStateCookie).toHaveBeenCalledWith(response, 'google', 'signed-state');
  });

  it('returns internal error when URL generation fails', async () => {
    const { GET } = await loadRoute();
    m.getAuthorizationUrl.mockImplementationOnce(() => {
      throw new Error('oauth unavailable');
    });

    const response = await GET(new NextRequest('http://localhost/api/calendar-sync/google/auth'), { userId: 'u1', organizationId: 'org-1' });

    expect(response.status).toBe(500);
  });
});