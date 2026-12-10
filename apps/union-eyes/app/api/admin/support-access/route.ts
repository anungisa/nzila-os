/**
 * /api/admin/support-access — support (break-glass) access to this organization, for its administrators (OPS-02).
 *
 *   GET  — the organization's requests and grants, read in its own context; another organization's are never visible.
 *   POST — request read-only access for a named platform staff member, for 1–240 minutes, with a reason. The request grants
 *          nothing until a second administrator, neither the requester nor the grantee, approves it
 *          (POST /api/admin/support-access/[id]). The row and its audit record commit together.
 *          With `emergency` (incident id and justification) it is an emergency break-glass request: same lifecycle, at most 60
 *          minutes, the organization's live high/critical operational incident, on-call paged, and a mandatory independent review
 *          afterwards (POST /api/admin/support-access/[id]/review). Refused while an earlier emergency review is overdue.
 */
import { z } from 'zod';
import { assertOperationalRequestOrganization, operationalApiError } from '@/lib/operations/control-api';
import { withApi, ApiError } from '@/lib/api/framework';
import { listSupportAccess, MAX_SUPPORT_ACCESS_MINUTES, requestSupportAccess, SupportAccessError } from '@/lib/support-access/support-access-service';
import { EmergencyAccessError, listEmergencySupportAccess, requestEmergencySupportAccess } from '@/lib/support-access/emergency-access';

const RequestSchema = z.object({
  purpose: z.literal('operational_diagnostics').optional(),
  granteeUserId: z.string().trim().min(1).max(200),
  reason: z.string().trim().min(10).max(1000),
  durationMinutes: z.number().int().min(1).max(MAX_SUPPORT_ACCESS_MINUTES),
  emergency: z.object({ incidentId: z.guid(), justification: z.string().trim().min(20).max(1000) }).strict().optional(),
}).strict();

export const dynamic = 'force-dynamic';

export const GET = withApi(
  {
    auth: { required: true, minRole: 'president' },
    openapi: { tags: ['Admin'], summary: 'Support access requests and grants for this organization' },
  },
  async ({ request, userId, organizationId }) => {
    assertOperationalRequestOrganization(request,organizationId);
    const rows = await listSupportAccess(organizationId!, userId!).catch(operationalApiError);
    const emergencies = new Map((await listEmergencySupportAccess(organizationId!, userId!).catch(operationalApiError)).map((e) => [e.grantId, e]));
    return rows.map((row) => ({
      emergency: emergencies.has(row.id) ? (({ incidentId, declaredAt, reviewDueAt, reviewedBy, reviewedAt, reviewOutcome, reviewOverdue }) =>
        ({ incidentId, declaredAt, reviewDueAt, reviewedBy, reviewedAt, reviewOutcome, reviewOverdue }))(emergencies.get(row.id)!) : null,
      id: row.id,
      granteeUserId: row.granteeUserId,
      requestedBy: row.requestedBy,
      reason: row.reason,
      scope: row.scope,
      purpose: row.purpose,
      durationMinutes: row.durationMinutes,
      status: row.status,
      decidedBy: row.decidedBy,
      decidedAt: row.decidedAt,
      expiresAt: row.expiresAt,
      revokedAt: row.revokedAt,
      createdAt: row.createdAt,
    }));
  },
);

export const POST = withApi(
  {
    auth: { required: true, minRole: 'president' },
    body: RequestSchema,
    successStatus: 201,
    openapi: { tags: ['Admin'], summary: 'Request time-boxed support access to this organization for a platform staff member' },
  },
  async ({ request, userId, organizationId, body }) => {
    assertOperationalRequestOrganization(request,organizationId);
    try {
      if (body.emergency) {
        const { grant, emergency, onCall } = await requestEmergencySupportAccess({ organizationId: organizationId!, requestedBy: userId!, granteeUserId: body.granteeUserId,
          incidentId: body.emergency.incidentId, justification: body.emergency.justification, durationMinutes: body.durationMinutes });
        return { id: grant.id, granteeUserId: grant.granteeUserId, status: grant.status, durationMinutes: grant.durationMinutes, scope: grant.scope,
          emergency: { reviewDueAt: emergency.reviewDueAt, onCallPaged: onCall.delivered, onCallReason: onCall.reason } };
      }
      const grant = await requestSupportAccess({ organizationId: organizationId!, requestedBy: userId!, granteeUserId: body.granteeUserId, reason: body.reason, durationMinutes: body.durationMinutes, ...(body.purpose ? {purpose: body.purpose} : {}) });
      return { id: grant.id, granteeUserId: grant.granteeUserId, status: grant.status, durationMinutes: grant.durationMinutes, scope: grant.scope };
    } catch (error) {
      if (error instanceof SupportAccessError) throw ApiError.badRequest(error.message, { code: error.code });
      if (error instanceof EmergencyAccessError) throw ApiError.conflict(error.code);
      operationalApiError(error);
    }
  },
);
