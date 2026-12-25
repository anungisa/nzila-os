import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const m = vi.hoisted(() => ({
  withApiConfig: undefined as unknown,
  runDecisionProofSettlement: vi.fn(),
  runRegistry: vi.fn(),
  registryPresent: vi.fn(),
  inventoryLegacy: vi.fn(),
  runCensus: vi.fn(),
  runRecovery: vi.fn(),
}));

vi.mock('@/lib/api/framework', () => ({
  withApi: (config: unknown, handler: () => Promise<Response>) => {
    m.withApiConfig = config;
    return async (_request: NextRequest) => handler();
  },
}));
vi.mock('@/lib/audit/platform-decision-settlement-worker', () => ({ runDecisionProofSettlement: m.runDecisionProofSettlement }));
vi.mock('@/lib/audit/decision-proof-registry-runtime', () => ({
  decisionProofRegistryPresentForWorker: m.registryPresent,
  runRegisteredDecisionProofSettlement: m.runRegistry, inventoryLegacyDecisionProofs: m.inventoryLegacy,
  runDurableHistoricalDecisionProofCensus: m.runCensus,
  runGovernedDecisionProofRecovery: m.runRecovery,
}));

const report = (overrides: Record<string, unknown> = {}) => ({
  skipped: false, candidates: 0, alreadySettled: 0, deferred: 0, recorded: 0, pending: [], reconciliation: [], ...overrides,
});

async function post() {
  const { GET, POST } = await import('../cron/decision-proof-settlement/route') as { GET?: unknown; POST: (r: NextRequest) => Promise<Response> };
  expect(GET).toBeUndefined();
  return POST(new NextRequest('http://localhost/api/cron/decision-proof-settlement', { method: 'POST' }));
}

