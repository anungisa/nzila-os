/**
 * GET /api/communications/campaigns/:id/schedule (UE-ACTION-CAMPAIGN-SEND, DEF-0B5-COMMS-CAMPAIGN-
 * DETACHED-FROM-CONSENT-AND-DELIVERY).
 *
 * A real, read-only audience preview: resolves every active organization member (segment-based
 * narrowing is not implemented - see lib/communications/campaign-audience.ts's header comment) and
 * evaluates each one against the platform's real communication_preferences and consent_records.
 * Never mutates anything and never sends anything.
 *
 * POST and PATCH answer 501: no job reads campaign_delivery_outbox, so a campaign queued there would be reported as
 * scheduled and never reach anyone. DELETE cancels a campaign, and any delivery an earlier release queued for it.
 */
import { withApi, ApiError } from '@/lib/api/framework';
import { withRLSContext } from '@/lib/db/with-rls-context';
import { campaignDeliveryOutbox, campaigns } from '@/db/schema';
import { evaluateCampaignAudience } from '@/lib/communications/campaign-audience';
import { persistAtomicAudit } from '@/lib/audit/atomic-audit';
import { and, eq, inArray } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

export const GET = withApi(
  {
    auth: { required: true, minRole: 'steward' },
    openapi: { tags: ['Notifications'], summary: 'Preview a campaign\'s real-time consent/preference-evaluated audience' },
  },
  async ({ organizationId, userId, params }) => {
    if (!organizationId || !userId) throw ApiError.forbidden('Organization membership required');
    return withRLSContext({ organizationId, userId }, async (tx) => {
      const [campaign] = await tx
        .select({ id: campaigns.id, channel: campaigns.channel })
        .from(campaigns)
        .where(and(eq(campaigns.id, params.id), eq(campaigns.organizationId, organizationId)))
        .limit(1);
      if (!campaign) throw ApiError.notFound('Campaign not found');

      const evaluation = await evaluateCampaignAudience(tx, organizationId, campaign.channel);
      return {
        data: {
          preview: true,
          scheduled: false,
          totalCandidates: evaluation.totalCandidates,
          eligibleCount: evaluation.eligible.length,
          excludedCount: evaluation.excluded.length,
          excludedSample: evaluation.excluded.slice(0, 20),
        },
      };
    });
  },
);

/** No job delivers a campaign, so nothing is queued and no campaign is marked as scheduled. */
export const POST = withApi(
  {
    auth: { required: true, minRole: 'steward' },
    openapi: { tags: ['Notifications'], summary: 'Unavailable: no job delivers a scheduled campaign (501)' },
  },
  async () => {
    throw ApiError.capabilityUnavailable('Sending a campaign is not available. Nothing was scheduled and nothing was sent.');
  },
);

export const PATCH = POST;

export const DELETE = withApi(
  {
    auth: { required: true, minRole: 'steward' },
    openapi: { tags: ['Notifications'], summary: 'Cancel queued campaign deliveries' },
  },
  async ({ organizationId, userId, params }) => {
    if (!organizationId || !userId) throw ApiError.forbidden('Organization membership required');
    return withRLSContext({ organizationId, userId }, async (tx) => {
      const cancelled = await tx
        .update(campaignDeliveryOutbox)
        .set({ status: 'cancelled', cancelledAt: new Date(), updatedAt: new Date() })
        .where(and(
          eq(campaignDeliveryOutbox.organizationId, organizationId),
          eq(campaignDeliveryOutbox.campaignId, params.id),
          inArray(campaignDeliveryOutbox.status, ['queued', 'retry']),
        ))
        .returning({ id: campaignDeliveryOutbox.id });
      const [campaign] = await tx
        .update(campaigns)
        .set({ status: 'cancelled', updatedBy: userId, updatedAt: new Date() })
        .where(and(eq(campaigns.id, params.id), eq(campaigns.organizationId, organizationId)))
        .returning({ id: campaigns.id });
      if (!campaign) throw ApiError.notFound('Campaign not found');
      await persistAtomicAudit(tx, {
        organizationId,
        userId,
        action: 'communications.campaign.cancelled',
        resourceType: 'campaigns',
        resourceId: campaign.id,
        details: { cancelledDeliveries: cancelled.length },
      });
      return { data: { cancelled: cancelled.length } };
    });
  },
);
