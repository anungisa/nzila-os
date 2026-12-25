import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { SqlExecutor } from '@/lib/authority/store/executor'

let pg: PGlite
const root = new URL('../../../../../migrations/platform/', import.meta.url)
const migrate = (name: string) => pg.exec(readFileSync(new URL(name, root), 'utf8'))
const write = (tx: SqlExecutor, org: string, hash: string, previous: string | null, decisionId = randomUUID()) =>
  tx.query(`INSERT INTO public.audit_records (
    id, decision_record_id, organization_id, decision_type, action_type, actor_id, actor_type,
    resource_type, resource_id, policy_id, policy_version, input_hash, outcome_hash, payload,
    nar_hash, nar_signature, previous_hash, key_id, storage_type, storage_uri, immutable, retention_until
  ) VALUES ($1,$2,$3,'synthetic.test','test','test','user','case','test','test','1','in','out','{}',
    $4,'test',$5,'test','azure_blob','https://example.invalid/fixture',true,'2099-01-01Z')`,
  [randomUUID(), decisionId, org, hash, previous])
const writer = <T>(work: (tx: SqlExecutor) => Promise<T>) => pg.transaction(async (tx) => {
  await tx.query('SET LOCAL ROLE test_nar_insert_only')
  return work(tx)
})

beforeEach(async () => {
  pg = new PGlite()
  await pg.exec('CREATE ROLE test_nar_insert_only NOLOGIN')
  await migrate('20260501_nar_audit_records.sql')
  await migrate('20260502_nar_phase3_hardening.sql')
  await pg.exec('GRANT SELECT, INSERT ON public.audit_records TO test_nar_insert_only')
})
afterEach(async () => { await pg?.close() })

it('backfills unique reservations without rewriting existing evidence, including forks', async () => {
  await writer((tx) => write(tx, 'forked-org', 'genesis', null))
  await writer((tx) => write(tx, 'forked-org', 'left-tip', 'genesis'))
  await writer((tx) => write(tx, 'forked-org', 'right-tip', 'genesis'))
  const snapshot = async () => (await pg.query(`SELECT * FROM audit_records ORDER BY id`)).rows
  const before = await snapshot()
  await migrate('20261210_nar_chain_linearity.sql')
  await migrate('20261211_nar_chain_slots.sql')
  expect(await snapshot()).toEqual(before)
  expect((await pg.query('SELECT slot_kind, slot_hash FROM audit_nar_chain_slots ORDER BY slot_kind, slot_hash')).rows).toEqual([
    { slot_kind: 'predecessor', slot_hash: '' }, { slot_kind: 'predecessor', slot_hash: 'genesis' },
    { slot_kind: 'quarantine', slot_hash: 'fork' },
    { slot_kind: 'record', slot_hash: 'genesis' }, { slot_kind: 'record', slot_hash: 'left-tip' }, { slot_kind: 'record', slot_hash: 'right-tip' },
  ])
  await expect(writer((tx) => write(tx, 'forked-org', 'continuation', 'left-tip'))).rejects.toThrow('NAR_CHAIN_PARTITION_QUARANTINED')
  expect(await snapshot()).toEqual(before)
  await expect(writer((tx) => tx.query('SELECT * FROM public.audit_nar_chain_slots'))).rejects.toThrow('permission denied')
})

it('rejects reused record hashes and self-links while preserving independent organizations and legitimate appends', async () => {
  await migrate('20261210_nar_chain_linearity.sql')
  await migrate('20261211_nar_chain_slots.sql')
  await writer((tx) => write(tx, 'org-a', 'genesis', null))
  await expect(writer((tx) => write(tx, 'org-a', 'genesis', 'genesis'))).rejects.toThrow('NAR_CHAIN_SLOT_LINK_INVALID')
  await writer((tx) => write(tx, 'org-a', 'one', 'genesis'))
  await expect(writer((tx) => write(tx, 'org-a', 'genesis', 'one'))).rejects.toThrow(/audit_nar_chain_slots_key/)
  await writer((tx) => write(tx, 'org-a', 'two', 'one'))
  await writer((tx) => write(tx, 'org-b', 'genesis', null))
  expect((await pg.query('SELECT organization_id, nar_hash FROM audit_records ORDER BY organization_id, created_at')).rows).toHaveLength(4)
})

it('rolls back reservations when the ledger insert fails or the writer abandons the transaction', async () => {
  await migrate('20261210_nar_chain_linearity.sql')
  await migrate('20261211_nar_chain_slots.sql')
  const decisionId = randomUUID()
  await writer((tx) => write(tx, 'org-a', 'genesis', null, decisionId))
  await expect(writer((tx) => write(tx, 'org-a', 'next', 'genesis', decisionId))).rejects.toThrow(/audit_records_decision_record_id_uidx/)
  await expect(writer(async (tx) => {
    await write(tx, 'org-a', 'next', 'genesis')
    throw new Error('Controlled business rollback')
  })).rejects.toThrow('Controlled business rollback')
  await writer((tx) => write(tx, 'org-a', 'next', 'genesis'))
  expect((await pg.query('SELECT nar_hash FROM audit_records ORDER BY created_at')).rows).toEqual([{ nar_hash: 'genesis' }, { nar_hash: 'next' }])
})

it('refuses an unsafe default grant atomically rather than admitting an externally writable reservation table', async () => {
  await writer((tx) => write(tx, 'org-a', 'genesis', null))
  await migrate('20261210_nar_chain_linearity.sql')
  await pg.exec('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT UPDATE ON TABLES TO test_nar_insert_only')
  await expect(migrate('20261211_nar_chain_slots.sql')).rejects.toThrow('NAR_CHAIN_SLOT_OWNER_ONLY_ACL_REQUIRED')
  await pg.exec('ROLLBACK')
  expect((await pg.query("SELECT to_regclass('public.audit_nar_chain_slots') AS table_name")).rows).toEqual([{ table_name: null }])
  expect((await pg.query('SELECT nar_hash FROM audit_records')).rows).toEqual([{ nar_hash: 'genesis' }])
})
