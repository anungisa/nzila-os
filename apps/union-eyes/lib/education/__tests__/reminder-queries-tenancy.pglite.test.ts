/**
 * The education reminder sweep's tenancy under its real queries (UEQ-SEC-01, system sweeps).
 *
 * The cron job reads every organization at once by SYSTEM authority, so the queries are the only tenant boundary. They are run
 * here as written against two organizations sharing one person, with rows deliberately wired across organizations: a member is
 * reminded only of a course and session of the organization they registered in, at that organization's address for them, under
 * that organization's preferences; another organization's delivery marker never suppresses a reminder.
 */
import { PGlite } from '@electric-sql/pglite'
import { PgDialect } from 'drizzle-orm/pg-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { expiryWarningQuery, sessionReminderQuery } from '../reminder-queries'

const dialect = new PgDialect()
const A = '00000000-0000-4000-8000-00000000000a'
const B = '00000000-0000-4000-8000-00000000000b'
const PERSON = 'user-shared'

describe('education reminder queries across organizations', () => {
  let db: PGlite
  const run = async (query: typeof sessionReminderQuery) => (await db.query<Record<string, unknown>>(dialect.sqlToQuery(query).sql)).rows

  beforeAll(async () => {
    db = new PGlite()
    await db.exec(`
      CREATE TABLE organization_members (user_id text, organization_id uuid, email text, name text, status text);
      CREATE TABLE communication_preferences (user_id text, organization_id uuid, email_enabled boolean, training_reminders boolean);
      CREATE TABLE training_courses (id uuid PRIMARY KEY, organization_id uuid, course_name text, duration_hours numeric);
      CREATE TABLE course_sessions (id uuid PRIMARY KEY, organization_id uuid, start_date date, session_times text, venue_name text,
        virtual_meeting_url text, lead_instructor_name text, session_status text);
      CREATE TABLE course_registrations (id uuid PRIMARY KEY, organization_id uuid, member_id text, course_id uuid, session_id uuid, registration_status text);
      CREATE TABLE member_certifications (id uuid PRIMARY KEY, organization_id uuid, member_id text, certification_name text, certification_number text,
        expiry_date date, certification_status text, revoked boolean);
      CREATE TABLE in_app_notifications (organization_id uuid, user_id text, data jsonb);
      INSERT INTO organization_members VALUES ('${PERSON}', '${A}', 'person@a.example', 'Pat', 'active'), ('${PERSON}', '${B}', 'person@b.example', 'Pat', 'active');
      -- The person turned training reminders off in B only.
      INSERT INTO communication_preferences VALUES ('${PERSON}', '${B}', true, false);
      INSERT INTO training_courses VALUES ('10000000-0000-4000-8000-00000000000a', '${A}', 'Course of A', 3), ('10000000-0000-4000-8000-00000000000b', '${B}', 'Course of B', 3);
      INSERT INTO course_sessions VALUES
        ('20000000-0000-4000-8000-00000000000a', '${A}', CURRENT_DATE + 3, '9-12', 'Hall A', NULL, 'Instructor A', 'scheduled'),
        ('20000000-0000-4000-8000-00000000000b', '${B}', CURRENT_DATE + 3, '9-12', 'Hall B', NULL, 'Instructor B', 'scheduled');
      INSERT INTO course_registrations VALUES
        -- A's own registration: reminded, at A's address.
        ('30000000-0000-4000-8000-000000000001', '${A}', '${PERSON}', '10000000-0000-4000-8000-00000000000a', '20000000-0000-4000-8000-00000000000a', 'registered'),
        -- Wired across organizations: an A registration naming B's course and session. Never reminded.
        ('30000000-0000-4000-8000-000000000002', '${A}', '${PERSON}', '10000000-0000-4000-8000-00000000000b', '20000000-0000-4000-8000-00000000000b', 'registered'),
        -- B's own registration: B's preference turns it off.
        ('30000000-0000-4000-8000-000000000003', '${B}', '${PERSON}', '10000000-0000-4000-8000-00000000000b', '20000000-0000-4000-8000-00000000000b', 'registered');
      INSERT INTO member_certifications VALUES
        ('40000000-0000-4000-8000-000000000001', '${A}', '${PERSON}', 'First aid', 'FA-1', CURRENT_DATE + 30, 'active', false),
        ('40000000-0000-4000-8000-000000000002', '${B}', '${PERSON}', 'First aid', 'FA-2', CURRENT_DATE + 30, 'active', false);
      -- B already delivered a marker carrying A's dedupe key: it must not suppress A's reminder.
      INSERT INTO in_app_notifications VALUES ('${B}', '${PERSON}', jsonb_build_object('dedupeKey', 'education:session:30000000-0000-4000-8000-000000000001:3'));
    `)
  })

  afterAll(async () => {
    await db?.close()
  })

  it('reminds a member only of their own organization\'s course and session, at that organization\'s address', async () => {
    const rows = await run(sessionReminderQuery)
    expect(rows.map((row) => [row.organization_id, row.reminder_source_id, row.email, row.course_name])).toEqual([
      [A, '30000000-0000-4000-8000-000000000001', 'person@a.example', 'Course of A'],
    ])
  })

  it('honours each organization\'s own preference and delivery marker, never another\'s', async () => {
    await db.exec(`INSERT INTO in_app_notifications VALUES ('${A}', '${PERSON}', jsonb_build_object('dedupeKey', 'education:session:30000000-0000-4000-8000-000000000001:3'))`)
    expect(await run(sessionReminderQuery)).toEqual([])
    const warnings = await run(expiryWarningQuery)
    expect(warnings.map((row) => [row.organization_id, row.email, row.certification_number])).toEqual([[A, 'person@a.example', 'FA-1']])
  })
})
