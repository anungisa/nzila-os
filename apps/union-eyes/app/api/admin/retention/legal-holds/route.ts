/**
 * API Route: legal holds
 * GET  /api/admin/retention/legal-holds   the organization's holds, live and released
 * POST /api/admin/retention/legal-holds   place a hold over data classes (optionally resources), with its legal authority and reason
 *
 * A hold is never edited or deleted; it is released only by a different administrator (…/[id]/release). Audited.
 */
import { withApi, ApiError } from '@/lib/api/framework';
import { db } from '@/db/db';
import type { RLSTx } from '@/lib/db/with-rls-context';
import { listLegalHolds, placeHoldInput, placeLegalHold } from '@/lib/retention/legal-holds';

export const dynamic = 'force-dynamic';

export const GET = withApi(
  { rlsOrgContext: true, auth: { minRole: 'admin' }, openapi: { tags: ['Admin', 'Retention'], summary: 'List legal holds' } },
  async ({ organizationId }) => {
    if (!organizationId) throw ApiError.badRequest('Organization context required');
    return { holds: await listLegalHolds(db as unknown as RLSTx, organizationId) };
  },
);

export const POST = withApi(
  {
    rlsOrgContext: true,
    auth: { minRole: 'admin' },
    body: placeHoldInput,
    successStatus: 201,
    openapi: { tags: ['Admin', 'Retention'], summary: 'Place a legal hold' },
  },
  async ({ body, userId, organizationId }) => {
    if (!organizationId || !userId) throw ApiError.badRequest('Organization context required');
    return placeLegalHold(db as unknown as RLSTx, { organizationId, userId }, body);
  },
);
