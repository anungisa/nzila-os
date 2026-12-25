import { PGlite, type Transaction } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { runRetention } from './disposition'
import { retentionPolicySchema } from './policy'
import { expireRetainedInboundPayloads } from '@/lib/integrations/inbound/inbound-source-admin'
import { expireRetainedImportSources } from '@/lib/ingestion/reconciliation'
import { RETENTION_CURRENT_POLICY_GUARD } from '@/db/auth/retention-current-policy-guard'
import { RETENTION_DECISION_FENCE, RETENTION_DECISION_LOCK_PREFIX } from '@/db/auth/retention-decision-fence'
import { currentEnterpriseWorkflowGuards } from '@/db/auth/enterprise-workflow-guards'
import { compileGuardFunction } from '@/db/auth/physical-guard-catalog'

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
    CREATE ROLE union_eyes_runtime NOLOGIN;
    CREATE ROLE union_eyes_system NOLOGIN;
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
  const tables = [
    ...RETENTION_DECISION_FENCE.tables, 'ue_retention_dispositions', 'ue_privacy_incident_notices',
    'ue_ingestion_historical_artefacts', 'ue_integration_mapping_adoptions', 'ue_integration_quarantine_resolutions',
    'ue_integration_source_credentials', 'ue_branch_reporting_snapshots',
  ].map(name => ({ name }))
  const fence = currentEnterpriseWorkflowGuards(tables).find(contract => contract === RETENTION_DECISION_FENCE)
  if (!fence) throw new Error('Canonical retention decision fence not registered')
  for (const statement of [...fence.functions.flatMap(compileGuardFunction), ...fence.triggers.map(trigger => trigger.definition)])
    await pg.exec(statement)
  for (const statement of [...RETENTION_CURRENT_POLICY_GUARD.functions.flatMap(compileGuardFunction), ...RETENTION_CURRENT_POLICY_GUARD.triggers.map(trigger => trigger.definition)]) await pg.exec(statement)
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
    '{"schema":"ue.retention.v1","basis":"Synthetic adopted period","classes":{"inbound_payload":{"retainDays":400},"import_held_source":{"retainDays":400}}}', now())`, [org])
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

describe('canonical retention fence', () => {
  it('admits a scheduled source only with an explicitly adopted valid inbound payload period', () => {
    const policy = { schema: 'ue.retention.v1', basis: 'Synthetic approved retention' }
    expect(retentionPolicySchema.safeParse({ ...policy, classes: {}, scheduledInboundSourceId: sourceId }).success).toBe(false)
    expect(retentionPolicySchema.safeParse({ ...policy, classes: { inbound_payload: { retainDays: 179 } }, scheduledInboundSourceId: sourceId }).success).toBe(false)
    expect(retentionPolicySchema.parse({ ...policy, classes: { inbound_payload: { retainDays: 400 } }, scheduledInboundSourceId: sourceId }))
      .toMatchObject({ scheduledInboundSourceId: sourceId, classes: { inbound_payload: { retainDays: 400 } } })
  })

  it('locks the exact organization fence for direct hold placement and retention policy adoption', async () => {
    const org = '66666666-6666-4666-8666-666666666666'
    const locked = async (tx: Transaction) => (await tx.query<{ locked: boolean }>(`
      SELECT EXISTS(SELECT FROM pg_locks WHERE locktype='advisory' AND pid=pg_backend_pid() AND granted
        AND ((classid::bigint << 32) | objid::bigint)=hashtextextended($1,0)) AS locked`, [`${RETENTION_DECISION_LOCK_PREFIX}${org}`])).rows[0].locked
    await pg.transaction(async (tx) => {
      expect(await locked(tx)).toBe(false)
      await tx.query(`INSERT INTO ue_legal_holds VALUES ($1, ARRAY['inbound_payload'], NULL, NULL)`, [org])
      expect(await locked(tx)).toBe(true)
    })
    await pg.transaction(async (tx) => {
      await tx.query(`INSERT INTO ue_governance_instrument_versions VALUES ($1, 'policy', 'retention', 1, '{}', null)`, [org])
      expect(await locked(tx)).toBe(false)
      await tx.query(`UPDATE ue_governance_instrument_versions SET approved_at=clock_timestamp() WHERE organization_id=$1`, [org])
      expect(await locked(tx)).toBe(true)
    })
  })

  it('rejects disposal at a fixed snapshot without blocking unrelated updates on that snapshot', async () => {
    const org = '77777777-7777-4777-8777-777777777777'
    await pg.query(`INSERT INTO ue_integration_inbound_deliveries (organization_id, source_id, status, executed_at, payload)
      VALUES ($1, gen_random_uuid(), 'executed', now() - '500 days'::interval, '{"age":500}')`, [org])
    await pg.query(`INSERT INTO ue_ingestion_reconciliation_items (id, organization_id, batch_id, state, resolved_at, source_ciphertext)
      VALUES (gen_random_uuid(), $1, gen_random_uuid(), 'resolved', now() - '500 days'::interval, 'synthetic-retained')`, [org])
    for (const statement of [
      'UPDATE ue_integration_inbound_deliveries SET payload_expired_at=clock_timestamp() WHERE organization_id=$1',
      'UPDATE ue_ingestion_reconciliation_items SET source_expired_at=clock_timestamp() WHERE organization_id=$1',
    ]) {
      await expect(pg.transaction(async (tx) => {
        await tx.exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
        await tx.query(statement, [org])
      })).rejects.toMatchObject({ code: '25001' })
    }
    await pg.transaction(async (tx) => {
      await tx.exec('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
      await tx.query(`UPDATE ue_integration_inbound_deliveries SET payload=payload WHERE organization_id=$1`, [org])
    })
    expect((await pg.query('SELECT payload_expired_at FROM ue_integration_inbound_deliveries WHERE organization_id=$1', [org])).rows)
      .toEqual([{ payload_expired_at: null }])
    expect((await pg.query('SELECT source_expired_at FROM ue_ingestion_reconciliation_items WHERE organization_id=$1', [org])).rows)
      .toEqual([{ source_expired_at: null }])
  })
})

it('bounds manual disposition to100 primary rows per class and exposes remaining-page uncertainty',async()=>{
 const org='88888888-8888-4888-8888-888888888888'
 await pg.query(`INSERT INTO ue_integration_inbound_deliveries(organization_id,source_id,status,executed_at,payload)
  SELECT $1::uuid,gen_random_uuid(),'executed',clock_timestamp()-interval '300 days','{"synthetic":"bounded-page"}'::jsonb FROM generate_series(1,201)`,[org])
 const run=(operationId?:string)=>drizzle(pg).transaction(tx=>runRetention(tx as unknown as RLSTx,{organizationId:org,userId:actor.userId},{operationId}))
 const first=await run('12345678-1234-4234-8234-123456789abc');expect(first,JSON.stringify(first)).toMatchObject({maximumPrimaryRowsPerClass:100,fullPopulationReconciled:false,requiresNextBatch:true})
 expect(first.receipts).toContainEqual(expect.objectContaining({dataClass:'inbound_payload',eligible:100,disposed:100}))
 expect((await pg.query('SELECT count(*)::int n FROM ue_integration_inbound_deliveries WHERE organization_id=$1 AND payload_expired_at IS NULL',[org])).rows).toEqual([{n:101}])
 const auditCalls=audit.mock.calls.length;expect(await run('12345678-1234-4234-8234-123456789abc')).toMatchObject({replayed:true,receipts:first.receipts});expect(audit.mock.calls.length).toBe(auditCalls)
 expect((await pg.query('SELECT count(*)::int n FROM ue_integration_inbound_deliveries WHERE organization_id=$1 AND payload_expired_at IS NULL',[org])).rows).toEqual([{n:101}])
 await run();const final=await run();expect(final.receipts).toContainEqual(expect.objectContaining({dataClass:'inbound_payload',eligible:1,disposed:1}))
 expect((await pg.query('SELECT count(*)::int n FROM ue_integration_inbound_deliveries WHERE organization_id=$1 AND payload_expired_at IS NULL',[org])).rows).toEqual([{n:0}])
})
it('refuses storage-level expiry under a malformed latest adoption rather than using an older schedule or floor',async()=>{
 const org='99999999-9999-4999-8999-999999999999'
 await pg.query(`INSERT INTO ue_governance_instrument_versions VALUES($1,'policy','retention',1,'{"schema":"ue.retention.v1","basis":"Synthetic adopted period","classes":{"inbound_payload":{"retainDays":400}}}',clock_timestamp()),
  ($1,'policy','retention',2,'{"schema":"unexpected","basis":"Malformed retained adoption","classes":{}}',clock_timestamp())`,[org])
 await pg.query(`INSERT INTO ue_integration_inbound_deliveries(organization_id,source_id,status,executed_at,payload) VALUES($1,gen_random_uuid(),'executed',clock_timestamp()-interval '500 days','{"synthetic":"retained"}')`,[org])
 await expect(pg.query('UPDATE ue_integration_inbound_deliveries SET payload_expired_at=clock_timestamp() WHERE organization_id=$1',[org])).rejects.toThrow('UE_RETENTION_CURRENT_POLICY_INVALID')
 expect((await pg.query('SELECT payload,payload_expired_at FROM ue_integration_inbound_deliveries WHERE organization_id=$1',[org])).rows).toEqual([{payload:{synthetic:'retained'},payload_expired_at:null}])
})

it('keeps exact tenant binding for imported-source period and holds despite a foreign later policy and whole-class hold',async()=>{
 const org='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',foreign='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',batch='cccccccc-cccc-4ccc-8ccc-cccccccccccc'
 await pg.query(`INSERT INTO ue_governance_instrument_versions VALUES($1,'policy','retention',1,'{"schema":"ue.retention.v1","basis":"Exact source tenant policy","classes":{"import_held_source":{"retainDays":200}}}',clock_timestamp()),
  ($2,'policy','retention',99,'{"schema":"ue.retention.v1","basis":"Foreign longer retention policy","classes":{"import_held_source":{"retainDays":36500}}}',clock_timestamp())`,[org,foreign])
 await pg.query(`INSERT INTO ue_legal_holds VALUES($1,ARRAY['import_held_source'],NULL,NULL)`,[foreign])
 await pg.query(`INSERT INTO ue_ingestion_reconciliation_items(id,organization_id,batch_id,state,resolved_at,source_ciphertext)
  VALUES(gen_random_uuid(),$1,$2,'resolved',clock_timestamp()-interval '300 days','synthetic-owned-source')`,[org,batch])
 const expired=await drizzle(pg).transaction(async tx=>{
  ambient.execute.mockImplementation(async query=>(await tx.execute(query)).rows)
  try{return await expireRetainedImportSources({organizationId:org,batchId:batch,actorId:actor.userId})}finally{ambient.execute.mockReset()}
 })
 expect(expired).toEqual({expired:1,retentionDays:200})
 expect((await pg.query('SELECT source_ciphertext FROM ue_ingestion_reconciliation_items WHERE organization_id=$1',[org])).rows).toEqual([{source_ciphertext:'expired:retention-v1'}])
 expect((await pg.query('SELECT released_at FROM ue_legal_holds WHERE organization_id=$1',[foreign])).rows).toEqual([{released_at:null}])
})
