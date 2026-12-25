/**
 * The verbs that served features need on their tables, as the real roles with FORCE row-level security.
 *
 * Each of these was missing, so the feature always failed with a database permission error: removing a push or mobile device, finishing a
 * survey, changing a training programme, recording a compliance alert or an employer report, deciding a pension claim, and deleting contact
 * messages whose period has passed. scripts/runtime/storage-grant-census.ts finds a missing verb from the source; this proves the verb and
 * its policy on the database: the organization's own row changes, another organization's row does not, and no wider verb came with it.
 *
 * Skipped unless UE_AUTHORITY_COMBINED_URL points at an ADMIN connection to a disposable, fully bootstrapped database.
 */
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import type pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { insertOrganization } from './page-reads-seed'

const URL = process.env.UE_AUTHORITY_COMBINED_URL

vi.mock('@/db/db', async () => ({ db: (await import('./native-savepoint-harness')).ambientDb }))
vi.mock('@/db', async () => ({ db: (await import('./native-savepoint-harness')).ambientDb }))
vi.mock('@/lib/db/with-rls-context', async () => (await import('./native-savepoint-harness')).contextModule)

const { savepointHarness, RUNTIME_ROLE } = await import('./native-savepoint-harness')

type Verb = 'INSERT' | 'UPDATE' | 'DELETE'
interface Case {
  table: string
  feature: string
  verbs: Verb[]
  /** Values of the columns that have no default. `$employer` is an employer of the row's organization. */
  values: Record<string, unknown>
  owner?: string
  /** The change the feature makes. */
  change?: string
}

const CASES: readonly Case[] = [
  { table: 'push_devices', feature: 'a person removes a push device', verbs: ['UPDATE', 'DELETE'], change: "device_name = 'changed'",
    values: { profile_id: 'someone', device_token: '$unique', platform: 'ios' } },
  { table: 'mobile_devices', feature: 'a person removes a mobile device', verbs: ['UPDATE', 'DELETE'], change: "platform = 'android'",
    values: { user_id: 'someone', device_token: '$unique', device_id: '$unique', platform: 'ios' } },
  { table: 'survey_responses', feature: 'a respondent finishes a survey', verbs: ['UPDATE'], change: "status = 'completed'",
    values: { survey_id: '$survey', questionnaire_version_id: '$questionnaire' } },
  { table: 'training_programs', feature: 'an administrator changes a programme', verbs: ['UPDATE'], change: "program_name = 'changed'",
    values: { program_name: 'Synthetic programme' } },
  { table: 'compliance_alerts', feature: 'an evaluation records an alert', verbs: ['INSERT', 'UPDATE'], owner: 'org_id', change: "source_revision = '2'",
    values: { employer_id: '$employer', alert_type: '$enum', severity: '$enum', source_event_type: 'synthetic', source_event_id: '$uuid', source_revision: '1', evaluator_version: '1' } },
  { table: 'employer_reports', feature: 'an evaluation records a report', verbs: ['INSERT'], owner: '$employer',
    values: { employer_id: '$employer', report_type: '$enum', data_json: '{}', source_event_type: 'synthetic', source_event_id: '$uuid', source_revision: '1', evaluator_version: '1', evaluation_status: '$check' } },
  { table: 'pension_benefit_claims', feature: 'an officer decides a pension claim', verbs: ['UPDATE'], change: "member_name = 'changed'",
    values: { member_id: '$uuid', member_name: 'Synthetic member', claim_type: 'retirement', amount: '1.00' } },
]
/** What each runtime role holds on the tables above: the verbs a feature uses and no more. */
const HELD: Readonly<Record<string, string>> = {
  push_devices: 'DELETE,INSERT,SELECT,UPDATE', mobile_devices: 'DELETE,INSERT,SELECT,UPDATE', survey_responses: 'INSERT,SELECT,UPDATE',
  training_programs: 'INSERT,SELECT,UPDATE', compliance_alerts: 'INSERT,SELECT,UPDATE', employer_reports: 'INSERT,SELECT', pension_benefit_claims: 'INSERT,SELECT,UPDATE',
}

