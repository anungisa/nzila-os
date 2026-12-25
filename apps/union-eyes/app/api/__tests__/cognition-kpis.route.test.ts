import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// DEF-0B5-COGNITION-KPI-ROI-FROM-ASSUMED-HOURS: hours saved and a dollar return were computed from constants and from files earlier page
// views had left on the server. Nothing records the searches they would count, so the route answers null for both, names every assumption
// and says so. The real engine runs here: only the rows it is given are stand-ins.

const m = vi.hoisted(() => ({
  withOrganizationAuth: vi.fn(),
  hasMinRole: vi.fn(),
  execute: vi.fn(),
  auditLog: vi.fn(),
  scoreOrgRecentCases: vi.fn(),
  scoreStewardWorkloads: vi.fn(),
}));

vi.mock('@/lib/organization-middleware', () => ({ withOrganizationAuth: m.withOrganizationAuth }));
vi.mock('@/lib/api-auth-guard', () => ({ hasMinRole: m.hasMinRole }));
vi.mock('@/db/db', () => ({ db: { execute: m.execute } }));
vi.mock('@/lib/audit-logger', () => ({
  auditLog: m.auditLog,
  AuditEventType: { DATA_ACCESS: 'data_access' },
  AuditSeverity: { LOW: 'low' },
}));
vi.mock('@/lib/cognition/ue-adapter', () => ({
  scoreOrgRecentCases: m.scoreOrgRecentCases,
  scoreStewardWorkloads: m.scoreStewardWorkloads,
}));

async function loadRoute() {
  return import('../cognition/kpis/route');
}

describe('cognition/kpis route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.withOrganizationAuth.mockImplementation(
      (handler: any) => (request: NextRequest, context: any = { userId: 'u1', organizationId: 'org_1' }) => handler(request, context),
    );
    m.hasMinRole.mockResolvedValue(true);
    m.execute
      .mockResolvedValueOnce([{ avgDays: null }])
      .mockResolvedValueOnce([{ count: 2 }]);
    m.auditLog.mockResolvedValue(undefined);
    m.scoreOrgRecentCases.mockResolvedValue([]);
    m.scoreStewardWorkloads.mockResolvedValue([]);
  });

  it('returns 403 for a caller below steward', async () => {
    m.hasMinRole.mockResolvedValueOnce(false);
    const { GET } = await loadRoute();

    const response = await GET(new NextRequest('http://localhost/api/cognition/kpis'), { userId: 'u1', organizationId: 'org_1' } as any);

    expect(response.status).toBe(403);
  });

  it('surfaces every assumption and a governance note naming them as such, never as a measured result', async () => {
    const { GET } = await loadRoute();

    const response = await GET(new NextRequest('http://localhost/api/cognition/kpis?windowDays=30'), { userId: 'u1', organizationId: 'org_1' } as any);
    const body = await response.json();

    expect(body.snapshot).toMatchObject({ precedentRetrievalsCount: null, precedentHoursSaved: null, estimatedAdminHoursSaved: null, estimatedRoiCad: null });
    expect(body.snapshot.assumptions.length).toBeGreaterThanOrEqual(4);
    expect(body.snapshot.assumptions.map((a: { key: string }) => a.key)).toContain('loadedHourlyRateCad');
    expect(body.governance.assumptions).toEqual(body.snapshot.assumptions);
    expect(body.governance.note).toContain('No inferred values');
  });

  it('computes from the organization\'s own cases of the same window, at each request', async () => {
    const { computeCaseRisk, computeStewardWorkload } = await import('@nzila/ue-cognition');
    const subject = { tenantId: 'union-eyes', orgId: 'org_1' };
    const now = new Date().toISOString();
    m.scoreOrgRecentCases.mockResolvedValue([computeCaseRisk({
      caseId: 'g1', caseKind: 'grievance', subject, filedDate: now, status: 'filed', stepStage: null, responseDeadline: null,
      assignedStewardWorkloadRatio: null, attachmentsCount: 0, requiredDocumentCount: 0, events: [],
    })]);
    m.scoreStewardWorkloads.mockResolvedValue([computeStewardWorkload({
      stewardId: 's1', subject, currentCaseload: 4, maxCaseload: 10, assignedCaseIds: [], avgResponseDays: null,
    })]);
    const { GET } = await loadRoute();

    const response = await GET(new NextRequest('http://localhost/api/cognition/kpis?windowDays=14'), { userId: 'u1', organizationId: 'org_1' } as any);
    const body = await response.json();

    expect(m.scoreOrgRecentCases).toHaveBeenCalledWith('org_1', 14);
    expect(m.scoreStewardWorkloads).toHaveBeenCalledWith('org_1');
    expect(body.snapshot.backlogRiskCurrent).toBeTypeOf('number');
    expect(body.snapshot.utilizationFairnessCurrent).toBeTypeOf('number');
    expect(body.snapshot.highRiskCasesSurfacedEarly).toBe(0);
  });

  it('rejects a non-numeric windowDays rather than silently defaulting it', async () => {
    const { GET } = await loadRoute();

    const response = await GET(new NextRequest('http://localhost/api/cognition/kpis?windowDays=not-a-number'), { userId: 'u1', organizationId: 'org_1' } as any);

    expect(response.status).toBe(400);
  });
});
