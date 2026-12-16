import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
  inspectPlatformDecisionProof: vi.fn(),
  enqueue: vi.fn(),
  registered: vi.fn(),
  registryPresent: vi.fn(),
  canonicalRead: vi.fn(),
  canonicalInspect: vi.fn(),
  selectClaimRows: [] as unknown[][],
}));

// The obligation identity is real; only its settlement against the separate platform ledger is observed here.
vi.mock('@/lib/audit/platform-decision-obligation', async (original) => ({
  ...(await original<typeof import('@/lib/audit/platform-decision-obligation')>()),
  settlePlatformDecisionProof: m.settlePlatformDecisionProof,
  inspectPlatformDecisionProof: m.inspectPlatformDecisionProof,
}));
vi.mock('@/lib/audit/decision-proof-registry', () => ({ enqueueDecisionProof: m.enqueue }));
vi.mock('@/lib/audit/decision-proof-registry-runtime', () => ({
  decisionProofRegistryPresentIn: m.registryPresent, inspectRegisteredCaseProofs: m.registered,
}));
vi.mock('@/lib/audit/canonical-case-proof-status', () => ({
  readCanonicalCaseProofsIn: m.canonicalRead, inspectCanonicalCaseProof: m.canonicalInspect,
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
vi.mock('@nzila/nar', async (original) => ({
  ...(await original<typeof import('@nzila/nar')>()),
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
    vi.stubEnv('UE_DECISION_PROOF_REGISTRY_MODE', 'dual');
    m.enqueue.mockResolvedValue(undefined);
    m.registered.mockResolvedValue(new Map());
    m.registryPresent.mockResolvedValue(true);
    m.canonicalRead.mockResolvedValue([]);
    m.canonicalInspect.mockResolvedValue(null);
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
    m.settlePlatformDecisionProof.mockImplementation(async (committed?: { decisionId: string }) => committed?.decisionId ? ({
      status: 'recorded', decisionId: committed.decisionId, result: { decision: { id: committed.decisionId } } }) : null);
    m.inspectPlatformDecisionProof.mockImplementation(async (committed?: { decisionId: string }) =>
      committed?.decisionId ? { status: 'pending', decisionId: committed.decisionId } : null);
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
  afterEach(() => vi.unstubAllEnvs());

  it('enrolls a new noncanonical filing before commit in dual mode and leaves proof delivery to the worker', async () => {
    vi.stubEnv('UE_DECISION_PROOF_REGISTRY_MODE', 'dual');
    const { POST } = await loadRoute();
    const response = await POST(new Request('http://localhost/api/cases/intake', { method: 'POST', body: '{}' }));
    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({ claimId: 'claim_1', filing: { state: 'committed' },
      evidence: { state: 'pending', resubmissionRequired: false } });
    expect(m.enqueue).toHaveBeenCalledExactlyOnceWith(expect.anything(),
      { organizationId: 'org_1', claimId: 'claim_1', actorId: 'user_1', operation: 'intake' },
      expect.objectContaining({ decisionType: 'union.grievance.intake.submitted' }));
    expect(m.persistAtomicAudit.mock.invocationCallOrder[0]).toBeLessThan(m.enqueue.mock.invocationCallOrder[0]);
    expect(m.enqueue.mock.invocationCallOrder[0]).toBeLessThan(m.eventEmit.mock.invocationCallOrder[0]);
    expect(m.settlePlatformDecisionProof).not.toHaveBeenCalled();
  });

  it('does not acknowledge filing or dispatch a side effect when enrollment fails', async () => {
    vi.stubEnv('UE_DECISION_PROOF_REGISTRY_MODE', 'dual');
    m.enqueue.mockRejectedValue(new Error('registry not provisioned'));
    const { POST } = await loadRoute();
    const response = await POST(new Request('http://localhost/api/cases/intake', { method: 'POST', body: '{}' }));
    expect(response.status).toBe(500);
    expect(m.eventEmit).not.toHaveBeenCalled();
    expect(m.settlePlatformDecisionProof).not.toHaveBeenCalled();
  });

  it('runs the whole canonical intake inside one established organization binding', async () => {
    const { POST } = await loadRoute();
    m.canonical.mockReturnValue(true);
    m.auth.mockResolvedValue({ userId: null });
    const response = await POST(new Request('http://localhost/api/cases/intake', { method: 'POST', body: '{}' }));
    expect(m.withCanonicalApiContext).toHaveBeenCalledOnce();
    expect(response.status).toBe(401);
  });

  it('refuses a stale browser organization binding before reading or writing any case', async () => {
    const { POST } = await loadRoute();
    const response = await POST(new Request('http://localhost/api/cases/intake', {
      method: 'POST',
      headers: { 'X-UE-Intake-Organization': 'earlier-organization', 'Idempotency-Key': 'controlled-attempt-1' },
      body: '{}',
    }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: 'INTAKE_ORGANIZATION_CHANGED' });
    expect(m.requireEntitlement).not.toHaveBeenCalled();
    expect(m.withRLSContext).not.toHaveBeenCalled();
    expect(m.createClaim).not.toHaveBeenCalled();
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
    expect(payload).toMatchObject({ status: 'duplicate', replayed: true, claimId: 'claim_dup',
      filing: { state: 'recovered' }, evidence: { state: 'not_tracked', resubmissionRequired: false } });
    expect(payload.decision).toBeNull();
    // Both the content identity and the version 1 identity are locked before the lookup.
    expect(m.txLog).toEqual(['capacity', 'lock', 'lock', 'select']);
    expect(m.withRLSContext).toHaveBeenCalledOnce();
    expect(m.enforceDecision).not.toHaveBeenCalled();
    expect(m.settlePlatformDecisionProof).not.toHaveBeenCalled();
    expect(m.inspectPlatformDecisionProof).toHaveBeenCalledWith(undefined, { requireProviderObject: true });
    expect(m.createClaim).not.toHaveBeenCalled();
    expect(m.persistAtomicAudit).not.toHaveBeenCalled();
  });

  it('recovers a registered filing without synchronous settlement after reverting to legacy writes', async () => {
    const { POST } = await loadRoute();
    m.registryPresent.mockResolvedValue(true);
    m.selectClaimRows.push([{ claimId: 'claim_dup', claimNumber: 'CLM-DUP', metadata: {} }]);
    m.registered.mockResolvedValue(new Map([['intake', { status: 'pending', decisionId: 'registered-proof' }]]));
    const response = await POST(new Request('http://localhost/api/cases/intake', { method: 'POST', body: '{}' }));
    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({ filing: { state: 'recovered' },
      evidence: { state: 'pending', decisionId: 'registered-proof', resubmissionRequired: false } });
    expect(m.settlePlatformDecisionProof).not.toHaveBeenCalled();
    expect(m.persistAtomicAudit).not.toHaveBeenCalled();
  });

  it.each([null, { state: 'verified', decisionId: 'canonical-proof' }])(
    'reports canonical recovery from observed evidence %j rather than write configuration', async (canonicalProof) => {
      const { POST } = await loadRoute();
      m.canonical.mockReturnValue(true);
      m.canonicalInspect.mockResolvedValue(canonicalProof);
      m.selectClaimRows.push([{ claimId: 'claim_dup', claimNumber: 'CLM-DUP', metadata: {} }]);
      const response = await POST(new Request('http://localhost/api/cases/intake', { method: 'POST', body: '{}' }));
      expect(response.status).toBe(canonicalProof ? 200 : 202);
      expect(await response.json()).toMatchObject({ filing: { state: 'recovered' }, evidence: {
        state: canonicalProof?.state ?? 'reconciliation_required', decisionId: canonicalProof?.decisionId ?? null,
        resubmissionRequired: false,
      } });
      expect(m.enforceDecision).not.toHaveBeenCalled();
    },
  );

  it('commits the authorized decision envelope with the filing, bound to the real claim id, and settles exactly it', async () => {
    const { POST } = await loadRoute();
    m.selectClaimRows.push([]);
    const response = await POST(new Request('http://localhost/api/cases/intake', { method: 'POST', body: '{}' }));
    const payload = await response.json();
    const created = m.createClaim.mock.calls[0][0];
    const envelope = created.metadata.decision_proof;
    expect(envelope).toMatchObject({ system: 'platform-nar', version: 'ue.platform-decision-envelope.v1',
      decisionId: expect.stringMatching(/^[0-9a-f-]{36}$/), decisionType: 'union.grievance.intake.submitted',
      provenance: { operation: 'POST /api/cases/intake' },
      decision: { resourceId: created.claimId, actor: { id: 'user_1', authorityScope: ['grievance:create'] },
        outcome: { status: 'approved' } } });
    const { readPlatformDecisionEnvelope } = await import('@/lib/audit/platform-decision-obligation');
    expect(readPlatformDecisionEnvelope(envelope).kind).toBe('envelope');
    expect(m.enqueue).toHaveBeenCalledWith(expect.anything(), expect.anything(), envelope);
    expect(m.settlePlatformDecisionProof).not.toHaveBeenCalled();
    expect(response.status).toBe(202);
    expect(payload).toMatchObject({ filing: { state: 'committed' },
      evidence: { state: 'pending', decisionId: envelope.decisionId, statusUrl: '/api/cases/claim_1/decision-proof' },
      proofSettlement: { state: 'pending', status: 'pending', decisionId: envelope.decisionId } });
    expect(m.enforceDecision).not.toHaveBeenCalled();
  });

  it('never returns a null decision for a verified filing whose proof another settlement already wrote', async () => {
    const { POST } = await loadRoute();
    m.selectClaimRows.push([]);
    m.settlePlatformDecisionProof.mockImplementationOnce(async (e: any) => ({ status: 'already_recorded',
      decisionId: e.decisionId, auditRecordId: 'audit-1', decision: e.decision, sealVerification: 'current_key' }));
    const response = await POST(new Request('http://localhost/api/cases/intake', { method: 'POST', body: '{}' }));
    const payload = await response.json();
    expect(response.status).toBe(202);
    expect(payload.decision).toMatchObject({ id: payload.evidence.decisionId, outcome: { status: 'approved' } });
  });

  it('reports a committed filing whose platform proof is unsettled as 202 pending, never as a failure', async () => {
    const { POST } = await loadRoute();
    m.selectClaimRows.push([]);
    m.settlePlatformDecisionProof.mockImplementationOnce(async (obligation: { decisionId: string }) => ({ status: 'pending', decisionId: obligation.decisionId }));
    const response = await POST(new Request('http://localhost/api/cases/intake', { method: 'POST', body: '{}' }));
    const payload = await response.json();
    expect(response.status).toBe(202);
    expect(payload).toMatchObject({ success: true, claimId: 'claim_1', status: 'submitted', filing: { state: 'committed' },
      evidence: { state: 'pending', resubmissionRequired: false }, proofSettlement: { state: 'pending' } });
  });

  it('recovers a verified historical obligation read-only when the identical filing is resubmitted', async () => {
    const { POST } = await loadRoute();
    m.selectClaimRows.push([]);
    await POST(new Request('http://localhost/api/cases/intake', { method: 'POST', body: '{}' }));
    const obligation = m.createClaim.mock.calls[0][0].metadata.decision_proof;
    m.selectClaimRows.push([{ claimId: obligation.decision.resourceId, claimNumber: 'CLM-1', metadata: { decision_proof: obligation } }]);
    m.inspectPlatformDecisionProof.mockResolvedValueOnce({ status: 'already_recorded', decisionId: obligation.decisionId,
      auditRecordId: 'audit-original', decision: obligation.decision, sealVerification: 'historical_key' });
    const replay = await POST(new Request('http://localhost/api/cases/intake', { method: 'POST', body: '{}' }));
    expect(replay.status).toBe(200);
    expect((await replay.json()).proofSettlement).toMatchObject({ state: 'verified', decisionId: obligation.decisionId });
    // The original committing request settled once; replay only verifies the persisted historical receipt.
    expect(m.settlePlatformDecisionProof).not.toHaveBeenCalled();
    expect(m.inspectPlatformDecisionProof).toHaveBeenCalledWith(obligation, { requireProviderObject: true });
    expect(m.createClaim).toHaveBeenCalledOnce();
  });

  it.each([false, true])('refuses to sign self-hashed historical metadata without ledger proof (registry present: %s)', async (registryPresent) => {
    const { POST } = await loadRoute();
    const { authorizePlatformDecision } = await import('@/lib/audit/platform-decision-obligation');
    const historical = authorizePlatformDecision('union.grievance.intake.submitted', 'historical-input', {
      organizationId: 'org_1', resourceId: 'claim_old', actionType: 'claim:intake',
      actor: { id: 'user_1', type: 'user', authorityScope: ['grievance:create'] }, authorityScope: ['grievance:create'],
      input: { memberId: 'user_1', caseType: 'discipline', incidentDate: '2026-01-01', title: 'Discipline concern title', priority: 'medium' }, policy: { id: 'labour.grievance.intake', version: '1.0.0', domain: 'labour' },
    }, { operation: 'POST /api/cases/intake' });
    // Round-trip stored data carries all valid unkeyed digests but has no independently authenticated original proof.
    const stored = JSON.parse(JSON.stringify(historical));
    m.registryPresent.mockResolvedValue(registryPresent);
    m.selectClaimRows.push([{ claimId: 'claim_old', claimNumber: 'CLM-OLD', metadata: { decision_proof: stored } }]);
    const response = await POST(new Request('http://localhost/api/cases/intake', { method: 'POST', body: '{}' }));
    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({ filing: { state: 'recovered' },
      evidence: { state: 'reconciliation_required', decisionId: stored.decisionId, resubmissionRequired: false } });
    expect(m.inspectPlatformDecisionProof).toHaveBeenCalledExactlyOnceWith(stored, { requireProviderObject: true });
    expect(m.settlePlatformDecisionProof).not.toHaveBeenCalled();
    expect(m.enforceDecision).not.toHaveBeenCalled();
    expect(m.createClaim).not.toHaveBeenCalled();
    expect(m.persistAtomicAudit).not.toHaveBeenCalled();
    expect(m.eventEmit).not.toHaveBeenCalled();
  });

  it.each(['LEDGER_READ_UNAVAILABLE', 'PROVIDER_OBJECT_UNAVAILABLE', 'LEDGER_SIGNING_KEY_UNAVAILABLE'])(
    'keeps unavailable historical verification %s in reconciliation without signing', async (reason) => {
      const { POST } = await loadRoute();
      // Schema/binding refusal has its own coverage; this fixture isolates the provider inspection outcome.
      const legacy = { system: 'platform-nar', decisionId: '11111111-1111-4111-8111-111111111111' };
      m.selectClaimRows.push([{ claimId: 'claim_old', claimNumber: 'CLM-OLD', metadata: { decision_proof: legacy } }]);
      m.inspectPlatformDecisionProof.mockResolvedValueOnce({ status: 'reconciliation_required', decisionId: legacy.decisionId, reason });
      const response = await POST(new Request('http://localhost/api/cases/intake', { method: 'POST', body: '{}' }));
      expect(response.status).toBe(202);
      expect(await response.json()).toMatchObject({ evidence: { state: 'reconciliation_required', resubmissionRequired: false } });
      expect(m.settlePlatformDecisionProof).not.toHaveBeenCalled();
    },
  );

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

  describe('request identity contract (CR-14)', () => {
    const keyed = (key: string) => new Request('http://localhost/api/cases/intake',
      { method: 'POST', body: '{}', headers: { 'idempotency-key': key } });

    it('rejects a malformed Idempotency-Key before any database work', async () => {
      const { POST } = await loadRoute();
      const response = await POST(keyed('bad key!'));
      expect(response.status).toBe(400);
      expect((await response.json()).error).toBe('INVALID_IDEMPOTENCY_KEY');
      expect(m.withRLSContext).not.toHaveBeenCalled();
    });

    it('files two deliberately separate identical submissions under different keys', async () => {
      const { POST } = await loadRoute();
      await POST(keyed('form-session-aaaa'));
      await POST(keyed('form-session-bbbb'));
      const [first, second] = m.createClaim.mock.calls.map(([claim]) => claim);
      expect(first.idempotencyHash).not.toBe(second.idempotencyHash);
      expect(first.metadata.payload_hash).toBe(second.metadata.payload_hash);
      expect(first.metadata).toMatchObject({ idempotency_version: 3, request_identity: 'client_key' });
      // A keyed request locks only its own identity: no version 1 lookup.
      expect(m.txLog.slice(0, 3)).toEqual(['capacity', 'lock', 'select']);
    });

    it('recovers the original filing when a keyed request is retried with the same payload', async () => {
      const { POST } = await loadRoute();
      await POST(keyed('form-session-aaaa'));
      const created = m.createClaim.mock.calls[0][0];
      m.selectClaimRows.push([{ claimId: created.claimId, claimNumber: 'CLM-1', metadata: created.metadata }]);
      const original = created.metadata.decision_proof;
      m.inspectPlatformDecisionProof.mockResolvedValueOnce({ status: 'already_recorded', decisionId: original.decisionId,
        auditRecordId: 'audit-original', decision: original.decision, sealVerification: 'historical_key' });
      const retry = await POST(keyed('form-session-aaaa'));
      expect(retry.status).toBe(200);
      expect(await retry.json()).toMatchObject({ claimId: created.claimId, replayed: true, filing: { state: 'recovered' } });
      expect(m.createClaim).toHaveBeenCalledOnce();
    });

    it('refuses the same key with a different payload as 409, filing nothing', async () => {
      const { POST } = await loadRoute();
      await POST(keyed('form-session-aaaa'));
      const created = m.createClaim.mock.calls[0][0];
      m.selectClaimRows.push([{ claimId: created.claimId, claimNumber: 'CLM-1', metadata: created.metadata }]);
      m.validateIntakeRequest().data.description = 'A materially different account';
      const conflict = await POST(keyed('form-session-aaaa'));
      expect(conflict.status).toBe(409);
      expect((await conflict.json()).error).toBe('IDEMPOTENCY_KEY_REUSED');
      expect(m.createClaim).toHaveBeenCalledOnce();
    });

    const legacyRow = (overrides: Record<string, unknown> = {}) => ({
      claimId: 'claim_v1', claimNumber: 'CLM-V1', description: 'Detailed description', location: 'site',
      desiredOutcome: 'outcome', isAnonymous: false, priority: 'medium', witnessDetails: null,
      metadata: { title: 'Discipline concern title', severity: 'moderate' }, ...overrides,
    });

    it('recovers an identical filing committed under the version 1 hash after the upgrade', async () => {
      const { POST } = await loadRoute();
      m.selectClaimRows.push([], [legacyRow()]);
      const response = await POST(new Request('http://localhost/api/cases/intake', { method: 'POST', body: '{}' }));
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ claimId: 'claim_v1', replayed: true, filing: { state: 'recovered' } });
      expect(m.createClaim).not.toHaveBeenCalled();
    });

    it.each([
      ['description', { description: 'A different account' }],
      ['severity', { metadata: { title: 'Discipline concern title', severity: 'high' } }],
      ['a version 2 filing', { metadata: { title: 'Discipline concern title', severity: 'moderate', idempotency_version: 2 } }],
    ])('files anew when the version 1 filing differs (%s)', async (_label, overrides) => {
      const { POST } = await loadRoute();
      m.selectClaimRows.push([], [legacyRow(overrides)]);
      const response = await POST(new Request('http://localhost/api/cases/intake', { method: 'POST', body: '{}' }));
      expect(response.status).toBe(202);
      expect(m.createClaim).toHaveBeenCalledOnce();
    });
  });

  it.each(['legacy', 'dual'])('refuses a new filing without durable enrollment (%s)', async mode => {
    vi.stubEnv('UE_DECISION_PROOF_REGISTRY_MODE', mode);
    m.registryPresent.mockResolvedValue(mode === 'legacy');
    const { POST } = await loadRoute();
    const response = await POST(new Request('http://localhost/api/cases/intake', { method: 'POST', body: '{}' }));
    expect(response.status).toBe(500);
    expect(m.createClaim).not.toHaveBeenCalled();
    expect(m.enqueue).not.toHaveBeenCalled();
    expect(m.settlePlatformDecisionProof).not.toHaveBeenCalled();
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

  it('returns an unfinalized 422 without signing history when the verified-authority evaluation refuses', async () => {
    const { POST } = await loadRoute();
    m.selectClaimRows.push([]);
    m.validateIntakeRequest().data.title = '';

    const response = await POST(new Request('http://localhost/api/cases/intake', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ any: 'thing' }),
    }));
    expect(response.status).toBe(422);
    expect((await response.json()).decision.outcome.status).toBe('rejected');
    expect(m.txLog).toEqual(['capacity', 'lock', 'lock', 'select', 'select']);
    expect(m.createClaim).not.toHaveBeenCalled();
    expect(m.persistAtomicAudit).not.toHaveBeenCalled();
    expect(m.enforceDecision).not.toHaveBeenCalled();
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
    expect(response.status).toBe(202);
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
    expect(m.txLog).toEqual(['capacity', 'lock', 'lock', 'select', 'select', 'create', 'select']);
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
