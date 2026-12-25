import { beforeEach, expect, it, vi } from 'vitest';

const rules = vi.hoisted(() => ({ resolve: vi.fn() }));
vi.mock('@/lib/api/framework', async () => (await import('./support/with-api-stub')).frameworkModule);
vi.mock('@/lib/canadian-labour-standards/rule-resolver', () => ({ resolveStatutoryRules: rules.resolve }));
const { resetCaller } = await import('./support/with-api-stub');
const { GET } = await import('../labour-standards/route');

beforeEach(() => resetCaller());

it('says whether a reviewed rule is on record for each jurisdiction and states no figure from a statute', async () => {
  rules.resolve.mockImplementation(async (code: string) => (code === 'CA-ON' || code === 'ON' ? { status: 'available', rules: [{}, {}] } : { status: 'unavailable', rules: [] }));
  const response = await (GET as unknown as (request: Request) => Promise<Response>)(new Request('https://ue.test/api/labour-standards'));
  expect(response.status).toBe(200);
  const body = await response.json();
  const rows = (body.data ?? body) as Record<string, unknown>[];
  expect(rows).toHaveLength(14);
  for (const row of rows) expect(Object.keys(row).sort()).toEqual(['code', 'lrbBoard', 'name', 'reviewedRuleCount', 'ruleStatus', 'wcbBoard']);
  expect(rows.map((row) => row.reviewedRuleCount).sort().at(-1)).toBe(2);
  expect(rows.filter((row) => row.reviewedRuleCount === 0)).toHaveLength(13);
});
