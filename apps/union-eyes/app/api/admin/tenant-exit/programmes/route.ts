/**
 * API Route: governed tenant exit programmes (OPS-07)
 * GET  /api/admin/tenant-exit/programmes   the organization's exit programmes
 * POST /api/admin/tenant-exit/programmes   propose an exit: reason, effective date and at least two named approvers. Opens a
 *                                          critical kernel approval request whose subject is the programme; a retried operation
 *                                          id returns the same programme. One live programme per organization.
 */
import { withApi, ApiError } from '@/lib/api/framework';
import { db } from '@/db/db';
import type { RLSTx } from '@/lib/db/with-rls-context';
import { listTenantExits, proposeTenantExit, proposeTenantExitInput, TenantExitError } from '@/lib/tenant-exit/programme';

export const dynamic = 'force-dynamic';

export const GET = withApi(
  { rlsOrgContext: true, auth: { minRole: 'admin' }, openapi: { tags: ['Admin', 'Tenant exit'], summary: 'List tenant exit programmes' } },
  async ({ organizationId, userId }) => {
    if (!organizationId || !userId) throw ApiError.badRequest('Organization context required');
    return { programmes: await listTenantExits(db as unknown as RLSTx, { organizationId, userId }) };
  },
);

export const POST = withApi(
  {
    rlsOrgContext: true,
    auth: { minRole: 'admin' },
    body: proposeTenantExitInput,
    successStatus: 201,
    openapi: { tags: ['Admin', 'Tenant exit'], summary: 'Propose a tenant exit for kernel approval' },
  },
  async ({ body, organizationId, userId }) => {
    if (!organizationId || !userId) throw ApiError.badRequest('Organization context required');
    try {
      return await proposeTenantExit(db as unknown as RLSTx, { organizationId, userId }, body);
    } catch (error) {
      if (error instanceof TenantExitError && error.code === 'live_programme_exists') throw ApiError.conflict('A tenant exit is already in progress');
      throw error;
    }
  },
);
