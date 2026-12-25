/**
 * GET /api/cognition/executive-summary
 *
 * Aggregated org-wide executive view. Admin-only. Computed from the organization's own rows at each request and not kept: the summary used to
 * read files the other routes had left on the server. Every scored case is counted; a case is named only to a reader who may open it.
 */
import { NextRequest, NextResponse } from 'next/server';
import { withOrganizationAuth } from '@/lib/organization-middleware';
import { hasMinRole } from '@/lib/api-auth-guard';
import { auditLog, AuditEventType, AuditSeverity } from '@/lib/audit-logger';
import { buildExecutiveSummary } from '@nzila/ue-cognition';
import { scoreOrgRecentCases, scoreStewardWorkloads } from '@/lib/cognition/ue-adapter';
import { visibleCaseIds } from '@/lib/cognition/case-visibility';

/** The cases scored are those changed in this many days (at most 200, the latest first). */
const CASE_WINDOW_DAYS = 30;

export const GET = withOrganizationAuth(async (
  _request: NextRequest,
  context,
) => {
  const allowed = await hasMinRole('admin');
  if (!allowed) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const caseRisks = await scoreOrgRecentCases(context.organizationId, CASE_WINDOW_DAYS);
  const stewards = await scoreStewardWorkloads(context.organizationId);
  const urgent = caseRisks.filter((risk) => risk.riskTier === 'high' || risk.riskTier === 'critical').map((risk) => risk.caseId);
  const readable = await visibleCaseIds(context.organizationId, context.userId, urgent);
  const summary = buildExecutiveSummary({ tenantId: 'union-eyes', orgId: context.organizationId }, { caseRisks, stewards, mayName: (caseId) => readable.has(caseId) });

  await auditLog({
    eventType: AuditEventType.DATA_ACCESS,
    severity: AuditSeverity.LOW,
    userId: context.userId,
    organizationId: context.organizationId,
    resource: 'cognition_executive',
    action: 'view',
    details: {
      backlog: summary.backlog.total,
      interventions: summary.recommendedInterventions.length,
    },
    outcome: 'success',
  });

  return NextResponse.json({
    summary,
    caseWindowDays: CASE_WINDOW_DAYS,
    governance: {
      autoApplied: false,
      humanOverrideRequired: true,
      note: 'Interventions are advisory. No actions are dispatched automatically.',
    },
  });
});