describe.skipIf(!URL)('the verbs that served features need', () => {
  const tag = `sv${randomUUID().slice(0, 8)}`
  const ORG = randomUUID()
  const FOREIGN = randomUUID()
  const ACTOR = `actor-${tag}`
  const employers = new Map<string, string>()
  const surveys = new Map<string, { survey: string; questionnaire: string }>()
  let admin: pg.Client
  const rows = async (query: string, params: unknown[] = []) => (await admin.query(query, params)).rows as Record<string, unknown>[]
  const asRuntime = <T>(work: (tx: { execute: (query: never) => Promise<unknown> }) => Promise<T>) =>
    savepointHarness.context(RUNTIME_ROLE, ORG, ACTOR, work as never) as Promise<T>

  /** The insert statement of one row, its placeholders filled from the table's own types. */
  async function insertOf(entry: Case, organizationId: string, id: string): Promise<string> {
    const columns: Record<string, unknown> = { id, ...entry.values }
    if (entry.owner !== '$employer') columns[entry.owner ?? 'organization_id'] = organizationId
    for (const [column, value] of Object.entries(columns)) {
      if (value === '$unique') columns[column] = `${tag}-${randomUUID()}`
      if (value === '$uuid') columns[column] = randomUUID()
      if (value === '$employer') columns[column] = employers.get(organizationId)
      if (value === '$survey' || value === '$questionnaire') columns[column] = surveys.get(organizationId)![value === '$survey' ? 'survey' : 'questionnaire']
      if (value === '$enum') {
        const [label] = await rows(`SELECT e.enumlabel FROM pg_attribute a JOIN pg_enum e ON e.enumtypid = a.atttypid
          WHERE a.attrelid = to_regclass($1) AND a.attname = $2 ORDER BY e.enumsortorder LIMIT 1`, [`public.${entry.table}`, column])
        columns[column] = label!.enumlabel
      }
      if (value === '$check') {
        const [check] = await rows(`SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid = to_regclass($1) AND contype = 'c' AND pg_get_constraintdef(oid) LIKE $2`,
          [`public.${entry.table}`, `%${column}%`])
        columns[column] = /'([^']+)'/.exec(String(check?.definition ?? "'recorded'"))![1]
      }
    }
    const names = Object.keys(columns)
    return `INSERT INTO public.${entry.table} (${names.map((name) => `"${name}"`).join(', ')}) VALUES (${names.map((name) => `'${String(columns[name]).replace(/'/g, "''")}'`).join(', ')})`
  }
  /** A row the operator writes, its references to other tables left out: they are not what is proved here. */
  async function seed(entry: Case, organizationId: string): Promise<string> {
    const id = randomUUID()
    await admin.query('BEGIN')
    await admin.query('SET LOCAL session_replication_role = replica')
    await admin.query(await insertOf(entry, organizationId, id))
    await admin.query('COMMIT')
    return id
  }
  const count = async (table: string, id: string) => Number((await rows(`SELECT count(*) AS n FROM public.${table} WHERE id = $1`, [id]))[0]!.n)

  beforeAll(async () => {
    admin = await savepointHarness.start(URL!)
    for (const id of [ORG, FOREIGN]) {
      await insertOrganization(admin, tag, { id })
      const employer = randomUUID()
      employers.set(id, employer)
      const needed = await rows(`SELECT column_name AS name, data_type AS type FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'employers' AND is_nullable = 'NO' AND column_default IS NULL AND column_name NOT IN ('id', 'organization_id')`)
      await admin.query('BEGIN')
      await admin.query('SET LOCAL session_replication_role = replica')
      await admin.query(`INSERT INTO employers (id, organization_id${needed.map((column) => `, "${column.name}"`).join('')})
        VALUES ('${employer}', '${id}'${needed.map((column) => (/char|text/.test(String(column.type)) ? `, 'Synthetic ${tag}'` : ', now()')).join('')})`)
      // A change to a response needs the survey and the questionnaire it names to exist: the policy looks them up.
      const asked = { survey: randomUUID(), questionnaire: randomUUID() }
      surveys.set(id, asked)
      await admin.query(`INSERT INTO surveys (id, organization_id, title) VALUES ($1, $2, $3)`, [asked.survey, id, `Synthetic ${tag}`])
      await admin.query(`INSERT INTO survey_questionnaire_versions (id, organization_id, survey_id, version, content_digest, questions) VALUES ($1, $2, $3, 1, $4, '[]')`,
        [asked.questionnaire, id, asked.survey, '0'.repeat(64)])
      await admin.query('COMMIT')
    }
    await savepointHarness.declare(ACTOR, ORG, 'admin')
  }, 120_000)
  afterAll(async () => {
    // The scheduled job below runs on the application's own system connection, which must be closed before the database goes.
    await (await import('../system-db')).closeSystemClient()
    await savepointHarness.stop()
  })

  it.each(CASES.map((entry) => [entry.feature, entry] as const))('%s, on the organization’s own row only', async (_feature, entry) => {
    if (entry.verbs.includes('INSERT')) {
      const id = randomUUID()
      const own = await insertOf(entry, ORG, id)
      await asRuntime((tx) => tx.execute(sql.raw(own) as never))
      expect(await count(entry.table, id)).toBe(1)
      const foreign = randomUUID()
      const statement = await insertOf(entry, FOREIGN, foreign)
      await expect(asRuntime((tx) => tx.execute(sql.raw(statement) as never))).rejects.toThrow()
      expect(await count(entry.table, foreign)).toBe(0)
    }
    const own = await seed(entry, ORG)
    const foreign = await seed(entry, FOREIGN)
    if (entry.verbs.includes('UPDATE')) {
      const changed = await asRuntime((tx) => tx.execute(sql.raw(`UPDATE public.${entry.table} SET ${entry.change} WHERE id IN ('${own}', '${foreign}') RETURNING id::text`) as never)) as { id: string }[]
      expect(changed.map((row) => row.id)).toEqual([own])
    }
    if (entry.verbs.includes('DELETE')) {
      const removed = await asRuntime((tx) => tx.execute(sql.raw(`DELETE FROM public.${entry.table} WHERE id IN ('${own}', '${foreign}') RETURNING id::text`) as never)) as { id: string }[]
      expect(removed.map((row) => row.id)).toEqual([own])
      expect(await count(entry.table, own)).toBe(0)
    }
    expect(await count(entry.table, foreign)).toBe(1)
  })

  it('gives the runtime role those verbs and no others', async () => {
    const held = await rows(`SELECT table_name AS name, string_agg(privilege_type, ',' ORDER BY privilege_type) AS verbs FROM information_schema.role_table_grants
      WHERE table_schema = 'public' AND grantee = $1 AND table_name = ANY ($2) GROUP BY 1`, [RUNTIME_ROLE, Object.keys(HELD)])
    expect(Object.fromEntries(held.map((row) => [row.name, row.verbs]))).toEqual(HELD)
  })

  it('lets the scheduled job delete a contact message, and no tenant session read or delete one', async () => {
    const id = randomUUID()
    await admin.query(`INSERT INTO contact_submissions (id, first_name, email, retain_until) VALUES ($1, 'Synthetic', $2, now() - interval '1 day')`, [id, `${tag}@example.test`])
    for (const statement of [`SELECT 1 FROM contact_submissions`, `DELETE FROM contact_submissions WHERE id = '${id}'`]) {
      const refused = await asRuntime((tx) => tx.execute(sql.raw(statement) as never)).then(() => null, (error: unknown) => String((error as { cause?: unknown }).cause ?? error))
      expect(refused, statement).toMatch(/permission denied/)
    }
    // The job itself, with the record of what it deleted in the platform's own part of the ledger.
    const { settleContactMessages } = await import('@/lib/contact/submissions')
    expect((await settleContactMessages()).deleted).toBeGreaterThanOrEqual(1)
    const { rows: left } = await admin.query(`SELECT 1 FROM contact_submissions WHERE id = $1`, [id])
    expect(left).toEqual([])
    const { rows: [record] } = await admin.query(`SELECT organization_id, user_id, details FROM audit_logs WHERE action = 'contact_message.retention_deleted' AND details->'messageIds' ? $1`, [id])
    expect(record).toMatchObject({ organization_id: null, user_id: null, details: { actor: 'system:contact-messages', retentionDateReached: true } })
    expect(JSON.stringify(record)).not.toContain(tag)
  })
})
