/**
 * CRUD collection route for donationCampaigns
 */
import { crudRoutes } from '@/lib/api/crud-factory';
import { containedStorageHandlers } from '@/lib/reality/contained-storage';
import { donationCampaigns } from '@/db/schema';

export const dynamic = 'force-dynamic';

const factory = crudRoutes({
  table: donationCampaigns,
  pk: 'id',
  tags: ["Billing"],
  orgScoped: true,
  readRole: 'member',
  writeRole: 'steward',
  // The amount raised, the status and the payment-provider identifiers come from recorded donations and the provider, never from a steward's body.
  writableFields: ['title', 'slug', 'description', 'campaignType', 'goalAmount', 'currency', 'startDate', 'endDate', 'allowRecurring', 'suggestedAmounts', 'thankYouMessage'],
});
// The current source grants no application role authority over donation_campaigns: a canonical deployment answers 501 before any statement.
const { GET, POST } = containedStorageHandlers('donation_campaigns', { GET: factory.GET, POST: factory.POST });
export { GET, POST };
