import { withApi, ApiError } from '@/lib/api/framework';
import { listPage } from '@/lib/api/list-page';
import { withRLSContext } from '@/lib/db/with-rls-context';
import { pensionBenefitClaims } from '@/db/schema';
import { eq, and, desc, inArray } from 'drizzle-orm';
import { isPensionAdministrator, ownPensionIdentities } from '@/lib/pension/pension-authority';

export const dynamic = 'force-dynamic';

// A list answers at most this many rows per page; offset pages through the rest.
const LIST_LIMIT = 200;

export const GET = withApi(
  {
    auth: { required: true, minRole: 'member' },
    openapi: { tags: ['Pension'], summary: 'List benefit claims', description: 'Benefit claims: your own, or the organization\'s for a pension administrator' },
  },
  async ({ request, organizationId, userId, user }) => {
    const page = listPage(request, LIST_LIMIT);
    if (!organizationId || !userId) throw ApiError.badRequest('Organization context required');
    const url = new URL(request.url);
    const memberId = url.searchParams.get('memberId');

    return withRLSContext({ organizationId }, async (tx) => {
      const conditions = [eq(pensionBenefitClaims.organizationId, organizationId)];
      if (isPensionAdministrator(user?.role)) {
        if (memberId) conditions.push(eq(pensionBenefitClaims.memberId, memberId));
      } else {
        const own = await ownPensionIdentities(tx, organizationId, userId);
        if (own.length === 0 || (memberId && !own.includes(memberId))) return [];
        conditions.push(inArray(pensionBenefitClaims.memberId, memberId ? [memberId] : own));
      }
      return tx.select().from(pensionBenefitClaims).where(and(...conditions)).orderBy(desc(pensionBenefitClaims.createdAt)).limit(page.limit).offset(page.offset);
    });
  },
);

/**
 * Filing is not available. A claim is decided by the plan's trustees, and nothing in the product appoints a trustee (no writer of
 * pension_trustee_mandates), so a filed claim would stay pending for good. Pension administration is outside the product; a member files
 * with their plan administrator. Claims already on record stay readable above.
 */
export const POST = withApi(
  {
    auth: { required: true, minRole: 'member' },
    openapi: { tags: ['Pension'], summary: 'Submit benefit claim', description: 'Not available: no trustee can decide a claim in this product' },
  },
  async () => {
    throw ApiError.notImplemented('Pension benefit claims cannot be filed here. File the claim with your pension plan administrator.');
  },
);
