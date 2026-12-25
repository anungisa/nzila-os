import { beforeEach, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => {
  const query: Record<string, unknown> = { then: (resolve: (rows: unknown[]) => void) => resolve([]) };
  for (const step of ['from', 'innerJoin', 'where', 'orderBy', 'limit', 'offset']) query[step] = () => query;
  return { select: vi.fn(() => query) };
});
vi.mock('@/db/db', () => ({ db }));
vi.mock('@/lib/api/framework', async () => (await import('./support/with-api-stub')).frameworkModule);
vi.mock('@/lib/db/with-rls-context', () => ({ withRLSContext: vi.fn() }));
vi.mock('@/lib/audit/atomic-audit', () => ({ persistAtomicAudit: vi.fn() }));
const { caller, resetCaller } = await import('./support/with-api-stub');
const { GET } = await import('../bargaining/tentative-agreements/route');
const read = () => (GET as unknown as (request: Request) => Promise<Response & Record<string, unknown>>)(new Request('https://ue.test/api/bargaining/tentative-agreements'));

beforeEach(() => { resetCaller(); db.select.mockClear(); });

it('is read by those who may read the negotiation, and refused to a member before anything is read', async () => {
  caller.role = 'member';
  expect((await read()).status).toBe(403);
  expect(db.select).not.toHaveBeenCalled();
  caller.role = 'steward';
  expect(await read()).toEqual({ data: [], pagination: { page: 1, limit: 50, total: 0, totalPages: 0 } });
});
