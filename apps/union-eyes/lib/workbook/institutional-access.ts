/**
 * C01.2 — authenticated institutional workbook read context.
 * Reuses existing access authority; does not grant adoption, publication,
 * legal applicability or institutional governance permission.
 */
import 'server-only';
import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { workbooks } from '@/db/schema/workbook-schema';
import type { RLSTx } from '@/lib/db/with-rls-context';
import { persistAtomicAudit } from '@/lib/audit/atomic-audit';
import { withClaimedWorkbookAccess } from './access-control';
import { activeWorkbookConsent } from './consent';

export interface InstitutionalWorkbookScope {
  readonly workbookId: string;
  readonly institutionId: string;
}
export interface InstitutionalWorkbookReadContext extends InstitutionalWorkbookScope {
  readonly actorUserId: string;
  readonly consentHash: string;
  /** Existing transaction; only valid during the callback. Every query must be scoped. */
  readonly tx: RLSTx;
}
export type InstitutionalWorkbookReadResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly status: 401 | 403 | 404; readonly error: string };

const forbidden = { ok: false, status: 403, error: 'Institutional workbook access not established' } as const;

/**
 * Current stamped scope and consent are checked on the protected transaction,
 * not merely on an earlier ownership lookup. The shared row lock orders this
 * read against workbook-row withdrawal/update while the transaction is open.
 * Do not perform external side effects in the callback.
 */
export async function withInstitutionalWorkbookRead<T>(
  scope: InstitutionalWorkbookScope,
  consume: (context: InstitutionalWorkbookReadContext) => Promise<T>,
): Promise<InstitutionalWorkbookReadResult<T>> {
  const result = await withClaimedWorkbookAccess(
    { workbookId: scope.workbookId, operation: 'read' },
    async (authority): Promise<InstitutionalWorkbookReadResult<T>> => {
      if (authority.kind === 'preclaim' || !authority.actorUserId ||
          !authority.claimedByUserId || !authority.claimedOrgId ||
          authority.workbookId !== scope.workbookId ||
          authority.claimedOrgId !== scope.institutionId) return forbidden;

      const [row] = await authority.tx.select({
        id: workbooks.id, claimedOrgId: workbooks.claimedOrgId,
        claimedByUserId: workbooks.claimedByUserId, consent: workbooks.consent,
      }).from(workbooks).where(and(
        eq(workbooks.id, scope.workbookId), eq(workbooks.claimedOrgId, scope.institutionId),
        eq(workbooks.claimedByUserId, authority.claimedByUserId),
      )).limit(1).for('share');

      if (!row || row.id !== scope.workbookId || row.claimedOrgId !== scope.institutionId ||
          row.claimedByUserId !== authority.claimedByUserId || !activeWorkbookConsent(row.consent)) return forbidden;

      const consentHash = createHash('sha256').update(JSON.stringify([
        'oci.workbook-consent.v1', scope.institutionId, scope.workbookId,
        row.consent.noticeVersion, [...row.consent.purposes].sort(),
        row.consent.granted, row.consent.grantedAt, row.consent.withdrawnAt,
      ])).digest('hex');

      await persistAtomicAudit(authority.tx, {
        organizationId: scope.institutionId, userId: authority.actorUserId,
        action: 'workbook.institutional_context.read', resourceType: 'workbooks',
        resourceId: scope.workbookId, details: { consentHash },
      });
      const value = await consume(Object.freeze({
        workbookId: scope.workbookId, institutionId: scope.institutionId,
        actorUserId: authority.actorUserId, consentHash, tx: authority.tx,
      }));
      return { ok: true, value };
    },
  );
  return result.ok ? result.value : result;
}
