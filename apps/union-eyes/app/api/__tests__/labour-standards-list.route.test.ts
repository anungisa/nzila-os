import { beforeEach, expect, it, vi } from 'vitest';

const rules = vi.hoisted(() => ({ resolve: vi.fn() }));
vi.mock('@/lib/api/with-api', async () => (await import('./support/with-api-stub')).frameworkModule);
vi.mock('@/lib/canadian-labour-standards/rule-resolver', () => ({ resolveStatutoryRulesFor: rules.resolve }));
const { caller, resetCaller } = await import('./support/with-api-stub');
const { GET } = await import('../labour-standards/route');

const list = () => (GET as unknown as (request: Request) => Promise<Response>)(new Request('https://ue.test/api/labour-standards'));

beforeEach(() => resetCaller());

it('answers a signed-in person only: the rules are read in their transaction', async () => {
  caller.userId = null;
  expect((await list()).status).toBe(401);
});

it('says whether a reviewed rule is on record for each jurisdiction and states no figure from a statute', async () => {
  rules.resolve.mockImplementation(async (codes: readonly string[]) => new Map(codes.map((code) => [code, code === 'ON' ? { status: 'governed', rules: [{}, {}] } : { status: 'unknown', rules: [] }])));
  const rows = (await list()) as unknown as Record<string, unknown>[];
  expect(rules.resolve, 'one reading for all jurisdictions').toHaveBeenCalledTimes(1);
  expect(rows).toHaveLength(14);
  for (const row of rows) expect(Object.keys(row).sort()).toEqual(['code', 'lrbBoard', 'name', 'reviewedRuleCount', 'ruleStatus', 'wcbBoard']);
  expect(rows.map((row) => row.reviewedRuleCount).sort().at(-1)).toBe(2);
  expect(rows.filter((row) => row.reviewedRuleCount === 0)).toHaveLength(13);
});
