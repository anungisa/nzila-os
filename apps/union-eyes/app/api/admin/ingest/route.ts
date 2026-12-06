/**
 * API Route: Batch Case Ingestion
 * POST /api/admin/ingest
 *
 * Hardened endpoint for importing real-world grievance/case data.
 * Supports dry-run validation, idempotent upserts, and full traceability.
 *
 * Request body:
 * {
 *   source_system: string,
 *   dry_run?: boolean,
 *   continue_on_error?: boolean,
 *   records: IngestionGrievanceRecord[]
 * }
 */

import { withApi, z, ApiError } from '@/lib/api/framework';
import { withRLSContext } from '@/lib/db/with-rls-context';
import {
  ingestGrievanceBatch,
  type IngestionGrievanceRecord,
} from '@/lib/ingestion';
import { performAuditedOperation, OperationAuditError } from '@/lib/audit/operation-audit';
import { verifyImportBatch, type VerificationResult } from '@/lib/ingestion/post-import-verification';
import { IMPORT_PRIVACY_LABELS } from '@/lib/ingestion/validation-pipeline';

// Every schema below is loose: a field the import contract does not name reaches the import, which accounts for it (an accepted
// documentary field, or a record held for review with its source), instead of being dropped here without trace (MIG-04).

const timelineEventSchema = z.object({
  date: z.string().optional(),
  action: z.string(),
  actor: z.string().optional(),
  notes: z.string().optional(),
}).loose();

const documentSchema = z.object({
  external_id: z.string().optional(),
  name: z.string(),
  file_url: z.string().optional(),
  file_type: z.string().optional(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  confidentiality_label: z.string().max(100).optional(),
}).loose();

const recordSchema = z.object({
  external_case_id: z.string().min(1),
  grievance_number: z.string().optional(),
  type: z.string().min(1),
  status: z.string().min(1),
  priority: z.string().optional(),
  step: z.string().optional(),
  title: z.string().min(1),
  description: z.string().min(1),
  grievant_name: z.string().optional(),
  grievant_email: z.string().email().optional(),
  organization_id: z.guid(),
  incident_date: z.string().optional(),
  filed_date: z.string().optional(),
  assigned_to: z.string().optional(),
  filed_by: z.string().optional(),
  grievant_user_id: z.string().max(255).optional(),
  grievant_external_id: z.string().max(255).optional(),
  representative_user_id: z.string().max(255).optional(),
  representative_external_id: z.string().max(255).optional(),
  source_system: z.string().optional(),
  timeline: z.array(timelineEventSchema).optional(),
  documents: z.array(documentSchema).optional(),
  confidentiality_label: z.string().max(100).optional(),
  // Historical deadlines, decisions, consents, signatures and authority instruments: classified by the import, never trusted as current.
  historical: z.record(z.string(), z.unknown()).optional(),
}).loose();

const ingestBodySchema = z.object({
  source_system: z.string().min(1).max(100),
  dry_run: z.boolean().optional().default(false),
  continue_on_error: z.boolean().optional().default(true),
  // The organization's declared expected source manifest; verification cannot pass without one.
  source_manifest_id: z.guid().optional(),
  // Explicit mappings for source priorities and stages the platform does not use; an unmapped unknown value is refused.
  value_mapping: z.object({
    priority: z.record(z.string(), z.string()).optional(),
    step: z.record(z.string(), z.string()).optional(),
    // Source confidentiality label -> platform privacy label; an unmapped label holds the record for review, never defaults down.
    confidentiality: z.record(z.string(), z.enum(IMPORT_PRIVACY_LABELS)).optional(),
    // Source fields the operator declares documentary history: kept beside the case, never interpreted.
    documentary_fields: z.array(z.string().min(1).max(200)).max(200).optional(),
  }).optional(),
  records: z.array(recordSchema).min(1).max(5000),
});

export const POST = withApi(
  {
    auth: { minRole: 'admin' },
    body: ingestBodySchema,
    // Up to 5000 records with their timelines and document lists: the framework's default ceiling is for ordinary bodies.
    bodyLimitBytes: 16 * 1024 * 1024,
    openapi: {
      tags: ['Admin', 'Ingestion'],
      summary: 'Batch ingest grievance cases',
      description:
        'Import grievance/case records with full idempotency, FSM mapping, ' +
        'timeline dedup, and traceability. Supports dry_run for validation-only.',
    },
  },
  async ({ body, userId, organizationId }) => {
    if (!organizationId) {
      throw ApiError.badRequest('Organization context required');
    }

    // Verify all records belong to this org
    const mismatch = body.records.find(
      (r: { organization_id: string }) => r.organization_id !== organizationId,
    );
    if (mismatch) {
      throw ApiError.forbidden(
        `Record external_case_id '${mismatch.external_case_id}' targets ` +
        `org '${mismatch.organization_id}' but request org is '${organizationId}'`,
      );
    }

    // The import writes the organization's own rows as the runtime role: it runs in the organization's tenant transaction, and each
    // record is contained in its own savepoint inside it. The audit intent and outcome below are separate transactions.
    const ingest = () =>
      withRLSContext({ organizationId }, async () =>
        ingestGrievanceBatch(body.records as IngestionGrievanceRecord[], {
          organizationId,
          sourceSystem: body.source_system,
          createdBy: userId ?? 'system',
          dryRun: body.dry_run,
          continueOnError: body.continue_on_error,
          sourceManifestId: body.source_manifest_id,
          valueMapping: body.value_mapping && {
            priority: body.value_mapping.priority,
            step: body.value_mapping.step,
            confidentiality: body.value_mapping.confidentiality,
            documentaryFields: body.value_mapping.documentary_fields,
          },
        }),
      );

    // A real import creates cases in bulk: the intent is recorded before any case exists. A dry run writes nothing.
    let result: Awaited<ReturnType<typeof ingest>>;
    try {
      result = body.dry_run
        ? await ingest()
        : await performAuditedOperation(
            {
              organizationId,
              userId,
              action: 'admin.case_ingest',
              resourceType: 'ingestion_batch',
              details: { sourceSystem: body.source_system, recordCount: body.records.length, continueOnError: body.continue_on_error },
            },
            ingest,
          );
    } catch (error) {
      if (error instanceof OperationAuditError) throw ApiError.conflict(error.message);
      throw error;
    }

    // Post-import verification for non-dry-run completed batches
    let verification: VerificationResult | null = null;
    if (!body.dry_run && result.batchId && result.batchId !== 'dry-run') {
      verification = await withRLSContext({ organizationId }, async () => verifyImportBatch(result.batchId));
    }

    return {
      ...result,
      verification,
    };
  },
);
