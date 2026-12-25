/**
 * CRUD collection route for duesTransactions
 */
import { crudRoutes } from '@/lib/api/crud-factory';
import { containedStorageHandlers } from '@/lib/reality/contained-storage';
import { duesTransactions } from '@/db/schema';

export const dynamic = 'force-dynamic';

const factory = crudRoutes({
  table: duesTransactions,
  pk: 'id',
  tags: ["Billing"],
  orgScoped: true,
  entitlement: 'financial_intelligence_suite',
  readRole: 'member',
  writeRole: 'steward',
});
// The current source grants no application role authority over dues_transactions: a canonical deployment answers 501 before any statement.
const { GET, POST } = containedStorageHandlers('dues_transactions', { GET: factory.GET, POST: factory.POST });
export { GET, POST };
