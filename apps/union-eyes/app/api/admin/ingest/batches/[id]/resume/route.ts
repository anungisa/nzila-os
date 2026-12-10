/**
 * API Route: Resume an interrupted import
 * POST /api/admin/ingest/batches/[id]/resume
 *
 * Continues an interrupted batch over the same source records (their digest must be the batch's): only records that neither
 * succeeded nor were held for review are imported, keeping their original indexes, as a resume batch continuing this one.
 * Audited like an import; verified like any import.
 */
import { withApi, z, ApiError, zUUID } from '@/lib/api/framework';
import { resumeIngestionBatch, ReconciliationError } from '@/lib/ingestion/reconciliation';
import { verifyImportBatch } from '@/lib/ingestion/post-import-verification';
import { persistAtomicAudit } from '@/lib/audit/atomic-audit';
import { db } from '@/db/db';
import type { IngestionGrievanceRecord } from '@/lib/ingestion';

const bodySchema = z.object({
  source_system: z.string().min(1).max(100),
  records: z.array(z.record(z.string(), z.unknown())).min(1).max(5000),
});

export const POST = withApi(
  {
    rlsOrgContext: true,
    auth: { minRole: 'admin' },
    body: bodySchema,
    bodyLimitBytes: 16 * 1024 * 1024,
    openapi: {
      tags: ['Admin', 'Ingestion'],
      summary: 'Resume an interrupted import',
      description: 'Imports the records of an interrupted batch that were never settled, from the same source records.',
    },
  },
  async ({ params, body, userId, organizationId }) => {
    if (!organizationId || !userId) throw ApiError.badRequest('Organization context required');
    if (!params.id || !zUUID.safeParse(params.id).success) throw ApiError.badRequest('Batch ID must be a UUID');
    if (body.records.some((record) => record.organization_id !== organizationId)) throw ApiError.forbidden('Every record must belong to this organization');
    try {
      const result = await resumeIngestionBatch(params.id, body.records as unknown as IngestionGrievanceRecord[], {
        organizationId, sourceSystem: body.source_system, createdBy: userId, continueOnError: true,
      });
      await persistAtomicAudit(db, {
        organizationId, userId, action: 'admin.case_ingest', resourceType: 'ingestion_batch', resourceId: result.batchId,
        details: { kind: 'resume', subjectBatchId: params.id, recordCount: result.totalRecords, status: result.status },
      });
      return { ...result, verification: result.batchId ? await verifyImportBatch(result.batchId) : null };
    } catch (error) {
      if (error instanceof ReconciliationError) throw ApiError.conflict(error.code);
      throw error;
    }
  },
);
