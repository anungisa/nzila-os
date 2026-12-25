/**
 * POST /api/admin/support-access/[id]/review — the mandatory post-event review of an emergency (break-glass) support grant (OPS-02).
 *
 * Made once, after the access ended (expired, revoked or denied), by an administrator who neither requested, received nor approved
 * it (storage guard, platform 0125; 403). A second review answers 409. The review and its audit record commit together.
 */
import { z } from 'zod';
import { assertOperationalRequestOrganization, operationalApiError } from '@/lib/operations/control-api';
import { withApi, ApiError } from '@/lib/api/framework';
import { SupportAccessError } from '@/lib/support-access/support-access-service';
import { EMERGENCY_REVIEW_OUTCOMES, EmergencyAccessError, reviewEmergencySupportAccess } from '@/lib/support-access/emergency-access';

export const dynamic = 'force-dynamic';

const ReviewSchema = z.object({
  outcome: z.enum(EMERGENCY_REVIEW_OUTCOMES),
  note: z.string().trim().min(10).max(2000),
}).strict();

export const POST = withApi(
  {
    auth: { required: true, minRole: 'president' },
    body: ReviewSchema,
    openapi: { tags: ['Admin'], summary: 'Review an ended emergency support grant for this organization' },
  },
  async ({ request, params, userId, organizationId, body }) => {
    assertOperationalRequestOrganization(request, organizationId);
    try {
      const row = await reviewEmergencySupportAccess({ organizationId: organizationId!, grantId: params.id, reviewedBy: userId!, outcome: body.outcome, note: body.note });
      return { grantId: row.grantId, reviewedAt: row.reviewedAt, outcome: row.reviewOutcome };
    } catch (error) {
      if (error instanceof EmergencyAccessError) {
        if (error.code === 'UE_SUPPORT_EMERGENCY_INDEPENDENT_REVIEWER_REQUIRED') throw ApiError.forbidden('An emergency is reviewed by an administrator who neither requested, received nor approved it');
        throw ApiError.conflict(error.code);
      }
      if (error instanceof SupportAccessError) {
        if (error.code === 'not_found') throw ApiError.notFound('Emergency support grant');
        throw ApiError.badRequest(error.message, { code: error.code });
      }
      operationalApiError(error);
    }
  },
);