describe('cron/decision-proof-settlement route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('UE_DECISION_PROOF_REGISTRY_MODE', undefined);
    vi.stubEnv('UE_HISTORICAL_PROOF_CENSUS_ENABLED', undefined);
    vi.stubEnv('UE_DECISION_PROOF_RECOVERY_ENABLED', undefined);
    m.registryPresent.mockResolvedValue(false);
  });
  afterEach(() => vi.unstubAllEnvs());

  it('is cron-authenticated and answers 200 only when every attempted envelope was sealed', async () => {
    m.runDecisionProofSettlement.mockResolvedValue(report({ candidates: 4, alreadySettled: 1, deferred: 1, recorded: 2 }));
    const response = await post();
    expect((m.withApiConfig as { auth: unknown }).auth).toEqual({ cron: true });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ success: true, job: 'decision-proof-settlement', attempted: 2, succeeded: 2, failed: 0, alreadySettled: 1, deferred: 1 });
    expect(m.runDecisionProofSettlement).toHaveBeenCalledExactlyOnceWith();
    expect(m.runRegistry).not.toHaveBeenCalled();
    expect(m.runRecovery).not.toHaveBeenCalled();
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

  it('runs separate registered and legacy lanes in dual mode and exposes an honest unregistered inventory', async () => {
    vi.stubEnv('UE_DECISION_PROOF_REGISTRY_MODE', 'dual');
    m.registryPresent.mockResolvedValue(true);
    m.runRegistry.mockResolvedValue({ attempted: 1, settled: 0, pending: 1, quarantined: 0, leaseLost: 0,
      backlog: { pending: 1, processing: 0, quarantined: 0, oldestUnresolvedAt: '2026-01-01' } });
    m.inventoryLegacy.mockResolvedValue({ operations: 4, oldestClaimCreatedAt: '2021-01-01' });
    m.runDecisionProofSettlement.mockResolvedValue(report());
    const response = await post();
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ success: false, registry: { attempted: 1, pending: 1 },
      legacyInventory: { operations: 4, oldestClaimCreatedAt: '2021-01-01' } });
    expect(m.runDecisionProofSettlement).toHaveBeenCalledExactlyOnceWith(expect.any(Date), true);
    expect(m.runRegistry).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('continues to settle already registered work in legacy mode without legacy reprocessing', async () => {
    m.registryPresent.mockResolvedValue(true);
    m.runRegistry.mockResolvedValue({ attempted: 1, settled: 1, pending: 0, quarantined: 0, leaseLost: 0,
      backlog: { pending: 0, processing: 0, quarantined: 0, oldestUnresolvedAt: null } });
    m.runDecisionProofSettlement.mockResolvedValue(report());
    const response = await post();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ success: true, registry: { attempted: 1, settled: 1 } });
    expect(m.runRegistry).toHaveBeenCalledExactlyOnceWith(false);
    expect(m.runDecisionProofSettlement).toHaveBeenCalledExactlyOnceWith(expect.any(Date), true);
    expect(m.inventoryLegacy).not.toHaveBeenCalled();
  });

  it('refuses to settle through the wrong lane when dual mode requires a missing registry', async () => {
    vi.stubEnv('UE_DECISION_PROOF_REGISTRY_MODE', 'dual');
    await expect(post()).rejects.toThrow('UE_DECISION_PROOF_REGISTRY_NOT_INSTALLED');
    expect(m.runRegistry).not.toHaveBeenCalled();
    expect(m.runDecisionProofSettlement).not.toHaveBeenCalled();
  });

  it('does not process either lane when registry mode is invalid', async () => {
    vi.stubEnv('UE_DECISION_PROOF_REGISTRY_MODE', 'unreviewed');
    await expect(post()).rejects.toThrow('UE_DECISION_PROOF_REGISTRY_MODE must be legacy or dual');
    expect(m.registryPresent).not.toHaveBeenCalled();
    expect(m.runRegistry).not.toHaveBeenCalled();
    expect(m.runDecisionProofSettlement).not.toHaveBeenCalled();
  });

  it('uses the bounded durable census only after explicit enablement and does not repeat the legacy date-window scan', async () => {
    vi.stubEnv('UE_HISTORICAL_PROOF_CENSUS_ENABLED', 'true');
    m.runCensus.mockResolvedValue({ skipped: false, inspected: 2, persisted: 2, verified: 2,
      unresolved: 0, retainedUnresolvedObservations: '0', leaseLost: false, cycleCompleted: false });
    const response = await post();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ attempted: 2, succeeded: 2, census: { persisted: 2 } });
    expect(m.runCensus).toHaveBeenCalledOnce();
    expect(m.runDecisionProofSettlement).not.toHaveBeenCalled();
  });

  it.each([
    { skipped: true, inspected: 0, verified: 0, leaseLost: false },
    { skipped: false, inspected: 2, verified: 0, leaseLost: true, retainedUnresolvedObservations: '0' },
    { skipped: false, inspected: 2, verified: 2, leaseLost: false, retainedUnresolvedObservations: '1' },
  ])('keeps historical failures visible across a skipped, lost or subsequently clean page: %j', async census => {
    vi.stubEnv('UE_HISTORICAL_PROOF_CENSUS_ENABLED', 'true'); m.runCensus.mockResolvedValue(census);
    const response = await post(); expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ failures: [{ scope: 'historical-proof-census' }] });
  });

  it('counts the separate explicitly enabled recovery lane and retains its unresolved backlog visibly', async () => {
    vi.stubEnv('UE_DECISION_PROOF_RECOVERY_ENABLED','true');
    m.runDecisionProofSettlement.mockResolvedValue(report());
    m.runRecovery.mockResolvedValue({attempted:2,settled:2,pending:0,quarantined:0,leaseLost:0,backlog:{quarantined:0,pending:0,processing:0}});
    const response=await post();expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({attempted:2,succeeded:2,recovery:{settled:2}});
    m.runRecovery.mockResolvedValue({attempted:0,settled:0,pending:0,quarantined:0,leaseLost:0,backlog:{quarantined:1,pending:0,processing:0}});
    const retained=await post();expect(retained.status).toBe(500);
    expect(await retained.json()).toMatchObject({failures:[{scope:'decision-proof-recovery'}]});
  });

  it('refuses invalid recovery configuration before any discovery or worker',async()=>{
    vi.stubEnv('UE_DECISION_PROOF_RECOVERY_ENABLED','yes');
    await expect(post()).rejects.toThrow('UE_DECISION_PROOF_RECOVERY_ENABLED must be true or false');
    expect(m.registryPresent).not.toHaveBeenCalled();expect(m.runRecovery).not.toHaveBeenCalled();
  });

  it('refuses invalid census configuration before either worker runs', async () => {
    vi.stubEnv('UE_HISTORICAL_PROOF_CENSUS_ENABLED', 'yes');
    await expect(post()).rejects.toThrow('UE_HISTORICAL_PROOF_CENSUS_ENABLED must be true or false');
    expect(m.registryPresent).not.toHaveBeenCalled(); expect(m.runCensus).not.toHaveBeenCalled();
  });
});
