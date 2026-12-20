import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  boundary: vi.fn(), lock: vi.fn(), row: [] as unknown[], audit: vi.fn(),
}));
vi.mock('drizzle-orm', () => ({ eq: vi.fn(), and: vi.fn() }));
vi.mock('../access-control', () => ({ withClaimedWorkbookAccess: m.boundary }));
vi.mock('@/lib/audit/atomic-audit', () => ({ persistAtomicAudit: m.audit }));

import { withInstitutionalWorkbookRead } from '../institutional-access';
import { issueWorkbookConsent } from '../consent';

const scope = { workbookId: 'wb-a', institutionId: 'org-a' };
const consent = issueWorkbookConsent(new Date('2026-11-09T00:00:00.000Z'));
const row = { id: 'wb-a', claimedOrgId: 'org-a', claimedByUserId: 'owner', consent };
const tx = {
  select: () => {
    const query = { from: () => query, where: () => query, limit: () => query,
      for: (mode: string) => { m.lock(mode); return Promise.resolve(m.row); } };
    return query;
  },
};
const authority = { kind: 'same_org', workbookId: 'wb-a', claimedOrgId: 'org-a',
  claimedByUserId: 'owner', actorUserId: 'peer', operation: 'read', tx };
function simulate(overrides = {}) {
  m.boundary.mockImplementation(async (_args, callback) => ({
    ok: true, value: await callback({ ...authority, ...overrides }), authority,
  }));
}

describe('C01.2 — institutional workbook read context', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.row = [row];
    simulate();
  });

  it('rechecks exact claimed scope and current consent inside the existing transaction', async () => {
    const consume = vi.fn(async (context: { consentHash: string }) => context.consentHash);
    const result = await withInstitutionalWorkbookRead(scope, consume);
    expect(result).toMatchObject({ ok: true, value: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(m.boundary).toHaveBeenCalledWith({ workbookId: 'wb-a', operation: 'read' }, expect.any(Function));
    expect(m.lock).toHaveBeenCalledWith('share');
    expect(m.audit).toHaveBeenCalledWith(tx, expect.objectContaining({ organizationId: 'org-a', userId: 'peer' }));
    expect(m.audit.mock.invocationCallOrder[0]).toBeLessThan(consume.mock.invocationCallOrder[0]!);
    expect(consume).toHaveBeenCalledWith(expect.objectContaining({ workbookId: 'wb-a', institutionId: 'org-a', tx }));
  });

  it('refuses bearer, unstamped, foreign or revoked contexts before reading data or auditing success', async () => {
    const consume = vi.fn(async () => 'no');
    for (const overrides of [{ kind: 'preclaim', actorUserId: null }, { claimedOrgId: null }, { claimedOrgId: 'org-b' }]) {
      simulate(overrides);
      expect(await withInstitutionalWorkbookRead(scope, consume)).toMatchObject({ ok: false });
    }
    simulate();
    for (const current of [[], [{ ...row, claimedOrgId: null }], [{ ...row, claimedByUserId: 'new-owner' }],
      [{ ...row, consent: { ...consent, withdrawnAt: '2026-12-20T00:00:00.000Z' } }]]) {
      m.row = current;
      expect(await withInstitutionalWorkbookRead(scope, consume)).toMatchObject({ ok: false });
    }
    expect(consume).not.toHaveBeenCalled();
    expect(m.audit).not.toHaveBeenCalled();
  });

  it('fails closed when the mandatory audit cannot be persisted', async () => {
    const consume = vi.fn(async () => 'no');
    m.audit.mockRejectedValueOnce(new Error('audit unavailable'));
    await expect(withInstitutionalWorkbookRead(scope, consume)).rejects.toThrow('audit unavailable');
    expect(consume).not.toHaveBeenCalled();
  });
});
