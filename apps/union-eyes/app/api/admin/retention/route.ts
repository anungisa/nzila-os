/**
 * API Route: the organization's retention schedule and its application
 * GET  /api/admin/retention   the data-class inventory, the period in force per class (adopted policy or product floor), what is
 *                             due and what a legal hold keeps, and the last disposition receipts
 * POST /api/admin/retention   apply it now: expire at most 100 due primary records per supported class no hold covers, one receipt per class (audited)
 *
 * The schedule itself is the governed `policy/retention` instrument (versioned, approved by someone other than its author). Expiry
 * is not deletion and not cryptographic erasure; backups keep earlier copies until they age out.
 */
import { assertOperationalRequestOrganization } from '@/lib/operations/control-api';
import { sql } from 'drizzle-orm';
import { withApi, z, ApiError } from '@/lib/api/framework';
import { db } from '@/db/db';
import type { RLSTx } from '@/lib/db/with-rls-context';
import { DATA_CLASSES } from '@/lib/retention/data-classes';
import { readRetentionSchedule } from '@/lib/retention/policy';
import { retentionDue, runRetention } from '@/lib/retention/disposition';

export const dynamic = 'force-dynamic';

export const GET = withApi(
  {
    rlsOrgContext: true,
    auth: { minRole: 'admin' },
    openapi: { tags: ['Admin', 'Retention'], summary: 'Retention schedule, due records and disposition receipts' },
  },
  async ({ organizationId }) => {
    if (!organizationId) throw ApiError.badRequest('Organization context required');
    const tx = db as unknown as RLSTx;
    const receipts = await tx.execute(sql`SELECT id::text, data_class, policy_source, retain_days, eligible, disposed, held, run_by, run_at::text
      FROM public.ue_retention_dispositions WHERE organization_id = ${organizationId}::uuid ORDER BY run_at DESC LIMIT 50`);
    return { dataClasses: DATA_CLASSES, schedule: await readRetentionSchedule(tx, organizationId), due: await retentionDue(tx, organizationId), receipts, cryptographicErasure: false };
  },
);

export const POST = withApi(
  {
    rlsOrgContext: true,
    auth: { minRole: 'admin' },
    body: z.object({operationId:z.uuid().optional()}).strict(),
    openapi: { tags: ['Admin', 'Retention'], summary: 'Apply the retention schedule now', description: 'Expires at most 100 primary records per supported class, preserving legal holds and immutable receipts. A bounded page is not whole-population reconciliation.' },
  },
  async ({ userId, organizationId, body, request }) => {
    assertOperationalRequestOrganization(request,organizationId);
    if (!organizationId || !userId) throw ApiError.badRequest('Organization context required');
    return body?.operationId ? runRetention(db as unknown as RLSTx, { organizationId, userId }, {operationId:body.operationId}) : runRetention(db as unknown as RLSTx, { organizationId, userId });
  },
);
