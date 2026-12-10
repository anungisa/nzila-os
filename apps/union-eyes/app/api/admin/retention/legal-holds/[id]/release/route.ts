/**
 * API Route: release a legal hold
 * POST /api/admin/retention/legal-holds/[id]/release
 *
 * Released once, with a reason, by an administrator other than the one who placed it (storage guard). Audited.
 */
import { withApi, ApiError, zUUID } from '@/lib/api/framework';
import { db } from '@/db/db';
import type { RLSTx } from '@/lib/db/with-rls-context';
import { LegalHoldError, releaseHoldInput, releaseLegalHold } from '@/lib/retention/legal-holds';

export const dynamic = 'force-dynamic';

export const POST = withApi(
  {
    rlsOrgContext: true,
    auth: { minRole: 'admin' },
    body: releaseHoldInput,
    openapi: { tags: ['Admin', 'Retention'], summary: 'Release a legal hold' },
  },
  async ({ params, body, userId, organizationId }) => {
    if (!organizationId || !userId) throw ApiError.badRequest('Organization context required');
    if (!params.id || !zUUID.safeParse(params.id).success) throw ApiError.badRequest('Hold ID must be a UUID');
    try {
      return await releaseLegalHold(db as unknown as RLSTx, { organizationId, userId }, params.id, body);
    } catch (error) {
      if (error instanceof LegalHoldError) {
        if (error.code === 'not_found') throw ApiError.notFound('Legal hold not found');
        if (error.code === 'same_person') throw ApiError.forbidden('A hold is released by an administrator other than the one who placed it');
        throw ApiError.conflict(error.code);
      }
      throw error;
    }
  },
);
