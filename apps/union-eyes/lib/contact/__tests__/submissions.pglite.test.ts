/** A public contact message after the visitor is thanked: read by staff, copied again when the copy failed, deleted at its retention date. */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ db: null as unknown as { transaction: (work: (tx: unknown) => Promise<unknown>) => Promise<unknown> }, configured: true, upsertContact: vi.fn(), createDeal: vi.fn(), open: 0 }))
vi.mock('@/lib/db/with-rls-context', () => ({
  withSystemContext: async (work: (tx: unknown) => Promise<unknown>) => { m.open += 1; try { return await m.db.transaction(work) } finally { m.open -= 1 } },
}))
vi.mock('@/lib/auth/canonical-bootstrap', () => ({ currentStateContextEnabled: () => false }))
vi.mock('@/lib/services/crm-service', () => ({ crmConfigured: () => m.configured, upsertContact: m.upsertContact, createDeal: m.createDeal }))
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

const { listContactMessages, settleContactMessages } = await import('../submissions')
const pg = new PGlite()
const migration = readFileSync(path.join(process.cwd(), 'db/migrations-platform/0045_contact_submissions.sql'), 'utf8')
const add = (name: string, columns: string, values: string) => pg.exec(`INSERT INTO contact_submissions (first_name, email${columns}) VALUES ('${name}', '${name}@example.test'${values})`)
const names = async () => (await pg.query<{ first_name: string }>('SELECT first_name FROM contact_submissions ORDER BY first_name')).rows.map((row) => row.first_name)
const status = async (name: string) => (await pg.query<{ crm_status: string; crm_contact_id: string | null; crm_deal_id: string | null }>('SELECT crm_status, crm_contact_id, crm_deal_id FROM contact_submissions WHERE first_name = $1', [name])).rows[0]

describe('public contact messages', () => {
  beforeAll(async () => {
    for (const statement of migration.split('--> statement-breakpoint')) await pg.exec(statement)
    await pg.exec(`CREATE SCHEMA audit_security; CREATE TABLE audit_security.audit_logs (audit_id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid, user_id text,
      action text, resource_type text, resource_id uuid, old_values jsonb, new_values jsonb, ip_address text, user_agent text, session_id uuid, correlation_id uuid, severity text,
      outcome text, error_message text, metadata jsonb, archived boolean DEFAULT false, archived_at timestamptz, archived_path text, created_at timestamptz DEFAULT now())`)
    m.db = drizzle(pg) as never
  })
  afterAll(() => pg.close())
  beforeEach(async () => {
    vi.clearAllMocks()
    m.configured = true
    m.upsertContact.mockResolvedValue('contact-1')
    m.createDeal.mockResolvedValue('deal-1')
    await pg.exec('DELETE FROM contact_submissions; DELETE FROM audit_security.audit_logs')
  })

  it('deletes a message at its retention date and keeps the others', async () => {
    m.configured = false
    await add('due', ', retain_until', ", now() - interval '1 minute'")
    await add('kept', '', '')
    expect(await settleContactMessages()).toEqual({ deleted: 1, retried: 0, recorded: 0, crm: 'not_configured' })
    expect(await names()).toEqual(['kept'])
    // The deletion is on record: how many and which, never whose.
    const records = (await pg.query<{ action: string; organization_id: string | null; metadata: Record<string, unknown> }>('SELECT action, organization_id, metadata FROM audit_security.audit_logs')).rows
    expect(records).toEqual([{ action: 'contact_message.retention_deleted', organization_id: null, metadata: { actor: 'system:contact-messages', retentionDateReached: true, count: 1, messageIds: [expect.any(String)] } }])
    await settleContactMessages()
    expect((await pg.query('SELECT 1 FROM audit_security.audit_logs')).rows).toHaveLength(1)
    expect(m.upsertContact).not.toHaveBeenCalled()
  })

  it('keeps the message when its deletion cannot be recorded', async () => {
    await add('due', ', retain_until', ", now() - interval '1 minute'")
    await pg.exec('ALTER TABLE audit_security.audit_logs RENAME TO audit_logs_away')
    await expect(settleContactMessages()).rejects.toThrow()
    await pg.exec('ALTER TABLE audit_security.audit_logs_away RENAME TO audit_logs')
    expect(await names()).toEqual(['due'])
  })

  it('copies again only what failed, is neither fresh nor a month old, and never inside a transaction', async () => {
    const during: number[] = []
    m.upsertContact.mockImplementation(async () => { during.push(m.open); return 'contact-1' })
    await add('failed', ', crm_status, received_at', ", 'failed', now() - interval '1 hour'")
    await add('recorded', ', crm_status, received_at', ", 'recorded', now() - interval '1 hour'")
    await add('fresh', ', received_at', ', now()')
    await add('old', ', crm_status, received_at', ", 'failed', now() - interval '31 days'")
    expect(await settleContactMessages()).toEqual({ deleted: 0, retried: 1, recorded: 1, crm: 'configured' })
    expect(await status('failed')).toEqual({ crm_status: 'recorded', crm_contact_id: 'contact-1', crm_deal_id: 'deal-1' })
    expect(await status('fresh')).toMatchObject({ crm_status: 'pending' })
    expect(during).toEqual([0])
  })

  it('does not create the contact a second time when only the deal was missing, and leaves a copy that fails again failed', async () => {
    await add('half', ', crm_status, crm_contact_id, received_at', ", 'failed', 'contact-9', now() - interval '1 hour'")
    m.createDeal.mockResolvedValue(null)
    expect(await settleContactMessages()).toMatchObject({ retried: 1, recorded: 0 })
    expect(await status('half')).toEqual({ crm_status: 'failed', crm_contact_id: 'contact-9', crm_deal_id: null })
    expect(m.upsertContact).not.toHaveBeenCalled()
    expect(m.createDeal).toHaveBeenCalledWith(expect.objectContaining({ contactId: 'contact-9' }))
  })

  it('lists newest first and pages without losing a message received at the same instant', async () => {
    for (const name of ['a', 'b', 'c']) await add(name, ', received_at', ", '2026-12-01T10:00:00Z'")
    await add('newest', ', received_at', ", '2026-12-02T10:00:00Z'")
    const seen: string[] = []
    let before: { receivedAt: Date; id: string } | undefined
    for (;;) {
      const page = await listContactMessages({ limit: 2, before })
      seen.push(...page.messages.map((message) => message.firstName))
      if (!page.more) break
      before = page.messages.at(-1)
    }
    expect(seen[0]).toBe('newest')
    expect([...seen].sort()).toEqual(['a', 'b', 'c', 'newest'])
  })
})
