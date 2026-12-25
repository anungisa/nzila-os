/** Dedicated native proofs for SYSTEM relations whose guards admit only an exact lease or an exact
 * current session tuple. A generic synthetic INSERT/UPDATE can never satisfy them, and relaxing the
 * guards to fit one would remove the protection. SYSTEM mutations run on the genuine system login and
 * roll back; the SSO parents are committed synthetic rows in the owned disposable database.
 */
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type pg from 'pg'
import type { SqlExecutor } from '../../lib/authority/store/executor'
import { processHistoricalProofCensus } from '../../lib/audit/historical-proof-census'
import type { ColumnTableReport } from './runtime-column-security'
import type { SystemMutationContract } from './system-mutation-contracts'

export const SYSTEM_AUTHORITY_TABLES = ['ue_historical_proof_census_state',
  'ue_historical_proof_observations', 'ue_sso_session_authorizations'] as const
export type SystemAuthorityTable = typeof SYSTEM_AUTHORITY_TABLES[number]
const CALLERS: Record<SystemAuthorityTable, string> = {
  ue_historical_proof_census_state: 'lib/audit/historical-proof-census.ts',
  ue_historical_proof_observations: 'lib/audit/historical-proof-census.ts',
  ue_sso_session_authorizations: 'lib/sso/oidc-runtime.ts',
}
const COMMON = ['GENUINE_SYSTEM_ROLE_NO_SUPERUSER_NO_BYPASSRLS', 'SOURCE_UNAUTHORIZED_SYSTEM_OPERATIONS_DENIED_42501',
  'SYSTEM_MUTATIONS_ROLLED_BACK_WITH_EXACT_ROW_SNAPSHOT', 'ORDINARY_LOGIN_READ_AND_WRITE_DENIED_42501',
  'ORDINARY_LOGIN_CANNOT_ESCALATE_TO_SYSTEM_OR_OWNER'] as const
const REQUIRED: Record<SystemAuthorityTable, readonly string[]> = {
  ue_historical_proof_census_state: [...COMMON, 'ACTUAL_SOURCE_CALLER_BOUNDED_PAGE_ADVANCED_STATE',
    'NONZERO_INITIAL_STATE_REFUSED_23514', 'UNLEASED_PROGRESS_REFUSED_23514', 'OVERLONG_LEASE_REFUSED_23514',
    'LIVE_LEASE_TAKEOVER_REFUSED_23514', 'MISCOUNTED_ADVANCE_REFUSED_23514'],
  ue_historical_proof_observations: [...COMMON, 'OBSERVATION_PERSISTED_UNDER_EXACT_LIVE_LEASE_AND_ADVANCE_COUNTED',
    'OBSERVATION_WITHOUT_LIVE_LEASE_REFUSED_23514', 'OBSERVATION_FOR_ANOTHER_CYCLE_REFUSED_23514'],
  ue_sso_session_authorizations: [...COMMON, 'EXACT_CURRENT_TUPLE_COMPLETION_INSERTED',
    'EXACT_REVOCATION_RECORDED', 'EVERY_TUPLE_SUBSTITUTION_REFUSED', 'REACTIVATION_AND_IDENTITY_CHANGE_REFUSED'],
}
export const isSystemAuthorityTable = (table: string): table is SystemAuthorityTable =>
  SYSTEM_AUTHORITY_TABLES.some(name => name === table)
export function systemAuthorityReportComplete(report: ColumnTableReport): boolean {
  if (!isSystemAuthorityTable(report.table) || report.status !== 'PASS'
    || Object.hasOwn(report, 'failure') || Object.hasOwn(report, 'failedProof') || !Array.isArray(report.cases)) return false
  const required = REQUIRED[report.table], observed = new Set(report.cases)
  return observed.size === report.cases.length && observed.size === required.length && required.every(name => observed.has(name))
}

