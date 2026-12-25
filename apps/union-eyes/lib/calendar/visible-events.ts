/**
 * The calendar events a person may read in an organization, as a query condition: the same rule canSeeCalendarEvent applies to one row
 * (lib/calendar/event-visibility.ts). A personal calendar is its owner's, and a private or confidential event is its organizer's, whatever
 * the reader's role. The query must join `calendars` on the event's calendar.
 */
import { and, eq, isNull, notInArray, or } from 'drizzle-orm';
import { calendarEvents, calendars } from '@/db/schema';

export function visibleCalendarEvents(organizationId: string, userId: string) {
  return and(
    eq(calendarEvents.organizationId, organizationId),
    eq(calendars.organizationId, organizationId),
    or(eq(calendars.isPersonal, false), eq(calendars.ownerId, userId)),
    or(
      and(
        or(eq(calendarEvents.isPrivate, false), isNull(calendarEvents.isPrivate)),
        or(notInArray(calendarEvents.visibility, ['private', 'confidential']), isNull(calendarEvents.visibility)),
      ),
      eq(calendarEvents.organizerId, userId),
    ),
  );
}
