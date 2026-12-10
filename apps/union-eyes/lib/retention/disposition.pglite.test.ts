import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { runRetention } from './disposition'
import { expireRetainedInboundPayloads } from '@/lib/integrations/inbound/inbound-source-admin'
import { expireRetainedImportSources } from '@/lib/ingestion/reconciliation'

const audit = vi.hoisted(() => vi.fn())
const ambient = vi.hoisted(() => ({ execute: vi.fn() }))
vi.mock('@/lib/audit/atomic-audit', () => ({ persistAtomicAudit: audit }))
vi.mock('@/db/db', () => ({ db: ambient }))
vi.mock('@/lib/encryption', () => ({ encryptionService: {} }))

const organizationId = '11111111-1111-4111-8111-111111111111'
const sourceId = '22222222-2222-4222-8222-222222222222'
const actor = { organizationId, userId: 'retention-operator' }
let pg: PGlite

beforeAll(async () => {
  pg = new PGlite()
  await pg.exec(`
    CREATE TABLE ue_governance_instrument_versions (organization_id uuid, instrument_kind text, instrument_key text, version int, content jsonb, approved_at timestamptz);
    CREATE TABLE ue_legal_holds (organization_id uuid, data_classes text[], resource_ids uuid[], released_at timestamptz);
    CREATE TABLE ue_ingestion_reconciliation_items (id uuid PRIMARY KEY, organization_id uuid, batch_id uuid, state text,
      resolved_at timestamptz, source_ciphertext text, source_expired_at timestamptz, source_expired_by text);
    CREATE TABLE ue_integration_inbound_deliveries (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid, source_id uuid, status text,
      executed_at timestamptz, payload jsonb, payload_expired_at timestamptz, payload_expired_by text);
    CREATE TABLE ue_integration_sources (id uuid PRIMARY KEY, organization_id uuid, source_key text);
    CREATE TABLE ue_retention_dispositions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid, data_class text,
      policy_source text, retain_days int, eligible int, disposed int, held int, run_by text);
  `)
  await pg.query(`
    INSERT INTO ue_integration_inbound_deliveries (organization_id, source_id, status, executed_at, payload)
    VALUES ($1, $2, 'executed', now() - '300 days'::interval, '{"synthetic":"held"}'),
           ($1, gen_random_uuid(), 'executed', now() - '300 days'::interval, '{"synthetic":"due"}'),
           ($1, gen_random_uuid(), 'executed', now() - '2 days'::interval, '{"synthetic":"young"}'),
           (gen_random_uuid(), gen_random_uuid(), 'executed', now() - '300 days'::interval, '{"synthetic":"foreign"}')
  `, [organizationId, sourceId])
  await pg.query(`INSERT INTO ue_legal_holds VALUES ($1, ARRAY['inbound_payload'], ARRAY[$2::uuid], null)`, [organizationId, sourceId])
}, 30_000)

afterAll(async () => { await pg?.close() })

it('receipts the same held and expired records atomically and never re-expires the settled record', async () => {
  const run = () => drizzle(pg).transaction((tx) => runRetention(tx as unknown as RLSTx, actor))
  const dispositionRows = () => pg.query(`SELECT COUNT(*)::int AS count FROM ue_retention_dispositions WHERE organization_id = $1`, [organizationId])
  const expiredRows = () => pg.query(`SELECT COUNT(*)::int AS count FROM ue_integration_inbound_deliveries WHERE organization_id = $1 AND payload_expired_at IS NOT NULL`, [organizationId])
  audit.mockRejectedValueOnce(new Error('Controlled audit failure'))
  await expect(run()).rejects.toThrow('Controlled audit failure')
  expect((await dispositionRows()).rows).toEqual([{ count: 0 }])
  expect((await expiredRows()).rows).toEqual([{ count: 0 }])

  expect((await run()).receipts).toContainEqual(expect.objectContaining({ dataClass: 'inbound_payload', eligible: 2, held: 1, disposed: 1 }))
  expect((await expiredRows()).rows).toEqual([{ count: 1 }])
  expect((await pg.query(`SELECT payload FROM ue_integration_inbound_deliveries WHERE source_id = $1`, [sourceId])).rows)
    .toEqual([{ payload: { synthetic: 'held' } }])
  expect((await run()).receipts).toContainEqual(expect.objectContaining({ dataClass: 'inbound_payload', eligible: 1, held: 1, disposed: 0 }))
  expect((await expiredRows()).rows).toEqual([{ count: 1 }])
})

