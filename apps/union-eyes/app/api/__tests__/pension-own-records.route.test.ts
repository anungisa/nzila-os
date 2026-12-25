import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  withApi: vi.fn(),
  audit: vi.fn(),
  own: vi.fn(),
  conditions: [] as unknown[],
  tx: { select: vi.fn(), insert: vi.fn() },
}));

vi.mock('@/lib/api/framework', () => ({
  withApi: m.withApi,
  ApiError: {
    badRequest: (msg: string) => Object.assign(new Error(msg), { code: 'BAD_REQUEST' }),
    forbidden: (msg: string) => Object.assign(new Error(msg), { code: 'FORBIDDEN' }),
    notFound: (msg: string) => Object.assign(new Error(msg), { code: 'NOT_FOUND' }),
    notImplemented: (msg: string) => Object.assign(new Error(msg), { code: 'NOT_IMPLEMENTED' }),
  },
}));
vi.mock('@/lib/db/with-rls-context', () => ({
  withRLSContext: async (_org: unknown, fn: (tx: unknown) => Promise<unknown>) => fn(m.tx),
}));
vi.mock('@/lib/audit/atomic-audit', () => ({ persistAtomicAudit: m.audit }));
vi.mock('@/lib/pension/pension-authority', () => ({
  isPensionAdministrator: (role: string) => role === 'secretary_treasurer',
  ownPensionIdentities: m.own,
  PENSION_ADMIN_ROLES: ['secretary_treasurer'],
}));
vi.mock('@/db/schema', () => {
  const t = (name: string) => new Proxy({}, { get: (_t, p) => `${name}.${String(p)}` });
  return { pensionBenefitClaims: t('claims'), pensionT4aRecords: t('t4a'), pensionContributions: t('contrib'), pensionMembers: t('pmember') };
});
vi.mock('drizzle-orm', () => ({
  eq: vi.fn((c: unknown, v: unknown) => ({ eq: [c, v] })),
  and: vi.fn((...c: unknown[]) => ({ and: c })),
  desc: vi.fn(),
  inArray: vi.fn((c: unknown, v: unknown) => ({ inArray: [c, v] })),
}));

const MY_PENSION_ID = '00000000-0000-0000-0000-0000000000aa';
const OTHER_ID = '00000000-0000-0000-0000-0000000000bb';
const base = { organizationId: 'org_1', userId: 'u1' };

describe.each([
  ['benefits', '../pension/benefits/route', 'claims'],
  ['t4a', '../pension/t4a/route', 't4a'],
  ['contributions', '../pension/contributions/route', 'contrib'],
])('pension/%s GET', (_name, path, table) => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.conditions = [];
    m.withApi.mockImplementation((_cfg: unknown, handler: (c: any) => Promise<unknown>) => (c: any) => handler(c));
    m.own.mockResolvedValue(['membership-1', MY_PENSION_ID]);
    m.tx.select.mockReturnValue({
      from: () => ({
        where: (w: unknown) => {
          m.conditions.push(w);
          return { orderBy: () => ({ limit: () => ({ offset: async () => [{ id: 'row1' }] }) }) };
        },
      }),
    });
  });

  const get = async (ctx: Record<string, unknown>, query = '') => {
    const { GET } = await import(/* @vite-ignore */ path);
    return (GET as any)({ request: new Request(`http://localhost/api/x${query}`), ...base, ...ctx });
  };

  it('limits an ordinary member to their own records', async () => {
    await expect(get({ user: { role: 'member' } })).resolves.toEqual([{ id: 'row1' }]);
    expect(JSON.stringify(m.conditions)).toContain(`"inArray":["${table}.memberId",["membership-1","${MY_PENSION_ID}"]]`);
  });

  it('returns nothing to a caller with no membership, and does not query', async () => {
    m.own.mockResolvedValue([]);
    await expect(get({ user: { role: 'member' } })).resolves.toEqual([]);
    expect(m.tx.select).not.toHaveBeenCalled();
  });

  it("returns nothing for another member's id, even for a steward", async () => {
    await expect(get({ user: { role: 'steward' } }, `?memberId=${OTHER_ID}`)).resolves.toEqual([]);
    expect(m.tx.select).not.toHaveBeenCalled();
  });

  it('gives the pension administrator the organization-wide view, optionally for one member', async () => {
    await get({ user: { role: 'secretary_treasurer' } }, `?memberId=${OTHER_ID}`);
    expect(m.own).not.toHaveBeenCalled();
    expect(JSON.stringify(m.conditions)).toContain(OTHER_ID);
  });
});

describe('pension/benefits POST', () => {
  it('is not available: nobody in the product can decide a claim, so none is stored', async () => {
    vi.clearAllMocks();
    m.withApi.mockImplementation((_cfg: unknown, handler: (c: any) => Promise<unknown>) => (c: any) => handler(c));
    const { POST } = await import('../pension/benefits/route');
    const claim = { memberId: MY_PENSION_ID, claimType: 'retirement', amount: '100.00' };
    await expect((POST as any)({ ...base, body: claim })).rejects.toMatchObject({ code: 'NOT_IMPLEMENTED' });
    expect(m.tx.insert).not.toHaveBeenCalled();
    expect(m.audit).not.toHaveBeenCalled();
  });
});
