import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// The summary used to be built from files that other requests had left on the one server that answered them. It is built from the
// organization's rows at each request, counts every scored case and names only the cases its reader may open. The real engine runs here.
const m = vi.hoisted(() => ({
  hasMinRole: vi.fn(),
  auditLog: vi.fn(),
  scoreOrgRecentCases: vi.fn(),
  scoreStewardWorkloads: vi.fn(),
  visibleCaseIds: vi.fn(),
}));

vi.mock('@/lib/organization-middleware', () => ({
  withOrganizationAuth: (handler: any) => (request: NextRequest) => handler(request, { userId: 'u1', organizationId: 'org_1' }),
}));
vi.mock('@/lib/api-auth-guard', () => ({ hasMinRole: m.hasMinRole }));
vi.mock('@/lib/audit-logger', () => ({
  auditLog: m.auditLog,
  AuditEventType: { DATA_ACCESS: 'data_access' },
  AuditSeverity: { LOW: 'low', MEDIUM: 'medium' },
}));
vi.mock('@/lib/cognition/ue-adapter', () => ({ scoreOrgRecentCases: m.scoreOrgRecentCases, scoreStewardWorkloads: m.scoreStewardWorkloads }));
vi.mock('@/lib/cognition/case-visibility', () => ({ visibleCaseIds: m.visibleCaseIds }));

import { computeCaseRisk } from '@nzila/ue-cognition';
import { GET } from '../cognition/executive-summary/route';

const get = () => (GET as any)(new NextRequest('http://localhost/api/cognition/executive-summary'));

/** A case weeks past its deadline, escalated to arbitration: the engine calls it urgent. */
function urgentCase(caseId: string) {
  const subject = { tenantId: 'union-eyes', orgId: 'org_1', entityType: 'grievance' as const, entityId: caseId };
  const event = (type: string, occurredAt: string) => ({
    id: `${caseId}-${type}`, subject, kind: 'episodic' as const, source: 'system_event' as const, type, payload: { valence: 'negative' },
    salience: 0.9, tags: ['negative', 'escalation'], occurredAt, recordedAt: occurredAt,
  });
  return computeCaseRisk({
    caseId, caseKind: 'grievance', subject, filedDate: '2025-01-01T00:00:00Z', status: 'arbitration', stepStage: 'arbitration',
    responseDeadline: '2025-01-03T00:00:00Z', assignedStewardWorkloadRatio: 1.1, attachmentsCount: 1, requiredDocumentCount: 5,
    events: [event('sla_deadline_missed', '2025-01-04T00:00:00Z'), event('escalated', '2025-01-05T00:00:00Z'), event('arbitration_filed', '2025-01-06T00:00:00Z')],
    now: '2025-01-08T00:00:00Z',
  });
}

describe('cognition/executive-summary route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.hasMinRole.mockResolvedValue(true);
    m.auditLog.mockResolvedValue(undefined);
    m.scoreOrgRecentCases.mockResolvedValue([]);
    m.scoreStewardWorkloads.mockResolvedValue([]);
    m.visibleCaseIds.mockResolvedValue(new Set());
  });

  it('refuses a caller below the floor before reading any case', async () => {
    m.hasMinRole.mockResolvedValue(false);

    expect((await get()).status).toBe(403);
    expect(m.scoreOrgRecentCases).not.toHaveBeenCalled();
  });

  it('counts every urgent case and names only those the reader may open', async () => {
    m.scoreOrgRecentCases.mockResolvedValue([urgentCase('case-open'), urgentCase('case-closed-to-reader')]);
    m.visibleCaseIds.mockResolvedValue(new Set(['case-open']));

    const response = await get();
    const text = await response.text();
    const body = JSON.parse(text);

    expect(response.status).toBe(200);
    expect(m.visibleCaseIds).toHaveBeenCalledWith('org_1', 'u1', ['case-open', 'case-closed-to-reader']);
    expect(body.summary.backlog.total).toBe(2);
    expect(text).toContain('case-open');
    expect(text).not.toContain('case-closed-to-reader');
  });

  it('answers an organization with no recent case with an empty summary, whatever was asked before', async () => {
    m.scoreOrgRecentCases.mockResolvedValueOnce([urgentCase('case-open')]);
    await get();

    const body = await (await get()).json();

    expect(body.summary.backlog.total).toBe(0);
    expect(body.summary.recommendedInterventions).toEqual([]);
    expect(body.caseWindowDays).toBe(30);
  });
});