it('receipts the adopted period on per-source expiry and preserves rows that are held or not yet due', async () => {
  const org = '33333333-3333-4333-8333-333333333333'
  const source = '44444444-4444-4444-8444-444444444444'
  const batch = '55555555-5555-4555-8555-555555555555'
  await pg.query(`INSERT INTO ue_governance_instrument_versions VALUES ($1, 'policy', 'retention', 1,
    '{"schema":"ue.retention.v1","classes":{"inbound_payload":{"retainDays":400},"import_held_source":{"retainDays":400}}}', now())`, [org])
  await pg.query(`INSERT INTO ue_integration_sources VALUES ($1, $2, 'controlled-source')`, [source, org])
  await pg.query(`INSERT INTO ue_integration_inbound_deliveries (organization_id, source_id, status, executed_at, payload)
    VALUES ($1, $2, 'executed', now() - '300 days'::interval, '{"age":300}'),
           ($1, $2, 'executed', now() - '500 days'::interval, '{"age":500}')`, [org, source])
  await pg.query(`INSERT INTO ue_ingestion_reconciliation_items (id, organization_id, batch_id, state, resolved_at, source_ciphertext)
    VALUES (gen_random_uuid(), $1, $2, 'resolved', now() - '300 days'::interval, 'synthetic-young'),
           (gen_random_uuid(), $1, $2, 'resolved', now() - '500 days'::interval, 'synthetic-old')`, [org, batch])
  await pg.query(`INSERT INTO ue_legal_holds VALUES ($1, ARRAY['inbound_payload'], ARRAY[$2::uuid], null)`, [org, source])
  const asOperator = <T>(work: (tx: RLSTx) => Promise<T>) => drizzle(pg).transaction(async (tx) => {
    ambient.execute.mockImplementation(async (query) => (await tx.execute(query)).rows)
    try { return await work(tx as unknown as RLSTx) } finally { ambient.execute.mockReset() }
  })
  const expireInbound = () => asOperator((tx) => expireRetainedInboundPayloads(tx, { organizationId: org, sourceKey: 'controlled-source', actorId: actor.userId }))
  const expireImport = () => asOperator(() => expireRetainedImportSources({ organizationId: org, batchId: batch, actorId: actor.userId }))
  expect(await expireInbound()).toEqual({ expired: 0 })
  expect(await expireImport()).toEqual({ expired: 1, retentionDays: 400 })
  expect(await expireImport()).toEqual({ expired: 0, retentionDays: 400 })
  await pg.query('UPDATE ue_legal_holds SET released_at = now() WHERE organization_id = $1 AND resource_ids = ARRAY[$2::uuid]', [org, source])
  expect(await expireInbound()).toEqual({ expired: 1 })
  expect(await expireInbound()).toEqual({ expired: 0 })
  expect(audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'integration.inbound_payload.expired',
    details: { sourceKey: 'controlled-source', expired: 1, retentionDays: 400 } }))
  expect((await pg.query('SELECT payload FROM ue_integration_inbound_deliveries WHERE organization_id = $1 AND payload_expired_at IS NULL', [org])).rows)
    .toEqual([{ payload: { age: 300 } }])
  expect((await pg.query('SELECT source_ciphertext FROM ue_ingestion_reconciliation_items WHERE organization_id = $1 AND source_expired_at IS NULL', [org])).rows)
    .toEqual([{ source_ciphertext: 'synthetic-young' }])
})
