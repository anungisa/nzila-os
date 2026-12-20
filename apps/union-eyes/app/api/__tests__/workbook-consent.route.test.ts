import { beforeEach, describe, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ boundary: vi.fn(), lock: vi.fn(), rows: [] as unknown[], changed: [] as unknown[], audit: vi.fn(), update: vi.fn(), publicAudit: vi.fn() }));
vi.mock('@/lib/workbook/access-control', () => ({ withClaimedWorkbookAccess: m.boundary }));
vi.mock('@/lib/audit/atomic-audit', () => ({ persistAtomicAudit: m.audit }));
vi.mock('@/lib/workbook/workbook-capability', () => ({ extractWorkbookCapability: () => 'cap', workbookCapabilityHolds: () => true }));
vi.mock('drizzle-orm', () => ({ and: vi.fn(), eq: vi.fn(), isNull: vi.fn() }));
import { DELETE } from '../workbook/[id]/consent/route';
import { issueWorkbookConsent } from '@/lib/workbook/consent';

const id = '22222222-2222-4222-8222-222222222222';
const consent = issueWorkbookConsent(new Date('2026-11-09T00:00:00.000Z'));
const row = { consent, claimedByUserId: 'owner', claimedOrgId: 'org' };
const tx = {
  select: () => {
    const q = { from: () => q, where: () => q, limit: () => q,
      for: (mode: string) => { m.lock(mode); return Promise.resolve(m.rows); } };
    return q;
  },
  update: () => { m.update(); const q = { set: () => q, where: () => q, returning: () => Promise.resolve(m.changed) }; return q; },
};
function simulate(overrides = {}) {
  m.boundary.mockImplementation(async (_args, cb) => ({
    ok: true, value: await cb({ kind: 'claimant', workbookId: id, claimedByUserId: 'owner',
      claimedOrgId: 'org', actorUserId: 'owner', tx, ...overrides }),
  }));
}
const invoke = () => DELETE(new Request('https://example.test/workbook/' + id + '/consent', { method: 'DELETE' }), { params: Promise.resolve({ id }) });

describe('C01.2 — workbook consent withdrawal', () => {
  beforeEach(() => { vi.clearAllMocks(); m.rows = [row]; m.changed = [{ id }]; simulate(); });
  it('locks the record and audits only a successful withdrawal', async () => {
    expect((await invoke()).status).toBe(200);
    expect(m.lock).toHaveBeenCalledWith('update');
    expect(m.audit).toHaveBeenCalledWith(tx, expect.objectContaining({ action: 'workbook.consent.withdraw', userId: 'owner' }));
  });
  it('does not report success for a changed owner, withdrawn consent or missing update', async () => {
    for (const current of [[{ ...row, claimedOrgId: 'other' }], [{ ...row, consent: { ...consent, withdrawnAt: '2026-12-20T00:00:00.000Z' } }], []]) {
      m.rows = current;
      expect((await invoke()).status).toBe(409);
    }
    m.rows = [row]; m.changed = [];
    expect((await invoke()).status).toBe(409);
    expect(m.audit).not.toHaveBeenCalled();
  });
  it('refuses a claimed mutation without an attributable audit context', async () => {
    simulate({ actorUserId: null });
    expect((await invoke()).status).toBe(409);
    expect(m.update).not.toHaveBeenCalled();
  });
});
