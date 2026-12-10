import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const m = vi.hoisted(() => ({
  withApiConfig: undefined as unknown,
  runDecisionProofSettlement: vi.fn(),
}));

vi.mock('@/lib/api/framework', () => ({
  withApi: (config: unknown, handler: () => Promise<Response>) => {
    m.withApiConfig = config;
    return async (_request: NextRequest) => handler();
  },
}));
vi.mock('@/lib/audit/platform-decision-settlement-worker', () => ({ runDecisionProofSettlement: m.runDecisionProofSettlement }));

const report = (overrides: Record<string, unknown> = {}) => ({
  skipped: false, candidates: 0, alreadySettled: 0, deferred: 0, recorded: 0, pending: [], reconciliation: [], ...overrides,
});

async function post() {
  const { GET, POST } = await import('../cron/decision-proof-settlement/route') as { GET?: unknown; POST: (r: NextRequest) => Promise<Response> };
  expect(GET).toBeUndefined();
  return POST(new NextRequest('http://localhost/api/cron/decision-proof-settlement', { method: 'POST' }));
}

describe('cron/decision-proof-settlement route', () => {
  beforeEach(() => vi.clearAllMocks());

  it('is cron-authenticated and answers 200 only when every attempted envelope was sealed', async () => {
    m.runDecisionProofSettlement.mockResolvedValue(report({ candidates: 4, alreadySettled: 1, deferred: 1, recorded: 2 }));
    const response = await post();
    expect((m.withApiConfig as { auth: unknown }).auth).toEqual({ cron: true });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ success: true, job: 'decision-proof-settlement', attempted: 2, succeeded: 2, failed: 0, alreadySettled: 1, deferred: 1 });
  });

  it('fails the run visibly while settlement is pending or an envelope needs reconciliation', async () => {
    m.runDecisionProofSettlement.mockResolvedValue(report({
      candidates: 3, recorded: 1,
      pending: [{ decisionId: 'd-pending', claimId: 'c1' }],
      reconciliation: [{ decisionId: null, claimId: 'c2', reason: 'envelope digest mismatch' }],
    }));
    const response = await post();
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body).toMatchObject({ success: false, attempted: 3, succeeded: 1, failed: 2 });
    expect(body.failures).toEqual([
      { scope: 'decision:d-pending', reason: 'settlement pending (ledger or storage unavailable)' },
      { scope: 'decision:unknown', reason: 'reconciliation required: envelope digest mismatch' },
    ]);
    // Claim identifiers stay out of the scheduler-visible body.
    expect(JSON.stringify(body)).not.toContain('c1');
  });
});
