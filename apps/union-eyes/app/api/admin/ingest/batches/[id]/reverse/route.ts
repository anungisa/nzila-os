/**
 * API Route: Reverse an import
 * POST /api/admin/ingest/batches/[id]/reverse
 *
 * Reverses a sealed batch once, by an administrator other than the one who ran it: cases it created are withdrawn (recorded and
 * audited transitions) and their imported documents retired; cases it updated are restored to their values before it; anything
 * the platform or a later import changed since is retained and reported. The reversal is its own sealed batch in the chain.
 */
import { withApi, z, ApiError, zUUID } from '@/lib/api/framework';
import { reverseIngestionBatch, ReconciliationError } from '@/lib/ingestion/reconciliation';

const bodySchema = z.object({ reason: z.string().trim().min(3).max(2000) });

export const POST = withApi(
  {
    rlsOrgContext: true,
    auth: { minRole: 'admin' },
    body: bodySchema,
    openapi: {
      tags: ['Admin', 'Ingestion'],
      summary: 'Reverse an import batch',
      description: 'Governed reversal of one sealed import batch by a different administrator.',
    },
  },
  async ({ params, body, userId, organizationId }) => {
    if (!organizationId || !userId) throw ApiError.badRequest('Organization context required');
    if (!params.id || !zUUID.safeParse(params.id).success) throw ApiError.badRequest('Batch ID must be a UUID');
    try {
      return await reverseIngestionBatch({ organizationId, subjectBatchId: params.id, reason: body.reason, reversedBy: userId });
    } catch (error) {
      if (error instanceof ReconciliationError) {
        if (error.code === 'INGESTION_BATCH_NOT_FOUND') throw ApiError.notFound('Batch not found');
        if (error.code === 'INGESTION_REVERSAL_REVIEWER_REQUIRED') throw ApiError.forbidden('An import is reversed by an administrator who did not run it');
        throw ApiError.conflict(error.code);
      }
      throw error;
    }
  },
);
