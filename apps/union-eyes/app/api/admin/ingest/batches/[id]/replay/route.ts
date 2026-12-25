/**
 * API Route: Replay reviewed import records
 * POST /api/admin/ingest/batches/[id]/replay
 *
 * Imports again, from their retained source, the records of this batch a reviewer decided to replay, under the reviewer's
 * mapping, as a replay batch continuing this one; each item is resolved once by it. A repeated or concurrent replay finds
 * nothing left to replay. The replay batch is verified like any import.
 */
import { withApi, z, ApiError, zUUID } from '@/lib/api/framework';
import { replayReconciliationItems, ReconciliationError } from '@/lib/ingestion/reconciliation';
import { verifyImportBatch } from '@/lib/ingestion/post-import-verification';

const bodySchema = z.object({ source_system: z.string().min(1).max(100) });

export const POST = withApi(
  {
    rlsOrgContext: true,
    auth: { minRole: 'admin' },
    body: bodySchema,
    openapi: {
      tags: ['Admin', 'Ingestion'],
      summary: 'Replay reviewed import records',
      description: 'Replays the reconciliation items of a batch decided for replay, as a replay batch in the import chain.',
    },
  },
  async ({ params, body, userId, organizationId }) => {
    if (!organizationId || !userId) throw ApiError.badRequest('Organization context required');
    if (!params.id || !zUUID.safeParse(params.id).success) throw ApiError.badRequest('Batch ID must be a UUID');
    try {
      const result = await replayReconciliationItems({ organizationId, subjectBatchId: params.id, sourceSystem: body.source_system, replayedBy: userId });
      return { ...result, verification: await verifyImportBatch(result.batchId) };
    } catch (error) {
      if (error instanceof ReconciliationError) throw ApiError.conflict(error.code);
      throw error;
    }
  },
);
