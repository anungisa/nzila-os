/**
 * CRUD collection route for notification preferences
 */
import { crudRoutes } from '@/lib/api/crud-factory';
import { userNotificationPreferences } from '@/db/schema';

export const dynamic = 'force-dynamic';

const { GET } = crudRoutes({
  table: userNotificationPreferences,
  pk: 'id',
  tags: ['Communications'],
  orgScoped: true,
  readRole: 'member',
  // Deprecated (canonical: /api/notifications/preferences, which is the only writer). A row created here would name no person, so this
  // route offers no POST.
});
export { GET };
