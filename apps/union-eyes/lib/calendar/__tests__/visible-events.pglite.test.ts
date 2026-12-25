/** The list condition and the one-row rule are two forms of one decision: every combination a row can hold is answered the same way by both. */
import { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { afterAll, expect, it } from 'vitest';
import { calendarEvents, calendars } from '@/db/schema';
import { canSeeCalendarEvent } from '../event-visibility';
import { visibleCalendarEvents } from '../visible-events';

const ORG = '11111111-1111-4111-8111-111111111111', OTHER = '22222222-2222-4222-8222-222222222222';
const pg = new PGlite(), db = drizzle(pg);
afterAll(() => pg.close());

it('lists exactly the events that the rule for one event lets each person read, and none of another organization', async () => {
  await pg.exec(`CREATE TABLE calendars (id uuid PRIMARY KEY, organization_id uuid, owner_id text, is_personal boolean);
    CREATE TABLE calendar_events (id uuid PRIMARY KEY, calendar_id uuid, organization_id uuid, organizer_id text, is_private boolean, visibility text)`);
  const rows: { id: string; row: Parameters<typeof canSeeCalendarEvent>[0] }[] = [];
  for (const calendarIsPersonal of [true, false, null])
    for (const isPrivate of [true, false, null])
      for (const visibility of ['default', 'public', 'private', 'confidential', null])
        for (const organizerId of ['owner', 'colleague']) {
          const id = crypto.randomUUID(), calendar = crypto.randomUUID();
          await pg.query('INSERT INTO calendars VALUES ($1, $2, $3, $4)', [calendar, ORG, 'owner', calendarIsPersonal]);
          await pg.query('INSERT INTO calendar_events VALUES ($1, $2, $3, $4, $5, $6)', [id, calendar, ORG, organizerId, isPrivate, visibility]);
          rows.push({ id, row: { organizerId, isPrivate, visibility, calendarOwnerId: 'owner', calendarIsPersonal } });
        }
  const elsewhere = crypto.randomUUID();
  await pg.query('INSERT INTO calendars VALUES ($1, $2, $3, false)', [elsewhere, OTHER, 'owner']);
  await pg.query('INSERT INTO calendar_events VALUES ($1, $2, $3, $4, false, $5)', [crypto.randomUUID(), elsewhere, OTHER, 'owner', 'public']);

  for (const reader of ['owner', 'colleague', 'stranger']) {
    const listed = await db.select({ id: calendarEvents.id }).from(calendarEvents).innerJoin(calendars, eq(calendarEvents.calendarId, calendars.id)).where(visibleCalendarEvents(ORG, reader));
    expect(listed.map((event) => event.id).sort(), reader).toEqual(rows.filter(({ row }) => canSeeCalendarEvent(row, reader)).map(({ id }) => id).sort());
  }
});
