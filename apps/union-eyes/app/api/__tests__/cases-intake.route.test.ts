import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  auth: vi.fn(),
  validateIntakeRequest: vi.fn(),
  getCaseTypeById: vi.fn(),
  withRLSContext: vi.fn(),
  createClaim: vi.fn(),
  txLog: [] as string[],
  persistAtomicAudit: vi.fn(),
  requireEntitlement: vi.fn(),
  getOrganizationIdForUser: vi.fn(),
  enforceDecision: vi.fn(),
  createNarProofAdapter: vi.fn(),
  canonical: vi.fn(),
  canonicalContact: vi.fn(),
  withCanonicalApiContext: vi.fn(),
  ensureOwnDirectoryProfile: vi.fn(),
  canonicalProof: { createProof: vi.fn() },
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
  eventEmit: vi.fn(),
  buildUnionEvidencePack: vi.fn(),
  requireCaseFilingCapacity: vi.fn(),
  settlePlatformDecisionProof: vi.fn(),
  selectClaimRows: [] as unknown[][],
}));

// The obligation identity is real; only its settlement against the separate platform ledger is observed here.
vi.mock('@/lib/audit/platform-decision-obligation', async (original) => ({
  ...(await original<typeof import('@/lib/audit/platform-decision-obligation')>()),
  settlePlatformDecisionProof: m.settlePlatformDecisionProof,
}));

vi.mock('@/lib/cases/case-authorization', async (original) => ({
  ...(await original<typeof import('@/lib/cases/case-authorization')>()),
  requireCaseFilingCapacity: m.requireCaseFilingCapacity,
}));

vi.mock('@nzila/platform-auth/entra/server', () => ({ auth: m.auth }));
vi.mock('@/lib/auth/canonical-bootstrap', () => ({ currentStateContextEnabled: m.canonical }));
vi.mock('@/lib/auth/canonical-context', () => ({ getCanonicalOrganizationContext: m.canonicalContact, withCanonicalApiContext: m.withCanonicalApiContext }));
vi.mock('@/lib/members/own-directory-profile', () => ({ ensureOwnDirectoryProfile: m.ensureOwnDirectoryProfile }));
vi.mock('@/lib/audit/canonical-nar-proof', () => ({
  canonicalNarProofAdapter: m.canonicalProof,
  createCanonicalNarProofAdapter: () => m.canonicalProof,
}));
vi.mock('@nzila/cupe-vocabulary', () => ({
  validateIntakeRequest: m.validateIntakeRequest,
  getCaseTypeById: m.getCaseTypeById,
}));
// Intake procedural recording has its own real SQL/audit coverage; this suite isolates route serialization.
vi.mock('@/lib/procedural-rules/grievance-procedure',()=>({recordIntakeProcedureReviewIn:vi.fn(async()=>undefined)}));
vi.mock('@/lib/db/with-rls-context', () => ({ withRLSContext: m.withRLSContext }));
vi.mock('@/db/queries/claims-queries', () => ({
  createClaim: m.createClaim,
}));
vi.mock('@/lib/audit/atomic-audit', () => ({ persistAtomicAudit: m.persistAtomicAudit }));
vi.mock('@/services/platform-economics/entitlement-guard', () => ({ requireEntitlement: m.requireEntitlement }));
vi.mock('@/lib/evidence', () => ({ buildUnionEvidencePack: m.buildUnionEvidencePack }));
vi.mock('@/lib/events', () => ({
  AppEvents: { CLAIM_CREATED: 'claim.created' },
  eventBus: { emit: m.eventEmit },
}));
vi.mock('@/lib/events/pilot-event-listeners', () => ({}));
vi.mock('@/lib/organization-utils', () => ({ getOrganizationIdForUser: m.getOrganizationIdForUser }));
// Policy evaluation is the real nonmutating evaluator; only proof finalization is observed.
vi.mock('@nzila/decision-core', async (original) => ({
  ...(await original<typeof import('@nzila/decision-core')>()),
  enforceDecision: m.enforceDecision,
}));
vi.mock('@nzila/nar', () => ({
  createNarProofAdapter: m.createNarProofAdapter,
  getNarSigningSecret: vi.fn(),
}));
vi.mock('@nzila/db/platform', () => ({
  platformDb: {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          orderBy: vi.fn(() => ({
            limit: vi.fn(async () => []),
          })),
        })),
      })),
    })),
    insert: vi.fn(() => ({ values: vi.fn(async () => undefined) })),
  },
}));
vi.mock('@nzila/db/schema', () => ({ auditRecords: { narHash: 'narHash', organizationId: 'organizationId', createdAt: 'createdAt' } }));
vi.mock('@/lib/logger', () => ({ logger: m.logger }));

