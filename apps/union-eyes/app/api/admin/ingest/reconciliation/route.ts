/**
 * API Route: Import reconciliation queue
 * GET /api/admin/ingest/reconciliation?state=open&batch_id=<uuid>
 *
 * The organization's records held for review by its imports (platform 0124): the reason, the element names and the decision
 * state. The retained source record is not listed; it is returned only by the item route, and that read is audited.
 */
import { withApi, z, ApiError } from '@/lib/api/framework';
import { listReconciliationItems } from '@/lib/ingestion/reconciliation';

const querySchema = z.object({
  state: z.enum(['open', 'decided', 'resolved']).optional(),
  batch_id: z.guid().optional(),
});

export const GET = withApi(
  {
    rlsOrgContext: true,
    auth: { minRole: 'admin' },
    query: querySchema,
    openapi: {
      tags: ['Admin', 'Ingestion'],
      summary: 'List import reconciliation items',
      description: 'Records an import held for review, with the reason and decision state; the retained source is not included.',
    },
  },
  async ({ query, organizationId }) => {
    if (!organizationId) throw ApiError.badRequest('Organization context required');
    return { items: await listReconciliationItems(organizationId, { state: query.state, batchId: query.batch_id }) };
  },
);
