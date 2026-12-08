/**
 * Bulk Case Import API — POST /api/cases/bulk-import
 *
 * Accepts an array of case records, processes each with per-record error tracking,
 * uses idempotency hashing to prevent duplicates on retry.
 *
 * PR-020: Pre-deployment hardening — critical blocker resolution
 */

import { NextResponse } from 'next/server';
import { auth } from '@nzila/platform-auth/entra/server';
import { z } from 'zod';
import { claims } from '@/db/schema/claims-schema';
import { withRLSContext } from '@/lib/db/with-rls-context';
import { createClaim } from '@/db/queries/claims-queries';
import { persistAtomicAudit } from '@/lib/audit/atomic-audit';
import { logger } from '@/lib/logger';
import { requireEntitlement } from '@/services/platform-economics/entitlement-guard';
import { requireCaseFilingCapacity } from '@/lib/cases/case-authorization';
import { eq, and, inArray } from 'drizzle-orm';
import { getOrganizationIdForUser } from '@/lib/organization-utils';
import { incidentInstant } from '@/lib/cases/incident-instant';
import {
  bulkImportIdempotencyHash, bulkImportPayloadHash, legacyBulkImportIdempotencyHash, lockClaimIdempotency,
} from '@/lib/cases/claim-idempotency';

export const dynamic = 'force-dynamic';

const bulkCaseSchema = z.object({
  memberId: z.string().min(1),
  caseType: z.string().min(1),
  title: z.string().min(3).max(500),
  description: z.string().min(5),
  incidentDate: z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)),
  priority: z.enum(['low', 'medium', 'high', 'critical']).optional().default('medium'),
  location: z.string().optional(),
  desiredOutcome: z.string().optional(),
  externalSourceId: z.string().optional(),
});

const bulkImportSchema = z.object({
  cases: z.array(bulkCaseSchema).min(1).max(100),
});

type ImportResult = {
  index: number;
  status: 'created' | 'duplicate' | 'error';
  claimId?: string;
  claimNumber?: string;
  error?: string;
};

const CLAIM_TYPE_MAP: Record<string, string> = {
  discipline: 'grievance_discipline',
  harassment: 'harassment_workplace',
  discrimination: 'discrimination_other',
  wage_dispute: 'wage_dispute',
  benefits_denial: 'grievance_pay',
  recall_rehire: 'wrongful_termination',
  safety: 'workplace_safety',
  contracting: 'contract_dispute',
  dues: 'grievance_pay',
  other: 'other',
};

