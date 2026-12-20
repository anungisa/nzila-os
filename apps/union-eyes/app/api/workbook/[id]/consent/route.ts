/** DELETE withdraws workbook consent. All ordinary workbook routes use the shared access boundary, which refuses the withdrawn record. */
import { NextResponse } from 'next/server';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { workbooks } from '@/db/schema/workbook-schema';
import { extractWorkbookCapability, workbookCapabilityHolds } from '@/lib/workbook/workbook-capability';
import { withClaimedWorkbookAccess } from '@/lib/workbook/access-control';
import { activeWorkbookConsent } from '@/lib/workbook/consent';
import { persistAtomicAudit } from '@/lib/audit/atomic-audit';

export const dynamic = 'force-dynamic';
const WorkbookRouteParamsSchema = z.object({ id: z.string().uuid() }).strict();

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const parsedParams = WorkbookRouteParamsSchema.safeParse(await context.params);
  if (!parsedParams.success) return NextResponse.json({ error: 'Valid workbook id is required' }, { status: 400 });
  const { id } = parsedParams.data;
  const capability = extractWorkbookCapability(request, id);
  const result = await withClaimedWorkbookAccess(
    { workbookId: id, operation: 'write', capability },
    async (authority) => {
      const ownershipScope = authority.claimedByUserId
        ? eq(workbooks.claimedByUserId, authority.claimedByUserId)
        : isNull(workbooks.claimedByUserId);
      const [row] = await authority.tx
        .select({ consent: workbooks.consent, claimedByUserId: workbooks.claimedByUserId,
          claimedOrgId: workbooks.claimedOrgId, capabilityTokenHash: workbooks.capabilityTokenHash,
          capabilityTokenExpiresAt: workbooks.capabilityTokenExpiresAt })
        .from(workbooks)
        .where(and(eq(workbooks.id, id), ownershipScope))
        .limit(1).for('update');
      if (!row || row.claimedByUserId !== authority.claimedByUserId ||
          row.claimedOrgId !== authority.claimedOrgId || !activeWorkbookConsent(row.consent)) return false;
      if (authority.kind === 'preclaim') {
        if (!authority.appendPublicIntakeAudit || !workbookCapabilityHolds(capability, row)) return false;
      } else if (!authority.actorUserId || !authority.claimedOrgId) return false;

      const now = new Date();
      const consent = { ...row.consent, withdrawnAt: now.toISOString() };
      const [updated] = await authority.tx
        .update(workbooks)
        .set({ consent, updatedAt: now })
        .where(and(eq(workbooks.id, id), ownershipScope))
        .returning({ id: workbooks.id });
      if (!updated) return false;
      if (authority.kind !== 'preclaim' && authority.actorUserId && authority.claimedOrgId) {
        await persistAtomicAudit(authority.tx, {
          organizationId: authority.claimedOrgId,
          userId: authority.actorUserId,
          action: 'workbook.consent.withdraw',
          resourceType: 'workbooks',
          resourceId: id,
          details: { noticeVersion: consent.noticeVersion, purposes: consent.purposes },
        });
      } else if (authority.kind === 'preclaim' && authority.appendPublicIntakeAudit) {
        await authority.appendPublicIntakeAudit({
          surface: 'workbook.consent',
          action: 'workbook.consent.withdraw',
          operation: 'update',
          subjectKind: 'unclaimed_workbook',
          subjectId: id,
          details: { noticeVersion: consent.noticeVersion },
        });
      }
      return true;
    },
  );
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return result.value
    ? NextResponse.json({ withdrawn: true })
    : NextResponse.json({ error: 'Workbook consent is not active' }, { status: 409 });
}
