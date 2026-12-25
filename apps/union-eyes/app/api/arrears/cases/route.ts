/**
 * CRUD collection route for perCapitaRemittances
 */
import { crudRoutes } from '@/lib/api/crud-factory';
import { containedStorageHandlers } from '@/lib/reality/contained-storage';
import { perCapitaRemittances } from '@/db/schema';

export const dynamic = 'force-dynamic';

const factory = crudRoutes({
  table: perCapitaRemittances,
  pk: 'id',
  tags: ["Billing"],
  orgScoped: true,
  readRole: 'member',
  writeRole: 'steward',
});
// The current source grants no application role authority over per_capita_remittances: a canonical deployment answers 501 before any statement.
const { GET, POST } = containedStorageHandlers('per_capita_remittances', { GET: factory.GET, POST: factory.POST });
export { GET, POST };
