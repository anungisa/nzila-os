/**
 * API Route: one decrypted part of a tenant exit export (OPS-07)
 * GET /api/admin/tenant-exit/programmes/[id]/parts/[sequence]
 *
 * Served only while the export awaits or has its receipt, after matching the opened part to the manifest. Every download
 * is audited. A content receipt is the digest of all parts' bytes concatenated in sequence order.
 */
import { withApi, ApiError, zUUID } from '@/lib/api/framework';
import { OrganizationExportError } from '@/lib/tenant-exit/organization-export';
import { db } from '@/db/db';
import type { RLSTx } from '@/lib/db/with-rls-context';
import { readTenantExitPart, TenantExitError } from '@/lib/tenant-exit/programme';

export const dynamic = 'force-dynamic';

export const GET = withApi(
  { rlsOrgContext: true, auth: { minRole: 'admin' }, openapi: { tags: ['Admin', 'Tenant exit'], summary: 'Download one tenant exit export part' } },
  async ({ params, organizationId, userId }) => {
    if (!organizationId || !userId) throw ApiError.badRequest('Organization context required');
    if (!params.id || !zUUID.safeParse(params.id).success) throw ApiError.badRequest('Programme ID must be a UUID');
    const sequence = Number(params.sequence);
    if (!Number.isSafeInteger(sequence) || sequence < 1) throw ApiError.badRequest('Part sequence must be a positive integer');
    try {
      const part = await readTenantExitPart(db as unknown as RLSTx, { organizationId, userId }, params.id, sequence);
      return { sequence: part.sequence, relation: part.relation, sha256: part.sha256, bytesBase64: part.bytes.toString('base64') };
    } catch (error) {
      if (error instanceof OrganizationExportError && error.code === 'export_classification_unavailable') throw ApiError.capabilityUnavailable(error.code);
      if (error instanceof TenantExitError) {
        if (error.code === 'not_found' || error.code === 'part_not_found') throw ApiError.notFound('Tenant exit part not found');
        throw ApiError.conflict(error.code);
      }
      throw error;
    }
  },
);
