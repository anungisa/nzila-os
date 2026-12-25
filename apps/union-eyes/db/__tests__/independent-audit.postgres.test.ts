/**
 * Audit records that must outlive their request, on real PostgreSQL (UEQ-SEC-05; lib/audit/independent-audit.ts).
 *
 * The request is one runtime-role transaction in a verified business session, bound the way withRLSContext binds it; the record is written
 * by the real system connection. The organization's audit chain is a real advisory lock here, so what an in-process test can only assume is
 * measured: the record is committed while the request is still open, a refusal outlives the rollback it causes, both extend one unbroken
 * chain, and a request that already holds the chain is told so at once instead of waiting for itself.
 *
 * Skipped unless UE_AUTHORITY_COMBINED_URL points at an ADMIN connection to a disposable, fully bootstrapped database.
 */
import { randomUUID } from 'node:crypto'
import pg from 'pg'
import postgres from 'postgres'
import { drizzle } from 'drizzle-orm/postgres-js'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { serializeRawDates } from '@/db/driver-dates'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { installNativeBusinessContext, nativeActionUrl, withNativeCanonicalActor } from '../../scripts/runtime/native-canonical-fixture'
import { seedDeclaredCanonicalActor } from './native-declared-actor'

const URL = process.env.UE_AUTHORITY_COMBINED_URL

vi.mock('@/db/db', () => ({ db: {} }))

const audit = URL ? await import('@/lib/audit/independent-audit') : null

describe.skipIf(!URL)('audit records that outlive the request that causes them', () => {
  const ORG = randomUUID()
  const OTHER = randomUUID()
  const ACTOR = `independent-audit-${randomUUID().slice(0, 8)}`
  let admin: pg.Client
  let client: ReturnType<typeof postgres>
  let request: <T>(work: (tx: RLSTx) => Promise<T>) => Promise<T>

  const entry = (action: string) => ({ organizationId: ORG, userId: ACTOR, action, resourceType: 'job_classifications', resourceId: randomUUID(), details: { probe: true } })
  const recorded = async (action: string) => (await admin.query(`SELECT user_id, details->>'outcome' AS outcome FROM public.audit_logs WHERE organization_id=$1 AND action=$2`, [ORG, action])).rows
  /** An audited change: the row and its record in the request's own transaction, which then holds the chain. */
  const change = async (tx: RLSTx, code: string) => {
    const { persistAtomicAudit } = await import('@/lib/audit/atomic-audit')
    await tx.execute(sql`INSERT INTO job_classifications (organization_id, job_code, job_title, created_by) VALUES (${ORG}::uuid, ${code}, 'Audit probe', ${ACTOR})`)
    await persistAtomicAudit(tx, entry(`probe.${code}`))
  }
  const changes = async (code: string) => (await admin.query('SELECT 1 FROM job_classifications WHERE organization_id=$1 AND job_code=$2', [ORG, code])).rowCount

  beforeAll(async () => {
    const { tenantContextStorage } = await import('@/db/tenant-context-storage')
    const { settlingTransaction } = await import('@/lib/db/after-transaction')
    admin = new pg.Client({ connectionString: URL })
    await admin.connect()
    client = postgres(nativeActionUrl('union_eyes_runtime'), { max: 3, onnotice: () => undefined })
    serializeRawDates(client)
    const db = drizzle(client)
    request = (work) => settlingTransaction(() => withNativeCanonicalActor(ACTOR, ORG, (binding) => db.transaction(async (tx) => {
      await tx.execute(sql.raw('SET LOCAL search_path=pg_catalog,public,pg_temp'))
      await tx.execute(sql.raw('SET LOCAL ROLE union_eyes_runtime'))
      await installNativeBusinessContext((statement) => tx.execute(statement), binding)
      return tenantContextStorage.run(tx as never, () => work(tx as unknown as RLSTx))
    })))
    for (const id of [ORG, OTHER]) {
      await admin.query(`INSERT INTO organizations (id, name, slug, organization_type, hierarchy_path, hierarchy_level, sectors, clc_affiliated, member_count, active_member_count, settings, features_enabled, status, created_at, updated_at, remittance_day)
        VALUES ($1,$2,$2,'local','{}',0,'{}',false,0,0,'{}','{}','active',now(),now(),1)`, [id, `independent-audit-${id.slice(0, 8)}`])
    }
    await seedDeclaredCanonicalActor(admin, ACTOR, ORG, 'admin')
  }, 120_000)

  afterAll(async () => {
    await client?.end({ timeout: 5 }).catch(() => undefined)
    await admin?.end().catch(() => undefined)
  })

  it('commits an intent before the request goes on, and keeps it when the request rolls back', async () => {
    await expect(request(async (tx) => {
      await audit!.persistIndependentAudit(entry('probe.intent'))
      expect(await recorded('probe.intent'), 'visible to everyone while the request is still open').toEqual([{ user_id: ACTOR, outcome: null }])
      await change(tx, 'after-intent')
      throw new Error('later step failed')
    })).rejects.toThrow('later step failed')
    expect(await changes('after-intent')).toBe(0)
    expect(await recorded('probe.after-intent')).toEqual([])
    expect(await recorded('probe.intent')).toHaveLength(1)
  })

  it('says at once that the request holds the chain, and only for the organization it holds', async () => {
    const started = Date.now()
    await expect(request(async (tx) => {
      expect(await audit!.requestHoldsAuditChain(ORG)).toBe(false)
      await change(tx, 'before-intent')
      expect(await audit!.requestHoldsAuditChain(ORG)).toBe(true)
      expect(await audit!.requestHoldsAuditChain(OTHER)).toBe(false)
      await audit!.persistIndependentAudit(entry('probe.late_intent'))
    })).rejects.toThrow('AUDIT_RECORD_CANNOT_PRECEDE_AN_UNCOMMITTED_CHANGE')
    expect(Date.now() - started, 'it did not wait for itself').toBeLessThan(4_000)
    expect(await changes('before-intent')).toBe(0)
    expect(await recorded('probe.late_intent')).toEqual([])
  })

  it('keeps a refusal whose request had already written an audited change, and undoes the change', async () => {
    await expect(request(async (tx) => {
      await change(tx, 'refused-change')
      await audit!.persistRefusalAudit(entry('probe.refused'))
      throw new Error('not permitted')
    })).rejects.toThrow('not permitted')
    expect(await changes('refused-change')).toBe(0)
    expect(await recorded('probe.refused')).toEqual([{ user_id: ACTOR, outcome: 'failure' }])
  })

  it('leaves one unbroken chain for the organization, whichever connection wrote the record', async () => {
    await request((tx) => change(tx, 'kept-change'))
    const { rows } = await admin.query<{ content_hash: string; previous_hash: string | null }>(
      'SELECT content_hash, previous_hash FROM public.audit_logs WHERE organization_id=$1', [ORG])
    expect(rows).toHaveLength(3)
    // From the one record without a predecessor, each record is the predecessor of exactly one other.
    const next = new Map(rows.map((row) => [row.previous_hash, row.content_hash]))
    expect(next.size).toBe(rows.length)
    let length = 0
    for (let at = next.get(null); at; at = next.get(at)) length += 1
    expect(length).toBe(rows.length)
  })
})
