/** CR-24 database-component qualification on an owned PG16 clone only.
 * Real restricted logins, forced RLS, source reads, leases and guarded persistence.
 * The proof-verification port is controlled: this suite is not Azure, ledger-origin,
 * original-authorization, deployed scheduler or integrated Step 2 acceptance evidence.
 */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { SqlExecutor } from '@/lib/authority/store/executor'
import { assertOperationalOwnedClone } from './operational-owned-clone'
import { nativeActionUrl } from '../../scripts/runtime/native-canonical-fixture'
import { HISTORICAL_PROOF_CENSUS_GUARDS as guard } from '../auth/historical-proof-census-guards'
import { physicalGuardViolations } from '../auth/physical-guard-catalog'

vi.mock('@nzila/db/platform', () => ({ platformDb: {} }))
const { processHistoricalProofCensus } = await import('@/lib/audit/historical-proof-census')
const DATABASE_URL = process.env.UE_AUTHORITY_COMBINED_URL
describe.skipIf(!DATABASE_URL)('CR-24 historical census database component on an owned native PG16 clone', () => {
  let operator: pg.Client, worker: pg.Client, tenant: pg.Client
  const transaction = async <T>(work: (tx: SqlExecutor) => Promise<T>) => {
    await worker.query('BEGIN ISOLATION LEVEL READ COMMITTED')
    try {
      await worker.query('SET LOCAL ROLE union_eyes_system')
      const result = await work({ query: async <Row>(text: string, params?: unknown[]) => {
        const result = await worker.query(text, params); return { rows: result.rows as Row[] }
      } })
      await worker.query('COMMIT'); return result
    } catch (error) { await worker.query('ROLLBACK'); throw error }
  }
  beforeAll(async () => {
    assertOperationalOwnedClone(DATABASE_URL!)
    operator = new pg.Client({ connectionString: DATABASE_URL }); await operator.connect()
    const major = Number((await operator.query('SHOW server_version_num')).rows[0].server_version_num)
    expect(major).toBeGreaterThanOrEqual(160000); expect(major).toBeLessThan(170000)
    expect(process.env.UE_CANONICAL_BOOTSTRAP_V2).toBe('1')
    expect((await operator.query("SELECT to_regclass('public.ue_decision_proof_obligations') IS NOT NULL AS present")).rows[0].present).toBe(true)
    const present = (await operator.query(`SELECT
      to_regclass('public.ue_historical_proof_census_state') IS NOT NULL AS state,
      to_regclass('public.ue_historical_proof_observations') IS NOT NULL AS observations`)).rows[0]
    // Qualified current constructor: inspect existing source-owned storage. Qualified
    // predecessor: install this one prospective increment only in the owned clone.
    expect(present.state).toBe(present.observations)
    if (!present.state) {
      await operator.query('BEGIN')
      try {
        await operator.query('SET LOCAL ROLE ue_v2_owner')
        await operator.query(readFileSync(new URL('../migrations-platform/0132_historical_proof_census.sql', import.meta.url), 'utf8'))
        await operator.query('COMMIT')
      } catch (error) { await operator.query('ROLLBACK'); throw error }
    }
    worker = new pg.Client({ connectionString: nativeActionUrl('union_eyes_system', DATABASE_URL) })
    tenant = new pg.Client({ connectionString: nativeActionUrl('union_eyes_runtime', DATABASE_URL) })
    await worker.connect(); await tenant.connect()
  })
  afterAll(async () => { await worker?.end(); await tenant?.end(); await operator?.end() })

  it('has exact source guards and grants no tenant census reader or privileged worker login', async () => {
    expect(await physicalGuardViolations(guard, async statement => (await operator.query(statement)).rows)).toEqual([])
    const stores = (await operator.query(`SELECT c.relname, pg_get_userbyid(c.relowner) AS owner,
      c.relrowsecurity AND c.relforcerowsecurity AS forced,
      has_table_privilege('union_eyes_runtime',c.oid,'SELECT') AS tenant_read,
      has_table_privilege('union_eyes_runtime',c.oid,'INSERT,UPDATE,DELETE') AS tenant_write,
      has_table_privilege('union_eyes_system',c.oid,'SELECT') AS worker_read,
      has_table_privilege('union_eyes_system',c.oid,'DELETE') AS worker_delete
      FROM pg_class c WHERE c.oid IN ('public.ue_historical_proof_census_state'::regclass,'public.ue_historical_proof_observations'::regclass)
      ORDER BY c.relname`)).rows
    expect(stores).toHaveLength(2)
    for (const store of stores) expect(store).toMatchObject({ owner: 'ue_v2_owner', forced: true,
      tenant_read: false, tenant_write: false, worker_read: true, worker_delete: false })
    const login = (await worker.query('SELECT current_user, session_user, rolsuper, rolbypassrls FROM pg_roles WHERE rolname=session_user')).rows[0]
    expect(login.current_user).toBe(login.session_user); expect(login.rolsuper).toBe(false); expect(login.rolbypassrls).toBe(false)
    await tenant.query('BEGIN')
    try {
      await tenant.query('SET LOCAL ROLE union_eyes_runtime')
      await expect(tenant.query('SELECT id FROM ue_historical_proof_observations')).rejects.toMatchObject({ code: '42501' })
    } finally { await tenant.query('ROLLBACK') }
  })

  it('persists a hard-bounded page under the actual worker role', async () => {
    const report = await processHistoricalProofCensus(transaction, 1, async ({ committed: _committed, ...source }) => ({
      ...source, outcome: 'provider_verification_unresolved', reason: 'PROVIDER_OBJECT_UNAVAILABLE',
      decisionId: null, auditRecordId: null, admitsEnrollment: false,
    }))
    expect(report.skipped).toBe(false); expect(report.inspected).toBeLessThanOrEqual(1)
    expect(report.persisted).toBe(report.inspected); expect(report.verified).toBe(0); expect(report.leaseLost).toBe(false)
    const state = await transaction(tx => tx.query<{ completed: string; lease_id: string | null }>(
      "SELECT completed_pages::text AS completed, lease_id FROM ue_historical_proof_census_state WHERE id='historical-v1'"))
    expect(BigInt(state.rows[0].completed)).toBeGreaterThan(0n); expect(state.rows[0].lease_id).toBeNull()
  })

  it('refuses overlapping discovery and retained progress destruction', async () => {
    await transaction(tx => tx.query(`UPDATE ue_historical_proof_census_state
      SET lease_id=$1::uuid, lease_expires_at=clock_timestamp()+interval '5 minutes' WHERE id='historical-v1'`, [randomUUID()]))
    expect(await processHistoricalProofCensus(transaction, 1)).toMatchObject({ skipped: true, inspected: 0 })
    await expect(transaction(tx => tx.query('DELETE FROM ue_historical_proof_census_state'))).rejects.toMatchObject({ code: '42501' })
    await operator.query('BEGIN')
    try {
      await expect(operator.query(readFileSync(new URL('../migrations-platform/0132_historical_proof_census.rollback.sql', import.meta.url), 'utf8')))
        .rejects.toThrow('UE_HISTORICAL_CENSUS_ROLLBACK_REFUSES_RETAINED_PROGRESS')
    } finally { await operator.query('ROLLBACK') }
  })
})
