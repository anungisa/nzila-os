/**
 * A route that declares `evidenceRequired: true` leaves an automatic audit record. The record is written with the request's
 * session scope, so it must be finished before the response: a write that outlived the request was refused, and lost.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const m = vi.hoisted(() => ({ getCurrentUser: vi.fn(), auditLog: vi.fn(), error: vi.fn() }));
vi.mock('@/lib/api-auth-guard', async (original) => ({ ...(await original<object>()), getCurrentUser: m.getCurrentUser }));
vi.mock('@/lib/audit-logger', async (original) => ({ ...(await original<object>()), auditLog: m.auditLog }));
vi.mock('@/lib/rate-limiter', () => ({ checkRateLimit: vi.fn().mockResolvedValue({ allowed: true }), createRateLimitHeaders: vi.fn(() => ({})) }));
vi.mock('@/services/platform-economics/entitlement-guard', () => ({ requireEntitlement: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), error: m.error, warn: vi.fn(), debug: vi.fn() } }));

import { retiredFinancialRoute } from '@/lib/finance/retired-financial-route';
import { withApi } from '../with-api';

const registry = { audience: 'admin', orgScoping: 'org-scoped', productionStatus: 'active', evidenceRequired: true } as never;
const request = (method = 'POST') => new NextRequest('http://localhost:3000/api/finance/probe', { method });

/** Stands for the canonical request scope: open for the request, closed the moment it has answered. */
const scope = new AsyncLocalStorage<{ open: boolean }>();
async function inRequest(work: () => Promise<Response>) {
  const state = { open: true };
  const response = await scope.run(state, work);
  state.open = false;
  return response;
}
const recorded: Record<string, unknown>[] = [];

describe('withApi automatic evidence', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    recorded.length = 0;
    m.getCurrentUser.mockResolvedValue({ id: 'usr-1', email: 'a@example.invalid', role: 'admin', organizationId: 'org-1' });
    m.auditLog.mockImplementation(async (entry: Record<string, unknown>) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (!scope.getStore()?.open) throw new Error('SESSION_AUTHORITY_REQUIRED');
      recorded.push(entry);
    });
  });

  it('is on file before the response, while the request scope is still open', async () => {
    const response = await inRequest(() => withApi({ registry }, async () => ({ ok: true }))(request()));
    expect(response.status).toBe(200);
    expect(recorded).toEqual([expect.objectContaining({ userId: 'usr-1', organizationId: 'org-1', resource: '/api/finance/probe', action: 'post', outcome: 'success' })]);
    expect(m.error).not.toHaveBeenCalled();
  });

  it.each([400, 403, 501])('leaves no success record for an answer of %s', async (status) => {
    await inRequest(() => withApi({ registry }, async () => NextResponse.json({ success: false }, { status }))(request()));
    expect(recorded).toEqual([]);
    expect(m.auditLog).not.toHaveBeenCalled();
  });

  it('reports a record that could not be written and leaves the answer unchanged', async () => {
    m.auditLog.mockRejectedValue(new Error('database unavailable'));
    const response = await inRequest(() => withApi({ registry }, async () => ({ ok: true }))(request()));
    expect(response.status).toBe(200);
    expect(m.error).toHaveBeenCalledWith('[route-policy] Auto-audit emission failed', expect.objectContaining({ error: 'database unavailable' }));
  });

  it('records the use of an unavailable finance route before answering 501', async () => {
    const response = await inRequest(() => retiredFinancialRoute('/api/financial/probe', 'Probe')(request('GET')));
    expect(response.status).toBe(501);
    expect(recorded).toEqual([expect.objectContaining({ resource: 'deprecated_route', details: expect.objectContaining({ deprecatedPath: '/api/financial/probe' }) })]);
  });
});