export async function POST(request: Request) {
  try {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json(
        { error: 'AUTH_REQUIRED', message: 'Authentication required.' },
        { status: 401 },
      );
    }

    const orgId = await getOrganizationIdForUser(userId);

    await requireEntitlement(orgId, 'grievance_case_suite');

    // Importing on behalf of many members is an office-bearer capacity on the canonical membership, not a role rank.
    try {
      await withRLSContext(async (tx) => requireCaseFilingCapacity(tx, { userId, organizationId: orgId }, 'bulk'));
    } catch {
      return NextResponse.json(
        { error: 'FORBIDDEN', message: 'Bulk import requires an officer or executive capacity.' },
        { status: 403 },
      );
    }

    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: 'INVALID_INPUT', message: 'Request body must be valid JSON.' },
        { status: 400 },
      );
    }

    const validation = bulkImportSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        { error: 'VALIDATION_ERROR', message: 'Input validation failed.', details: validation.error.flatten() },
        { status: 400 },
      );
    }

    const { cases: caseRecords } = validation.data;
    const results: ImportResult[] = [];

    for (let i = 0; i < caseRecords.length; i++) {
      const record = caseRecords[i];
      try {
        const idempotencyHash = bulkImportIdempotencyHash(orgId, record);
        const legacyHash = legacyBulkImportIdempotencyHash(orgId, record);
        const payloadHash = bulkImportPayloadHash(record);

        const claimType = (CLAIM_TYPE_MAP[record.caseType] ?? record.caseType) as Parameters<typeof createClaim>[0]['claimType'];

        // Lookup and creation share one transaction behind the row's idempotency lock, so a concurrent import of the
        // same row observes the committed claim instead of failing on the unique index.
        const outcome = await withRLSContext(async (tx) => {
          // Both identities are locked in a fixed order so concurrent importers of one row cannot deadlock.
          const identities = [idempotencyHash, ...(legacyHash ? [legacyHash] : [])].sort();
          for (const identity of identities) await lockClaimIdempotency(tx, identity);
          const matches = await tx
            .select({ claimId: claims.claimId, claimNumber: claims.claimNumber, idempotencyHash: claims.idempotencyHash,
              metadata: claims.metadata, description: claims.description, priority: claims.priority,
              location: claims.location, desiredOutcome: claims.desiredOutcome })
            .from(claims)
            .where(and(inArray(claims.idempotencyHash, identities), eq(claims.organizationId, orgId)))
            .limit(2);
          const existing = matches.find((match) => match.idempotencyHash === idempotencyHash);
          if (existing) {
            // A replayed external source record must carry the payload it was first imported with.
            const storedPayload = (existing.metadata as Record<string, unknown> | null)?.import_payload_sha256;
            if (record.externalSourceId && typeof storedPayload === 'string' && storedPayload !== payloadHash) {
              return { mismatch: true as const, claim: existing };
            }
            return { duplicate: true as const, claim: existing };
          }
          // A version 1 claim is the same row only when the fields its hash omitted are also identical.
          const legacy = matches.find((match) => match.idempotencyHash === legacyHash);
          if (legacy && legacy.description === record.description && legacy.priority === record.priority
            && (legacy.location ?? null) === (record.location ?? null)
            && (legacy.desiredOutcome ?? '') === (record.desiredOutcome ?? '')) {
            return { duplicate: true as const, claim: legacy };
          }
          const created = await createClaim(
            {
              organizationId: orgId,
              memberId: record.memberId,
              claimType,
              priority: record.priority as 'low' | 'medium' | 'high' | 'critical',
              description: record.description,
              incidentDate: incidentInstant(record.incidentDate),
              location: record.location ?? null,
              desiredOutcome: record.desiredOutcome ?? '',
              isAnonymous: false,
              witnessDetails: null,
              witnessesPresent: false,
              status: 'submitted',
              idempotencyHash,
              metadata: {
                title: record.title,
                bulk_import: true,
                external_source_id: record.externalSourceId,
                import_payload_sha256: payloadHash,
                idempotency_version: 2,
                imported_at: new Date().toISOString(),
              },
            },
            tx,
          );
          await persistAtomicAudit(tx, {
            organizationId: orgId,
            userId,
            action: 'case.bulk_import_row',
            resourceType: 'claims',
            resourceId: created.claimId,
            details: { event: 'BULK_IMPORT_ROW' },
          });
          return { duplicate: false as const, claim: created };
        });

        const { claim } = outcome;
        if ('mismatch' in outcome) {
          results.push({
            index: i,
            status: 'error',
            claimId: claim.claimId,
            claimNumber: claim.claimNumber ?? undefined,
            error: 'IDEMPOTENCY_PAYLOAD_MISMATCH',
          });
          continue;
        }
        if (outcome.duplicate) {
          results.push({
            index: i,
            status: 'duplicate',
            claimId: claim.claimId,
            claimNumber: claim.claimNumber ?? undefined,
          });
          continue;
        }

        results.push({
          index: i,
          status: 'created',
          claimId: claim.claimId,
          claimNumber: claim.claimNumber ?? undefined,
        });
      } catch (err) {
        logger.error('Bulk import: record failed', err as Error, { index: i, record });
        results.push({
          index: i,
          status: 'error',
          error: err instanceof Error ? err.message : 'Unknown error',
        });
      }
    }

    const created = results.filter(r => r.status === 'created').length;
    const duplicates = results.filter(r => r.status === 'duplicate').length;
    const errors = results.filter(r => r.status === 'error').length;

    // The batch summary commits on its own. A failed audit withholds the success response.
    // Rows that already committed keep the per-claim audit from their own transaction.
    await withRLSContext(async (tx) => {
      await persistAtomicAudit(tx, {
        organizationId: orgId,
        userId,
        action: 'case.bulk_import',
        resourceType: 'claims',
        details: {
          event: 'BULK_IMPORT',
          totalRecords: caseRecords.length,
          created,
          duplicates,
          errors,
        },
      });
    });

    logger.info('Bulk import completed', { total: caseRecords.length, created, duplicates, errors });

    return NextResponse.json(
      {
        success: true,
        summary: { total: caseRecords.length, created, duplicates, errors },
        results,
      },
      { status: errors > 0 && created === 0 ? 207 : 201 },
    );
  } catch (error) {
    logger.error('Bulk import failed', error as Error);
    return NextResponse.json(
      { error: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' },
      { status: 500 },
    );
  }
}
