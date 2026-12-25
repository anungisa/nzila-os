/**
 * API Route: apply the retention rule to an import batch's held sources
 * POST /api/admin/ingest/batches/[id]/retention
 *
 * Expires the retained source record of every reconciliation item of this batch that was resolved at least 180 days ago: the
 * ciphertext becomes a fixed marker; the record fingerprint, reason, decision and receipt remain, with who expired it and when.
 * Open and replay-pending items are never touched and nothing is deleted. The storage guard (platform 0126) enforces the same
 * period. Audited in the same transaction.
 */
import { withApi, z, ApiError, zUUID } from '@/lib/api/framework';
import { expireRetainedImportSources } from '@/lib/ingestion/reconciliation';

export const POST = withApi(
  {
    rlsOrgContext: true,
    auth: { minRole: 'admin' },
    body: z.object({}).strict(),
    openapi: {
      tags: ['Admin', 'Ingestion'],
      summary: 'Expire held import sources past the retention period',
      description: 'Replaces the retained source of resolved reconciliation items older than the retention period with an expiry marker, keeping fingerprint, decision and receipt.',
    },
  },
  async ({ params, userId, organizationId }) => {
    if (!organizationId || !userId) throw ApiError.badRequest('Organization context required');
    if (!params.id || !zUUID.safeParse(params.id).success) throw ApiError.badRequest('Batch ID must be a UUID');
    return expireRetainedImportSources({ organizationId, batchId: params.id, actorId: userId });
  },
);
