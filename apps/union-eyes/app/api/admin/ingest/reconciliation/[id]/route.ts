/**
 * API Route: One import reconciliation item
 * GET  /api/admin/ingest/reconciliation/[id]   the item with its retained source record (the read is audited)
 * POST /api/admin/ingest/reconciliation/[id]   decide it once: replay (with the governed mapping that resolves its reasons),
 *                                              keep the platform's values (a re-import conflict) or reject, with a reason
 *
 * A decision is a reviewer's: the administrator who ran the import cannot decide its items (storage guard, platform 0124).
 * The same operation id returns the recorded receipt; any other decision of a decided item is refused.
 */
import { refusalCodeOf } from '@/lib/api/db-client-errors';
import { withApi, z, ApiError, zUUID } from '@/lib/api/framework';
import { decideReconciliationItem, openReconciliationItemForReview, ReconciliationError } from '@/lib/ingestion/reconciliation';
import { IMPORT_PRIVACY_LABELS } from '@/lib/ingestion/validation-pipeline';

const bodySchema = z.object({
  decision: z.enum(['replay', 'keep_platform', 'reject']),
  reason: z.string().trim().min(3).max(2000),
  operation_id: z.guid(),
  mapping: z.object({
    documentary_fields: z.array(z.string().min(1).max(200)).max(200).optional(),
    confidentiality: z.record(z.string(), z.enum(IMPORT_PRIVACY_LABELS)).optional(),
    representative_historical_only: z.literal(true).optional(),
  }).strict().optional(),
});

function itemId(params: Record<string, string | undefined>): string {
  const id = params.id;
  if (!id || !zUUID.safeParse(id).success) throw ApiError.badRequest('Item ID must be a UUID');
  return id;
}

function refuse(error: unknown): never {
  if (error instanceof ReconciliationError) {
    if (error.code === 'RECONCILIATION_ITEM_NOT_FOUND') throw ApiError.notFound('Reconciliation item not found');
    throw ApiError.conflict(error.code);
  }
  if (refusalCodeOf(error, /^UE_INGESTION_RECONCILIATION_REVIEWER_REQUIRED$/)) {
    throw ApiError.forbidden('An import\'s items are decided by an administrator who did not run it');
  }
  throw error;
}

export const GET = withApi(
  {
    rlsOrgContext: true,
    auth: { minRole: 'admin' },
    openapi: {
      tags: ['Admin', 'Ingestion'],
      summary: 'Open an import reconciliation item',
      description: 'Returns the item with its retained source record; the read is audited.',
    },
  },
  async ({ params, userId, organizationId }) => {
    if (!organizationId || !userId) throw ApiError.badRequest('Organization context required');
    try {
      return await openReconciliationItemForReview({ organizationId, itemId: itemId(params), viewedBy: userId });
    } catch (error) {
      refuse(error);
    }
  },
);

export const POST = withApi(
  {
    rlsOrgContext: true,
    auth: { minRole: 'admin' },
    body: bodySchema,
    openapi: {
      tags: ['Admin', 'Ingestion'],
      summary: 'Decide an import reconciliation item',
      description: 'Records one reviewer decision with a reason, an operation id and a receipt digest.',
    },
  },
  async ({ params, body, userId, organizationId }) => {
    if (!organizationId || !userId) throw ApiError.badRequest('Organization context required');
    try {
      return await decideReconciliationItem({
        organizationId, itemId: itemId(params), decision: body.decision, reason: body.reason, operationId: body.operation_id, decidedBy: userId,
        mapping: body.mapping && {
          documentaryFields: body.mapping.documentary_fields,
          confidentiality: body.mapping.confidentiality,
          representativeHistoricalOnly: body.mapping.representative_historical_only,
        },
      });
    } catch (error) {
      refuse(error);
    }
  },
);
