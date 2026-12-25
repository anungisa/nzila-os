/**
 * The organization's calendar events the caller may read, newest first.
 *
 * It lists the same table as /api/calendar/events, so it applies the same rule: a personal calendar and a private or confidential event
 * stay with their owner. It listed every event of the organization to any member before.
 */
import { desc, eq } from 'drizzle-orm';
import { crudRoutes } from '@/lib/api/crud-factory';
import { withApi, ApiError } from '@/lib/api/framework';
import { listPage } from '@/lib/api/list-page';
import { visibleCalendarEvents } from '@/lib/calendar/visible-events';
import { withRLSContext } from '@/lib/db/with-rls-context';
import { calendarEvents, calendars } from '@/db/schema';

export const dynamic = 'force-dynamic';

export const GET = withApi({
  auth: { required: true, minRole: 'member' },
  requireOrg: true,
  openapi: { tags: ['Scheduling'], summary: 'List the calendar events the caller may read' },
}, async ({ request, organizationId, userId }) => {
  if (!organizationId || !userId) throw ApiError.forbidden('Calendar identity required');
  const page = listPage(request, 100);
  return withRLSContext({ organizationId, userId }, async (tx) => {
    const rows = await tx.select({
      id: calendarEvents.id,
      calendarId: calendarEvents.calendarId,
      title: calendarEvents.title,
      location: calendarEvents.location,
      startTime: calendarEvents.startTime,
      endTime: calendarEvents.endTime,
      eventType: calendarEvents.eventType,
      organizerId: calendarEvents.organizerId,
    }).from(calendarEvents)
      .innerJoin(calendars, eq(calendarEvents.calendarId, calendars.id))
      .where(visibleCalendarEvents(organizationId, userId))
      .orderBy(desc(calendarEvents.startTime), desc(calendarEvents.id))
      .limit(page.limit + 1).offset(page.offset);
    return { data: rows.slice(0, page.limit), limit: page.limit, offset: page.offset, hasMore: rows.length > page.limit };
  });
});

const { POST } = crudRoutes({
  table: calendarEvents,
  pk: 'id',
  tags: ["Scheduling"],
  orgScoped: true,
  // No screen calls this route, and it has no check that the calendar named is the caller's organization's or not someone's personal
  // calendar, and no server-set organizer: it accepts no field. Events are created through /api/calendar/events.
  writableFields: [],
  writeRole: 'steward',
});
export { POST };
