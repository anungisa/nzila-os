/**
 * API Route: Retry Failed Ingestion Records
 * POST /api/admin/ingest/retry
 *
 * Not available. The import keeps the source of a record only when it holds the record for review, so a failed record cannot be imported
 * again from what is stored: marking it "pending" would queue it for work nothing does. Failed records are imported again from the source
 * file by POST /api/admin/ingest/batches/[id]/resume, which the page of the batch offers. Nothing is read or written here.
 */
import { withApi, z, ApiError } from '@/lib/api/framework';

const retryBodySchema = z.object({ batch_id: z.guid(), record_ids: z.array(z.guid()).min(1).max(500).optional() });

export const POST = withApi(
  {
    auth: { minRole: 'admin' },
    body: retryBodySchema,
    openapi: {
      tags: ['Admin', 'Ingestion'],
      summary: 'Retry failed ingestion records (not available)',
      description: 'Answers 501 and changes nothing: resume the batch with its source file instead.',
    },
  },
  async () => {
    throw ApiError.notImplemented('Failed records are imported again from their source file, on the page of the batch');
  },
);