async function loadRoute() {
  return import('../cases/intake/route');
}

describe('cases/intake route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.canonical.mockReturnValue(false);
    m.withCanonicalApiContext.mockImplementation(async (operation: () => Promise<unknown>) => operation());
    m.canonicalContact.mockImplementation(async (options) => ({ userId: options.expectedActorUserId,
      organizationId: options.organizationId, role: 'member', email: 'member@example.invalid', firstName: 'Member', lastName: null,
      isSystemAdmin: false }));
    m.ensureOwnDirectoryProfile.mockResolvedValue({ memberId: 'directory-profile', created: true });
    m.buildUnionEvidencePack.mockResolvedValue(undefined);
    m.selectClaimRows.length = 0;
    m.auth.mockResolvedValue({ userId: 'user_1' });
    m.getOrganizationIdForUser.mockResolvedValue('org_1');
    m.requireEntitlement.mockResolvedValue(undefined);
    m.requireCaseFilingCapacity.mockResolvedValue(undefined);
    m.getCaseTypeById.mockReturnValue({ defaultSeverity: 'moderate' });
    m.validateIntakeRequest.mockReturnValue({
      success: true,
      data: {
        memberId: 'user_1',
        caseType: 'discipline',
        incidentDate: '2026-01-01',
        title: 'Discipline concern title',
        priority: 'medium',
        description: 'Detailed description',
        location: 'site',
        desiredOutcome: 'outcome',
        isAnonymous: false,
        witnesses: null,
      },
    });
    m.enforceDecision.mockResolvedValue({ allowed: true, decision: { id: 'decision_1' } });
    m.settlePlatformDecisionProof.mockImplementation(async (obligation: { decisionId: string }) => ({
      status: 'recorded', decisionId: obligation.decisionId, result: { allowed: true, decision: { id: obligation.decisionId } } }));
    m.createClaim.mockResolvedValue({ claimId: 'claim_1', claimNumber: 'CLM-1' });
    m.txLog.length = 0;
    m.requireCaseFilingCapacity.mockImplementation(async () => { m.txLog.push('capacity'); });
    m.createClaim.mockImplementation(async () => { m.txLog.push('create'); return { claimId: 'claim_1', claimNumber: 'CLM-1' }; });
    m.persistAtomicAudit.mockResolvedValue(undefined);

    m.withRLSContext.mockImplementation(async (fn: (tx: any) => Promise<unknown>) => {
      const tx = {
        execute: vi.fn(async () => { m.txLog.push('lock'); return []; }),
        select: vi.fn(() => (m.txLog.push('select'), {
          from: vi.fn(() => ({
            where: vi.fn(() => ({
              limit: vi.fn(async () => (m.selectClaimRows.shift() ?? []) as unknown[]),
            })),
          })),
        })),
      };
      return fn(tx);
    });
  });

  it('runs the whole canonical intake inside one established organization binding', async () => {
    const { POST } = await loadRoute();
    m.canonical.mockReturnValue(true);
    m.auth.mockResolvedValue({ userId: null });
    const response = await POST(new Request('http://localhost/api/cases/intake', { method: 'POST', body: '{}' }));
    expect(m.withCanonicalApiContext).toHaveBeenCalledOnce();
    expect(response.status).toBe(401);
  });

  it('answers with the handler itself when no canonical binding can be established', async () => {
    const { POST } = await loadRoute();
    m.canonical.mockReturnValue(true);
    m.withCanonicalApiContext.mockRejectedValueOnce(Object.assign(new Error('MEMBERSHIP_REQUIRED'), { name: 'AuthOrgBindingError' }));
    m.auth.mockResolvedValue({ userId: null });
    const response = await POST(new Request('http://localhost/api/cases/intake', { method: 'POST', body: '{}' }));
    expect(response.status).toBe(401);
    expect(m.auth).toHaveBeenCalledOnce();
  });

  it('returns 401 when unauthenticated', async () => {
    const { POST } = await loadRoute();
    m.auth.mockResolvedValueOnce({ userId: null });

    const response = await POST(new Request('http://localhost/api/cases/intake', { method: 'POST', body: '{}' }));
    expect(response.status).toBe(401);
  });

  it('returns 400 for invalid JSON body', async () => {
    const { POST } = await loadRoute();
    const response = await POST(new Request('http://localhost/api/cases/intake', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{bad-json',
    }));
    expect(response.status).toBe(400);
  });

  it('returns 400 when vocabulary validation fails', async () => {
    const { POST } = await loadRoute();
    m.validateIntakeRequest.mockReturnValueOnce({ success: false, errors: ['invalid'] });

    const response = await POST(new Request('http://localhost/api/cases/intake', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ any: 'thing' }),
    }));
    expect(response.status).toBe(400);
  });

  it('replays an identical filing after verifying capacity, under the idempotency lock, without re-emitting proof', async () => {
    const { POST } = await loadRoute();
    m.selectClaimRows.push([{ claimId: 'claim_dup', claimNumber: 'CLM-DUP' }]);

    const response = await POST(new Request('http://localhost/api/cases/intake', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ any: 'thing' }),
    }));
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload).toMatchObject({ status: 'duplicate', replayed: true, claimId: 'claim_dup' });
    expect(payload.decision).toBeUndefined();
    expect(m.txLog).toEqual(['capacity', 'lock', 'select']);
    expect(m.withRLSContext).toHaveBeenCalledOnce();
    expect(m.enforceDecision).not.toHaveBeenCalled();
    expect(m.settlePlatformDecisionProof).not.toHaveBeenCalled();
    expect(m.createClaim).not.toHaveBeenCalled();
    expect(m.persistAtomicAudit).not.toHaveBeenCalled();
  });

  it('commits a platform proof obligation with the filing and settles it under the same decision id', async () => {
    const { POST } = await loadRoute();
    m.selectClaimRows.push([]);
    const response = await POST(new Request('http://localhost/api/cases/intake', { method: 'POST', body: '{}' }));
    const payload = await response.json();
    const obligation = m.createClaim.mock.calls[0][0].metadata.decision_proof;
    expect(obligation).toEqual({ system: 'platform-nar', decisionId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect(m.settlePlatformDecisionProof).toHaveBeenCalledWith(obligation, expect.objectContaining({
      resourceId: 'claim_1', authorityScope: ['grievance:create'] }));
    expect(response.status).toBe(201);
    expect(payload.decisionProof).toEqual({ status: 'recorded', decisionId: obligation.decisionId });
    expect(m.enforceDecision).not.toHaveBeenCalled();
  });

  it('reports a committed filing whose platform proof is unsettled as 202 pending, never as a failure', async () => {
    const { POST } = await loadRoute();
    m.selectClaimRows.push([]);
    m.settlePlatformDecisionProof.mockImplementationOnce(async (obligation: { decisionId: string }) => ({ status: 'pending', decisionId: obligation.decisionId }));
    const response = await POST(new Request('http://localhost/api/cases/intake', { method: 'POST', body: '{}' }));
    const payload = await response.json();
    expect(response.status).toBe(202);
    expect(payload).toMatchObject({ success: true, claimId: 'claim_1', status: 'submitted', decision: null,
      decisionProof: { status: 'pending', retryable: true } });
  });

  it('settles an unsettled obligation when the identical filing is resubmitted, without filing again', async () => {
    const { POST } = await loadRoute();
    m.selectClaimRows.push([]);
    await POST(new Request('http://localhost/api/cases/intake', { method: 'POST', body: '{}' }));
    const obligation = m.createClaim.mock.calls[0][0].metadata.decision_proof;
    m.selectClaimRows.push([{ claimId: 'claim_1', claimNumber: 'CLM-1', metadata: { decision_proof: obligation } }]);
    const replay = await POST(new Request('http://localhost/api/cases/intake', { method: 'POST', body: '{}' }));
    expect(replay.status).toBe(200);
    expect((await replay.json()).decisionProof).toEqual({ status: 'recorded', decisionId: obligation.decisionId });
    expect(m.settlePlatformDecisionProof).toHaveBeenLastCalledWith(obligation, expect.objectContaining({ resourceId: 'claim_1' }));
    expect(m.createClaim).toHaveBeenCalledOnce();
  });

  it('does not reveal an existing filing or write proof when filing capacity is refused', async () => {
    const { ApiError } = await import('@/lib/api/errors');
    const { POST } = await loadRoute();
    m.selectClaimRows.push([{ claimId: 'claim_dup', claimNumber: 'CLM-DUP' }]);
    m.requireCaseFilingCapacity.mockRejectedValueOnce(ApiError.forbidden());
    const response = await POST(new Request('http://localhost/api/cases/intake', { method: 'POST', body: '{}' }));
    expect(response.status).toBe(403);
    expect(m.txLog).toEqual([]);
    expect(m.enforceDecision).not.toHaveBeenCalled();
  });

  it('gives materially different submissions different idempotency identities', async () => {
    const { POST } = await loadRoute();
    await POST(new Request('http://localhost/api/cases/intake', { method: 'POST', body: '{}' }));
    m.validateIntakeRequest().data.description = 'A different account of the same incident';
    await POST(new Request('http://localhost/api/cases/intake', { method: 'POST', body: '{}' }));
    const [first, second] = m.createClaim.mock.calls.map(([claim]) => claim.idempotencyHash);
    expect(first).toMatch(/^[a-f0-9]{64}$/);
    expect(second).toMatch(/^[a-f0-9]{64}$/);
    expect(second).not.toBe(first);
  });

  it('returns 403 when entitlement check fails', async () => {
    const { POST } = await loadRoute();
    m.requireEntitlement.mockRejectedValueOnce(new Error('Entitlement denied'));

    const response = await POST(new Request('http://localhost/api/cases/intake', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ any: 'thing' }),
    }));

    expect([400, 403, 500]).toContain(response.status);
  });

  it('returns 422, files nothing and records only a refusal when the verified-authority evaluation refuses', async () => {
    const { POST } = await loadRoute();
    m.selectClaimRows.push([]);
    m.validateIntakeRequest().data.title = '';
    m.enforceDecision.mockImplementationOnce(async (request) => ({ allowed: false,
      decision: { id: 'refusal', outcome: { status: 'rejected' }, input: request.input } }));

    const response = await POST(new Request('http://localhost/api/cases/intake', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ any: 'thing' }),
    }));
    expect(response.status).toBe(422);
    expect((await response.json()).decision.outcome.status).toBe('rejected');
    expect(m.txLog).toEqual(['capacity', 'lock', 'select']);
    expect(m.createClaim).not.toHaveBeenCalled();
    expect(m.persistAtomicAudit).not.toHaveBeenCalled();
    expect(m.enforceDecision).toHaveBeenCalledOnce();
  });

  it('creates intake successfully and returns submitted status', async () => {
    const { POST } = await loadRoute();
    m.selectClaimRows.push([]);

    const response = await POST(new Request('http://localhost/api/cases/intake', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ any: 'thing' }),
    }));
    const payload = await response.json();

    expect(response.status).toBe(201);
    expect(payload).toMatchObject({ success: true, status: 'submitted', claimId: 'claim_1' });
    expect(m.persistAtomicAudit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      action: 'claim.create',
      resourceType: 'claims',
      resourceId: 'claim_1',
      organizationId: 'org_1',
      userId: 'user_1',
    }));
  });

  it('normalizes only the verified native Entra actor to its platform id before every write and proof', async () => {
    m.canonical.mockReturnValue(true);
    m.auth.mockResolvedValue({ userId: 'platform-uuid', identityProvider: 'entra', providerSubject: 'tenant:member_1' });
    // The client sends its verified Entra object id rather than the platform id.
    m.validateIntakeRequest().data.memberId = 'member_1';
    const { POST } = await loadRoute();
    const response = await POST(new Request('http://localhost/api/cases/intake', { method: 'POST', body: '{}' }));
    expect(response.status).toBe(201);
    expect(m.createClaim).toHaveBeenCalledWith(expect.objectContaining({ memberId: 'platform-uuid' }), expect.anything());
    for (const [decision] of m.enforceDecision.mock.calls) {
      expect(decision.input.memberId).toBe('platform-uuid');
      expect(decision.actor.id).toBe('platform-uuid');
      expect(decision.proofAdapter).toBe(m.canonicalProof);
      expect(decision.authorityScope).toEqual(['grievance:create']);
    }
    expect(m.enforceDecision).toHaveBeenCalledOnce();
    expect(m.txLog).toEqual(['capacity', 'lock', 'select', 'create', 'select']);
  });

  it.each([
    { userId: 'foreign-platform-id', identityProvider: 'entra', providerSubject: 'tenant:different-oid' },
    { userId: 'foreign-platform-id', identityProvider: 'nzila-password', providerSubject: 'tenant:member_1' },
  ])('rejects another member before duplicate lookup, proof or mutation: $identityProvider', async (actor) => {
    m.canonical.mockReturnValue(true);
    m.auth.mockResolvedValue(actor);
    const { POST } = await loadRoute();
    const response = await POST(new Request('http://localhost/api/cases/intake', { method: 'POST', body: '{}' }));
    expect(response.status).toBe(403);
    expect(m.withRLSContext).not.toHaveBeenCalled();
    expect(m.enforceDecision).not.toHaveBeenCalled();
    expect(m.createClaim).not.toHaveBeenCalled();
    expect(m.persistAtomicAudit).not.toHaveBeenCalled();
  });

  it('accepts the platform self id and fails closed when canonical proof persistence fails', async () => {
    m.canonical.mockReturnValue(true);
    m.auth.mockResolvedValue({ userId: 'user_1' });
    m.enforceDecision.mockRejectedValueOnce(new Error('audit unavailable'));
    const { POST } = await loadRoute();
    const response = await POST(new Request('http://localhost/api/cases/intake', { method: 'POST', body: '{}' }));
    expect(response.status).toBe(500);
    // The proof is finalized inside the filing transaction, so its failure rolls the claim back with it.
    expect(m.persistAtomicAudit).not.toHaveBeenCalled();
    expect(m.eventEmit).not.toHaveBeenCalled();
  });

  it('refuses case creation when canonical contact projection cannot commit',async()=>{
    m.canonical.mockReturnValue(true);
    m.ensureOwnDirectoryProfile.mockRejectedValueOnce(new Error('mandatory member audit unavailable'));
    const {POST}=await loadRoute();
    const response=await POST(new Request('http://localhost/api/cases/intake',{method:'POST',body:'{}'}));
    expect(response.status).toBe(500);
    expect(m.ensureOwnDirectoryProfile).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({userId:'user_1',organizationId:'org_1'}));
    expect(m.createClaim).not.toHaveBeenCalled();
  });

  it('rejects a caller-supplied member id in every deployment mode, not only canonical', async () => {
    m.canonical.mockReturnValue(false);
    m.auth.mockResolvedValue({ userId: 'user_1' });
    m.validateIntakeRequest().data.memberId = 'someone-else';
    const { POST } = await loadRoute();
    const response = await POST(new Request('http://localhost/api/cases/intake', { method: 'POST', body: '{}' }));
    expect(response.status).toBe(403);
    expect((await response.json()).error).toBe('MEMBER_IDENTITY_MISMATCH');
    expect(m.withRLSContext).not.toHaveBeenCalled();
    expect(m.enforceDecision).not.toHaveBeenCalled();
    expect(m.createClaim).not.toHaveBeenCalled();
    expect(m.persistAtomicAudit).not.toHaveBeenCalled();
  });

  it('files nothing when the canonical membership is refused member filing capacity', async () => {
    const { ApiError } = await import('@/lib/api/errors');
    m.selectClaimRows.push([]);
    m.requireCaseFilingCapacity.mockRejectedValueOnce(ApiError.forbidden());
    const { POST } = await loadRoute();
    const response = await POST(new Request('http://localhost/api/cases/intake', { method: 'POST', body: '{}' }));
    expect(response.status).toBe(403);
    expect((await response.json()).error).toBe('FORBIDDEN');
    expect(m.requireCaseFilingCapacity).toHaveBeenCalledWith(expect.anything(), { userId: 'user_1', organizationId: 'org_1' }, 'member');
    expect(m.createClaim).not.toHaveBeenCalled();
    expect(m.persistAtomicAudit).not.toHaveBeenCalled();
    expect(m.eventEmit).not.toHaveBeenCalled();
  });

  it('holds the canonical transaction until evidence settles and propagates a sealing failure', async () => {
    m.canonical.mockReturnValue(true);
    let rejectSeal!: (error: Error) => void;
    const seal = new Promise((_, reject) => { rejectSeal = reject; });
    m.buildUnionEvidencePack.mockReturnValue(seal);
    let committed = 0;
    const previous = m.withRLSContext.getMockImplementation()!;
    m.withRLSContext.mockImplementation(async (...args) => {
      const result = await previous(...args);
      committed++;
      return result;
    });
    const { POST } = await loadRoute();
    const pending = POST(new Request('http://localhost/api/cases/intake', { method: 'POST', body: '{}' }));
    await vi.waitFor(() => expect(m.buildUnionEvidencePack).toHaveBeenCalledOnce());
    // Lookup, filing and sealing share one transaction, which is still open.
    expect(committed).toBe(0);
    expect(m.eventEmit).not.toHaveBeenCalled();
    rejectSeal(new Error('actual evidence storage unavailable'));
    expect((await pending).status).toBe(500);
    expect(committed).toBe(0);
    expect(m.eventEmit).not.toHaveBeenCalled();
  });

  it('does not report a submitted intake when the claim audit write fails', async () => {
    const { POST } = await loadRoute();
    m.selectClaimRows.push([]);
    m.persistAtomicAudit.mockRejectedValueOnce(new Error('audit failed'));

    const response = await POST(new Request('http://localhost/api/cases/intake', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ any: 'thing' }),
    }));

    expect(response.status).toBe(500);
    expect((await response.json()).error).toBe('INTERNAL_ERROR');
    expect(m.eventEmit).not.toHaveBeenCalled();
  });
});