export interface SystemAuthorityInput {
  operator: pg.Client
  runtime: pg.Client
  system: pg.Client
  organizationId: string
}
const refusal = (code: string, message?: string) => (error: unknown) => {
  const actual = error as { code?: unknown; message?: unknown }
  return actual?.code === code && (message === undefined || actual.message === message)
}
const denied = refusal('42501')

export async function qualifySystemAuthorityTable(input: SystemAuthorityInput, table: SystemAuthorityTable,
  contract: Pick<SystemMutationContract, 'table' | 'caller'>): Promise<ColumnTableReport> {
  const { operator, runtime, system } = input, cases: string[] = []
  assert.equal(contract.table, table); assert.equal(contract.caller, CALLERS[table], 'SYSTEM_AUTHORITY_SOURCE_CALLER_REQUIRED')
  const relation = `public.${table}`
  const snapshot = async () => (await operator.query(
    `SELECT to_jsonb(t) AS row FROM ${relation} t ORDER BY to_jsonb(t)::text`)).rows
  /** Every proof transaction rolls back, on success as well as on refusal. */
  const rolledBack = async (work: () => Promise<void>) => {
    await system.query('BEGIN ISOLATION LEVEL READ COMMITTED')
    try { await system.query('SET LOCAL ROLE union_eyes_system'); await work() } finally { await system.query('ROLLBACK') }
  }
  const refused = async (sql: string, values: unknown[], expected: (error: unknown) => boolean) => {
    await system.query('SAVEPOINT refusal')
    try { await assert.rejects(system.query(sql, values), expected) }
    finally { await system.query('ROLLBACK TO SAVEPOINT refusal; RELEASE SAVEPOINT refusal') }
  }
  const tx: SqlExecutor = { query: async <Row>(sql: string, values?: unknown[]) =>
    ({ rows: (await system.query(sql, values)).rows as Row[] }) }
  const state = async () => (await system.query('SELECT * FROM public.ue_historical_proof_census_state')).rows[0]
  const lease = async (interval = '5 minutes') => {
    const id = randomUUID()
    await system.query(`INSERT INTO public.ue_historical_proof_census_state(id) VALUES('historical-v1') ON CONFLICT(id) DO NOTHING`)
    const row = (await system.query(`UPDATE public.ue_historical_proof_census_state
      SET lease_id=$1::uuid,lease_expires_at=clock_timestamp()+$2::interval WHERE id='historical-v1' RETURNING cycle`, [id, interval])).rows[0]
    return { id, cycle: row.cycle as number }
  }
  try {
    const before = await snapshot()
    await rolledBack(async () => {
      const actor = (await system.query(`SELECT current_user AS role,rolsuper,rolbypassrls,
        (SELECT NOT(l.rolsuper OR l.rolbypassrls) FROM pg_roles l WHERE l.rolname=session_user) AS bounded_login
        FROM pg_roles WHERE rolname=current_user`)).rows[0]
      assert.deepEqual(actor, { role: 'union_eyes_system', rolsuper: false, rolbypassrls: false, bounded_login: true })
      cases.push('GENUINE_SYSTEM_ROLE_NO_SUPERUSER_NO_BYPASSRLS')
      await refused(`DELETE FROM ${relation}`, [], denied)
      await refused(`TRUNCATE ${relation}`, [], denied)
      if (table === 'ue_historical_proof_observations')
        await refused(`UPDATE ${relation} SET reason='REWRITTEN'`, [], denied)
      cases.push('SOURCE_UNAUTHORIZED_SYSTEM_OPERATIONS_DENIED_42501')
    })
    if (table === 'ue_historical_proof_census_state') await qualifyCensusState()
    else if (table === 'ue_historical_proof_observations') await qualifyObservations()
    else await qualifySsoCompletion()
    assert.deepEqual(await snapshot(), before, 'SYSTEM_AUTHORITY_ROLLBACK_RESIDUE')
    cases.push('SYSTEM_MUTATIONS_ROLLED_BACK_WITH_EXACT_ROW_SNAPSHOT')
    const ordinary = async (sql: string) => {
      await runtime.query('BEGIN')
      try { await assert.rejects((async () => { await runtime.query('SET LOCAL ROLE union_eyes_runtime'); await runtime.query(sql) })(), denied) }
      finally { await runtime.query('ROLLBACK') }
    }
    for (const sql of [`SELECT * FROM ${relation}`, `INSERT INTO ${relation} DEFAULT VALUES`, `DELETE FROM ${relation}`]) await ordinary(sql)
    cases.push('ORDINARY_LOGIN_READ_AND_WRITE_DENIED_42501')
    for (const role of ['union_eyes_system', 'ue_v2_owner']) await assert.rejects(runtime.query(`SET ROLE ${role}`), denied)
    cases.push('ORDINARY_LOGIN_CANNOT_ESCALATE_TO_SYSTEM_OR_OWNER')
    const report: ColumnTableReport = { table, status: 'PASS', cases }
    assert(systemAuthorityReportComplete(report), 'SYSTEM_AUTHORITY_COMPLETE_OBSERVATIONS_REQUIRED')
    return report
  } catch (error) {
    return { table, status: 'FAIL', cases, failure: error instanceof Error ? error.message.slice(0, 400) : 'SYSTEM_AUTHORITY_PROOF_FAILED' }
  }

  async function qualifyCensusState() {
    const transition = refusal('23514', 'UE_HISTORICAL_CENSUS_TRANSITION_REFUSED')
    await rolledBack(async () => {
      // The production caller owns its transactions; savepoints keep each one inside this rollback.
      const report = await processHistoricalProofCensus(async work => {
        await system.query('SAVEPOINT source_caller')
        try { const value = await work(tx); await system.query('RELEASE SAVEPOINT source_caller'); return value }
        catch (error) { await system.query('ROLLBACK TO SAVEPOINT source_caller'); throw error }
      }, 1, async ({ committed: _committed, ...source }) => ({ ...source, outcome: 'provider_verification_unresolved',
        reason: 'PROVIDER_OBJECT_UNAVAILABLE', decisionId: null, auditRecordId: null, admitsEnrollment: false }))
      assert(!report.skipped && !report.leaseLost && report.inspected <= 1 && report.persisted === report.inspected && report.verified === 0)
      const after = await state()
      assert(BigInt(after.completed_pages) > 0n && after.lease_id === null && after.last_page_count === report.persisted)
      cases.push('ACTUAL_SOURCE_CALLER_BOUNDED_PAGE_ADVANCED_STATE')
      await refused(`UPDATE public.ue_historical_proof_census_state SET completed_pages=completed_pages+1`, [], transition)
      cases.push('UNLEASED_PROGRESS_REFUSED_23514')
      await refused(`UPDATE public.ue_historical_proof_census_state SET lease_id=$1::uuid,lease_expires_at=clock_timestamp()+interval '11 minutes'`, [randomUUID()], transition)
      cases.push('OVERLONG_LEASE_REFUSED_23514')
      await lease()
      await refused(`UPDATE public.ue_historical_proof_census_state SET lease_id=$1::uuid,lease_expires_at=clock_timestamp()+interval '5 minutes'`, [randomUUID()], transition)
      cases.push('LIVE_LEASE_TAKEOVER_REFUSED_23514')
      await refused(`UPDATE public.ue_historical_proof_census_state SET lease_id=NULL,lease_expires_at=NULL,after_claim_id=NULL,after_operation=NULL,
        cycle=cycle+1,completed_pages=completed_pages+1,last_page_count=1`, [], transition)
      cases.push('MISCOUNTED_ADVANCE_REFUSED_23514')
    })
    // The BEFORE trigger judges a proposed initial row before any conflict with a retained one.
    await rolledBack(async () => {
      await refused(`INSERT INTO public.ue_historical_proof_census_state(id,completed_pages) VALUES('historical-v1',1)`, [],
        refusal('23514', 'UE_HISTORICAL_CENSUS_INITIAL_STATE_INVALID'))
      cases.push('NONZERO_INITIAL_STATE_REFUSED_23514')
    })
  }

  async function qualifyObservations() {
    const insert = `INSERT INTO public.ue_historical_proof_observations
      (id,lease_id,cycle,claim_id,operation,organization_id,input_sha256,outcome,reason,decision_id,audit_record_id)
      VALUES($1::uuid,$2::uuid,$3,$4::uuid,'intake',$5::uuid,$6,'provider_verification_unresolved','PROVIDER_OBJECT_UNAVAILABLE',NULL,NULL)`
    const invalid = refusal('23514', 'UE_HISTORICAL_OBSERVATION_LEASE_INVALID')
    await rolledBack(async () => {
      const held = await lease(), prior = await state()
      // Sorts after every retained cursor, so the proof holds whatever page the store already reached.
      const claim = 'ffffffff-ffff-4fff-bfff-ffffffffffff'
      const row = (leaseId: string, cycle: number) => [randomUUID(), leaseId, cycle, claim, input.organizationId, 'a'.repeat(64)]
      await refused(insert, row(randomUUID(), held.cycle), invalid)
      cases.push('OBSERVATION_WITHOUT_LIVE_LEASE_REFUSED_23514')
      await refused(insert, row(held.id, held.cycle + 1), invalid)
      cases.push('OBSERVATION_FOR_ANOTHER_CYCLE_REFUSED_23514')
      assert.equal((await system.query(insert, row(held.id, held.cycle))).rowCount, 1)
      const advanced = (await system.query(`UPDATE public.ue_historical_proof_census_state SET after_claim_id=$1::uuid,after_operation='intake',
        completed_pages=completed_pages+1,last_page_count=1,unresolved_observations=unresolved_observations+1,lease_id=NULL,lease_expires_at=NULL
        WHERE id='historical-v1' AND lease_id=$2::uuid RETURNING unresolved_observations::text AS unresolved`, [claim, held.id])).rows
      assert.deepEqual(advanced, [{ unresolved: String(BigInt(prior.unresolved_observations) + 1n) }])
      cases.push('OBSERVATION_PERSISTED_UNDER_EXACT_LIVE_LEASE_AND_ADVANCE_COUNTED')
    })
  }

  async function qualifySsoCompletion() {
    const ids = { provider: randomUUID(), attempt: randomUUID(), binding: randomUUID(), session: randomUUID() }
    const user = `ue-native-sso-${randomUUID()}`, issuer = 'https://issuer.synthetic.invalid', subject = `${issuer}|${randomUUID()}`
    const configuration = { providerType: 'oidc', oidcIssuer: issuer, oidcClientId: 'synthetic-client',
      oidcClientSecret: 'synthetic-sealed-value', oidcScopes: ['openid'], requireGroups: [] as string[] }
    await operator.query('BEGIN')
    try {
      await operator.query(`INSERT INTO user_management.users(user_id,email,is_active,lifecycle_state) VALUES($1,$2,true,'active')`,
        [user, `${user}@synthetic.invalid`])
      await operator.query(`INSERT INTO public.sso_providers(id,organization_id,name,provider_type,attribute_mapping,auto_provision,just_in_time_provisioning,enabled,created_by,active_version,approved_by,approved_at,
        oidc_issuer,oidc_client_id,oidc_client_secret,oidc_scopes,require_groups)
        VALUES($1,$2,'Synthetic native proof','oidc','{}'::jsonb,false,false,true,'synthetic-author',1,'synthetic-approver',statement_timestamp(),$3,$4,$5,$6,$7)`,
      [ids.provider, input.organizationId, issuer, configuration.oidcClientId, configuration.oidcClientSecret, configuration.oidcScopes, configuration.requireGroups])
      await operator.query(`INSERT INTO public.sso_provider_versions(id,organization_id,provider_id,version,configuration,created_by)
        VALUES($1,$2,$3,1,$4,'synthetic-author')`, [randomUUID(), input.organizationId, ids.provider, configuration])
      await operator.query(`INSERT INTO public.sso_oidc_attempts(id,organization_id,provider_id,provider_version,state_hash,nonce_hash,
        encrypted_nonce,encrypted_code_verifier,return_path,expires_at,claimed_at,consumed_at)
        VALUES($1,$2,$3,1,$4,$5,'synthetic','synthetic','/',statement_timestamp()+interval '5 minutes',statement_timestamp()-interval '1 second',statement_timestamp())`,
      [ids.attempt, input.organizationId, ids.provider, randomBytes(32).toString('hex'), randomBytes(32).toString('hex')])
      const verified = (await operator.query(`INSERT INTO public.platform_identity_bindings(id,provider,provider_subject,platform_user_id,state,verified_at,provisioned_by)
        VALUES($1,$2,$3,$4,'active',statement_timestamp(),'synthetic-author') RETURNING verified_at::text`,
      [ids.binding, `ue-oidc:${ids.provider}`, subject, user])).rows[0].verified_at
      const provider = `ue-oidc:${ids.provider}`
      await operator.query(`INSERT INTO user_management.user_sessions(session_id,user_id,organization_id,session_token,device_info,expires_at)
        VALUES($1,$2,$3,$4,$5,statement_timestamp()+interval '10 minutes')`,
      [ids.session, user, input.organizationId, randomBytes(32).toString('hex'), { purpose: 'external-provider-session-v1', externalAuthority: {
        kind: 'union-eyes-oidc-v1', attemptId: ids.attempt, providerId: ids.provider, providerVersion: 1, bindingId: ids.binding, bindingVerifiedAt: verified,
        providerIdentitySha256: createHash('sha256').update(`${Buffer.byteLength(provider)}:${provider}${subject}`).digest('hex') } }])
      await operator.query('COMMIT')
    } catch (error) { await operator.query('ROLLBACK'); throw error }
    const insert = `INSERT INTO public.ue_sso_session_authorizations(session_id,attempt_id,organization_id,provider_id,provider_version,user_id)
      VALUES($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,$6)`
    const tuple = [ids.session, ids.attempt, input.organizationId, ids.provider, 1, user]
    const completion = async () => (await system.query(`SELECT revoked_at IS NULL AS live,
      public.ue_oidc_session_tuple_current(session_id,attempt_id,organization_id,provider_id,provider_version,user_id) AS tuple
      FROM public.ue_sso_session_authorizations WHERE session_id=$1`, [ids.session])).rows
    await rolledBack(async () => {
      const inexact = refusal('P0001', 'SSO_COMPLETION_EXACT_CURRENT_TUPLE_REQUIRED')
      for (const [index, value] of [[0, randomUUID()], [1, randomUUID()], [2, randomUUID()], [3, randomUUID()], [4, 2], [5, 'another-user']] as const)
        await refused(insert, tuple.map((actual, at) => at === index ? value : actual), inexact)
      cases.push('EVERY_TUPLE_SUBSTITUTION_REFUSED')
      assert.equal((await system.query(insert, tuple)).rowCount, 1)
      assert.deepEqual(await completion(), [{ live: true, tuple: true }])
      cases.push('EXACT_CURRENT_TUPLE_COMPLETION_INSERTED')
      const immutable = refusal('P0001', 'SSO_COMPLETION_DENY_ONLY_IMMUTABLE')
      await refused(`UPDATE public.ue_sso_session_authorizations SET user_id='another-user',revoked_at=statement_timestamp() WHERE session_id=$1`, [ids.session], immutable)
      assert.equal((await system.query('UPDATE public.ue_sso_session_authorizations SET revoked_at=statement_timestamp() WHERE session_id=$1', [ids.session])).rowCount, 1)
      assert.deepEqual(await completion(), [{ live: false, tuple: true }])
      cases.push('EXACT_REVOCATION_RECORDED')
      await refused('UPDATE public.ue_sso_session_authorizations SET revoked_at=NULL WHERE session_id=$1', [ids.session], immutable)
      cases.push('REACTIVATION_AND_IDENTITY_CHANGE_REFUSED')
    })
  }
}
