import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  withApi: vi.fn(),
  withRLSContext: vi.fn(),
  audit: vi.fn(),
  facts: { options: 2, listed: 10, undecided: 0 },
  db: { select: vi.fn(), update: vi.fn() },
  tx: { select: vi.fn(), update: vi.fn() },
  current: { id: 's1', status: 'draft' } as { id: string; status: string; settings?: unknown; metadata?: unknown } | null,
}));

vi.mock('@/lib/api/framework', () => ({ withApi: m.withApi }));
vi.mock('@/lib/db/with-rls-context', () => ({ withRLSContext: m.withRLSContext }));
vi.mock('@/lib/audit/atomic-audit', () => ({ persistAtomicAudit: m.audit }));
vi.mock('@/lib/voting/eligibility-resolution', () => ({ readOpeningFactsIn: async () => m.facts }));
vi.mock('@/db/db', () => ({ db: m.db }));
vi.mock('@/db/schema', () => ({ votingSessions: { id: 'id', organizationId: 'organizationId' } }));
vi.mock('drizzle-orm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('drizzle-orm')>();
  return { ...actual, eq: vi.fn(() => 'eq'), and: vi.fn(() => 'and') };
});

async function loadRoute() {
  return import('../governance/elections/sessions/[id]/route');
}

const request = { url: 'http://localhost/api/governance/elections/sessions/s1' };
const ctx = { organizationId: 'org-1', userId: 'u1', request };

describe('governance/elections/sessions/[id] route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.current = { id: 's1', status: 'draft' };
    m.facts = { options: 2, listed: 10, undecided: 0 };
    m.withApi.mockImplementation((_cfg: unknown, handler: (c: any) => Promise<unknown>) => (c: any) => handler(c));
    m.withRLSContext.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => fn(m.tx));
    m.audit.mockResolvedValue(undefined);
    m.db.select.mockReturnValue({ from: () => ({ where: async () => (m.current ? [m.current] : []) }) });
    m.tx.select.mockReturnValue({ from: () => ({ where: () => ({ for: async () => (m.current ? [m.current] : []) }) }) });
    m.tx.update.mockImplementation(() => ({
      set: (v: Record<string, unknown>) => ({ where: () => ({ returning: async () => [{ ...m.current, ...v }] }) }),
    }));
  });

  it('returns a session by id', async () => {
    const { GET } = await loadRoute();
    await expect(GET(ctx)).resolves.toEqual({ id: 's1', status: 'draft', externalResultRecorded: false });
  });

  it('says that a certified external result is recorded and never returns its counts', async () => {
    m.current = { id: 's1', status: 'closed', metadata: { externalResult: { options: [{ label: 'Yes', votes: 41 }] } } };
    const { GET } = await loadRoute();
    const body = await GET(ctx);
    expect(body).toMatchObject({ externalResultRecorded: true });
    expect(JSON.stringify(body)).not.toContain('41');
  });

  it.each([
    ['METHODS_MIXED', { settings: { conduct: { method: 'external', timeZone: 'America/Toronto', appealWindowDays: 7, tieRule: 'refer_to_adopted_procedure', acclamationWhenUnopposed: false } } }, {}],
    ['NO_ELIGIBILITY_LIST', {}, { listed: 0 }],
    ['ELIGIBILITY_UNDECIDED', {}, { undecided: 3 }],
    ['NO_BALLOT_OPTIONS', {}, { options: 0 }],
  ])('does not open a draft that the main route would refuse (%s)', async (code, session, facts) => {
    m.current = { id: 's1', status: 'draft', ...session };
    Object.assign(m.facts, facts);
    const { PATCH } = await loadRoute();
    await expect(PATCH({ ...ctx, body: { status: 'active' } })).rejects.toMatchObject({ details: { code } });
    expect(m.tx.update).not.toHaveBeenCalled();
  });

  it('opens a draft session and audits the transition on the same transaction', async () => {
    const { PATCH } = await loadRoute();
    const result = await PATCH({ ...ctx, body: { status: 'active' } });

    expect(result).toMatchObject({ status: 'active' });
    expect(m.audit).toHaveBeenCalledWith(
      m.tx,
      expect.objectContaining({ action: 'voting_session.update', details: expect.objectContaining({ from: 'draft', to: 'active' }) }),
    );
  });

  it.each([
    ['active', { title: 'New title' }, 'TERMS_LOCKED'],
    ['closed', { requiresQuorum: false, totalEligibleVoters: 10 }, 'TERMS_LOCKED'],
    ['active', { allowAnonymous: false }, 'TERMS_LOCKED'],
    ['closed', { status: 'active' }, 'ILLEGAL_TRANSITION'],
    ['cancelled', { status: 'active' }, 'ILLEGAL_TRANSITION'],
  ])('refuses to change a %s session with %j (%s) and writes nothing', async (status, body, code) => {
    m.current = { id: 's1', status };
    const { PATCH } = await loadRoute();

    await expect(PATCH({ ...ctx, body })).rejects.toMatchObject({ details: { code } });
    expect(m.tx.update).not.toHaveBeenCalled();
    expect(m.audit).not.toHaveBeenCalled();
  });

  it('cancels a draft or open session and audits it', async () => {
    m.current = { id: 's1', status: 'active' };
    const { DELETE } = await loadRoute();
    await expect(DELETE(ctx)).resolves.toMatchObject({ status: 'cancelled' });
    expect(m.audit).toHaveBeenCalledWith(m.tx, expect.objectContaining({ action: 'voting_session.cancel', details: { from: 'active' } }));
  });

  it('cannot cancel a closed election: that would rewrite a completed result', async () => {
    m.current = { id: 's1', status: 'closed' };
    const { DELETE } = await loadRoute();
    await expect(DELETE(ctx)).rejects.toMatchObject({ details: { code: 'ILLEGAL_TRANSITION' } });
    expect(m.tx.update).not.toHaveBeenCalled();
  });

  it('is a 404 with no write or audit for a session outside the organization', async () => {
    m.current = null;
    const { PATCH, DELETE } = await loadRoute();
    await expect(PATCH({ ...ctx, body: { title: 'x' } })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(DELETE(ctx)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(m.audit).not.toHaveBeenCalled();
  });

  it('rejects every operation without an organization context (no cross-union access)', async () => {
    const { GET, PATCH, DELETE } = await loadRoute();
    const noOrg = { request, organizationId: null };
    await expect(GET(noOrg)).rejects.toThrow('Organization context required');
    await expect(PATCH({ ...noOrg, body: { status: 'active' } })).rejects.toThrow('Organization context required');
    await expect(DELETE(noOrg)).rejects.toThrow('Organization context required');
    expect(m.tx.update).not.toHaveBeenCalled();
  });
});
