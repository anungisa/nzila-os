import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite, type Transaction } from '@electric-sql/pglite'
import type { SQLWrapper } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/pglite'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { compileCanonicalAuditFamilySql } from '@/db/auth/canonical-audit-head-authority'
import { AUDIT_AUTHOR_GUARDS } from '@/db/auth/audit-author-guards'
import { compileGuardFunction } from '@/db/auth/physical-guard-catalog'
import { RETENTION_DECISION_FENCE, RETENTION_DECISION_LOCK_PREFIX } from '@/db/auth/retention-decision-fence'
import {
  compileScheduledInboundExpiryRoleSql, compileScheduledInboundExpirySql, scheduledInboundExpiryViolations,
  SCHEDULED_INBOUND_EXPIRY_CATALOG_QUERY,
} from '@/db/auth/scheduled-inbound-expiry-provisioning'
import { SCHEDULED_INBOUND_ACTION, SCHEDULED_INBOUND_ACTOR, SCHEDULED_INBOUND_SIGNATURE } from '@/db/auth/scheduled-inbound-expiry-routine'
import { canonicalAuditContentHash } from '@/lib/audit/canonical-audit-chain'
import { instrumentContentHash } from '@/lib/authority/store/governance-instruments'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { runScheduledInboundExpiry } from './scheduled-inbound-expiry'

vi.mock('@/lib/auth/canonical-bootstrap', () => ({ currentStateContextEnabled: () => true }))

let pg: PGlite
let org: string, foreignOrg: string, source: string
const digest = 'a'.repeat(64)
const migration = (file: string) => readFileSync(new URL(`../../db/migrations-platform/${file}`, import.meta.url), 'utf8')
type Input = Parameters<typeof runScheduledInboundExpiry>[1]
const invocation = (policyVersionId: string): Input => ({ organizationId: org, sourceId: source, policyVersionId, runId: randomUUID() })

// Reduced SQL privilege fixture. The separate kernel-adoption cohort proves the real append/vote/approve ceremony.
async function adoptPlan(entries: Input[], override: Record<string, unknown> = {}) {
  const id = randomUUID(), request = randomUUID()
  const content = { schema: 'ue.retention-execution-plan.v1', organizationId: org,
    purpose: 'Synthetic governed inbound payload expiry', notBefore: new Date(Date.now() - 60_000).toISOString(),
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(), entries, ...override }
  await pg.query(`INSERT INTO ue_governance_instrument_versions
    (id,organization_id,instrument_kind,instrument_key,version,content,content_sha256,authored_by,approval_request_id)
    SELECT $1,$2,'policy','retention-execution-plan',coalesce(max(version),0)+1,$3,$4,'proposer',$5
    FROM ue_governance_instrument_versions WHERE organization_id=$2 AND instrument_key='retention-execution-plan'`,
  [id, org, JSON.stringify(content), instrumentContentHash(content), request])
  await pg.query(`INSERT INTO ue_authority_approval_requests VALUES ($1,$2,'satisfied','instrument_version',$3,'proposer','proposer')`, [request, org, id])
  await pg.query(`INSERT INTO ue_authority_approval_decisions VALUES ($1,$2,'approved','reviewer','reviewer')`, [org, request])
  await pg.query(`UPDATE ue_governance_instrument_versions SET approved_at=clock_timestamp(),approved_by='reviewer' WHERE id=$1`, [id])
  return id
}
async function authorizedInvocation(policy: string) {
  const input = invocation(policy)
  await adoptPlan([input])
  return input
}

function asRole<T>(role: 'union_eyes_system' | 'union_eyes_runtime', job: (tx: Transaction) => Promise<T>) {
  return pg.transaction(async tx => {
    await tx.exec(`SET LOCAL ROLE ${role}`)
    return job(tx)
  })
}
const execute = ({ organizationId, sourceId, policyVersionId, runId }: Input, tx: Transaction) =>
  tx.query<{ receipt: Record<string, unknown> | null }>(
    'SELECT public.ue_run_scheduled_inbound_expiry($1,$2,$3,$4) AS receipt', [organizationId, sourceId, policyVersionId, runId],
  ).then(result => result.rows[0].receipt)

const run = (input: Input, signal?: AbortSignal) =>
  asRole('union_eyes_system', tx => runScheduledInboundExpiry(drizzle(tx as unknown as PGlite) as unknown as RLSTx, input, signal))

async function approvePolicy(version: number, { optIn = true, approved = true, days = 200, approver = 'reviewer' } = {}) {
  const id = randomUUID()
  const content = {
    schema: 'ue.retention.v1', basis: 'Synthetic policy evidence', classes: { inbound_payload: { retainDays: days } },
    ...(optIn ? { scheduledInboundSourceId: source } : {}),
  }
  await pg.query(`INSERT INTO public.ue_governance_instrument_versions
    (id,organization_id,instrument_kind,instrument_key,version,content,content_sha256,authored_by)
    VALUES ($1,$2,'policy','retention',$3,$4,$5,'proposer')`, [id, org, version, JSON.stringify(content), instrumentContentHash(content)])
  if (approved) await pg.query(`UPDATE public.ue_governance_instrument_versions SET approved_at=clock_timestamp(),approved_by=$2 WHERE id=$1`, [id, approver])
  return id
}

const addDeliveries = (count: number, age = 230, deliveryOrg = org, deliverySource = source, status = 'executed') =>
  pg.query<{ id: string }>(`INSERT INTO public.ue_integration_inbound_deliveries
    (organization_id,source_id,status,executed_at,payload,payload_digest)
    SELECT $1,$2,$5,clock_timestamp()-make_interval(days=>$4),'{"synthetic":true}','retained-digest'
    FROM generate_series(1,$3) RETURNING id`, [deliveryOrg, deliverySource, count, age, status]).then(result => result.rows.map(row => row.id))

const counts = async () => (await pg.query(`SELECT
  (SELECT count(*)::int FROM public.ue_retention_dispositions) AS receipts,
  (SELECT count(*)::int FROM public.audit_logs) AS audits,
  (SELECT count(*)::int FROM public.ue_integration_inbound_deliveries WHERE payload_expired_at IS NOT NULL) AS expired`)).rows[0]

beforeAll(async () => {
  pg = new PGlite()
  await pg.exec(`
    CREATE ROLE ue_v2_owner NOLOGIN;
    CREATE ROLE union_eyes_runtime NOLOGIN;
    CREATE ROLE union_eyes_system NOLOGIN;
    CREATE ROLE nzila_auth_org_authority_reader NOLOGIN NOINHERIT;
    CREATE SCHEMA user_management;
    GRANT USAGE ON SCHEMA user_management TO nzila_auth_org_authority_reader;
    CREATE FUNCTION user_management.auth_business_org_authorized(uuid,text[]) RETURNS boolean
      LANGUAGE sql STABLE AS $$SELECT false$$;
    CREATE TABLE organizations(id uuid PRIMARY KEY);
    CREATE TABLE ue_authority_approval_requests(id uuid PRIMARY KEY,organization_id uuid,status text,subject_type text,
      subject_id uuid,proposed_by text,subject_author_id text);
    CREATE TABLE ue_authority_approval_decisions(organization_id uuid,approval_request_id uuid,decision text,
      approver_user_id text,authority_line_user_id text);
    CREATE TABLE ue_operational_incidents(id uuid PRIMARY KEY, organization_id uuid, kind text, status text, privacy_review jsonb,
      CONSTRAINT ue_operational_incidents_privacy_close_check CHECK (true));
    CREATE TABLE ingestion_batches(id uuid PRIMARY KEY, created_by text);
    CREATE TABLE ue_ingestion_reconciliation_items(id uuid PRIMARY KEY);
    CREATE TABLE ue_integration_inbound_deliveries(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL, source_id uuid NOT NULL, status text NOT NULL, executed_at timestamptz NOT NULL,
      payload jsonb NOT NULL, payload_expired_at timestamptz, payload_expired_by text, payload_digest text NOT NULL);
    CREATE TRIGGER ue_integration_delivery_guard BEFORE UPDATE OR DELETE ON ue_integration_inbound_deliveries
      FOR EACH ROW EXECUTE FUNCTION suppress_redundant_updates_trigger();
    CREATE TABLE audit_logs (id uuid PRIMARY KEY, audit_id uuid NOT NULL, created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL,
      organization_id uuid, resource_id varchar(255), resource_type varchar(255), action varchar(100), user_id varchar(255),
      ip_address inet, user_agent text, correlation_id uuid, details jsonb, changes jsonb, content_hash text, previous_hash text);
    ALTER TABLE audit_logs OWNER TO ue_v2_owner;
    GRANT INSERT ON audit_logs TO union_eyes_system;
    CREATE POLICY synthetic_audit_system ON audit_logs FOR INSERT TO union_eyes_system WITH CHECK (user_id IS NULL);
  `)
  await pg.exec(migration('0093_governance_instrument_versions.sql'))
  await pg.exec(migration('0128_governed_retention_and_privacy_notices.sql'))
  await pg.exec(`DROP TRIGGER ue_integration_delivery_guard ON public.ue_integration_inbound_deliveries;
    CREATE TRIGGER ue_integration_delivery_guard BEFORE UPDATE OR DELETE ON public.ue_integration_inbound_deliveries
      FOR EACH ROW EXECUTE FUNCTION public.ue_integration_delivery_guard();`)
  for (const table of [...RETENTION_DECISION_FENCE.tables.filter(table => table !== 'ue_ingestion_reconciliation_items'), 'ue_retention_dispositions', 'audit_logs',
    'ue_authority_approval_requests', 'ue_authority_approval_decisions'])
    await pg.exec(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY; ALTER TABLE public.${table} FORCE ROW LEVEL SECURITY;`)
  for (const contract of [RETENTION_DECISION_FENCE, AUDIT_AUTHOR_GUARDS])
    for (const statement of [...contract.functions.flatMap(compileGuardFunction), ...contract.triggers.map(trigger => trigger.definition)])
      await pg.exec(statement)
  await pg.exec(compileCanonicalAuditFamilySql())
  await pg.transaction(async tx => {
    await tx.exec(compileScheduledInboundExpiryRoleSql())
    await tx.exec(compileScheduledInboundExpirySql())
  })
  expect(scheduledInboundExpiryViolations((await pg.query<Record<string, unknown>>(SCHEDULED_INBOUND_EXPIRY_CATALOG_QUERY)).rows)).toEqual([])
  expect((await pg.query(`SELECT
    has_function_privilege('union_eyes_system','public.${SCHEDULED_INBOUND_SIGNATURE}','EXECUTE') AS system_executable,
    has_function_privilege('union_eyes_runtime','public.${SCHEDULED_INBOUND_SIGNATURE}','EXECUTE') AS tenant_executable,
    has_schema_privilege('ue_inbound_expiry_owner','public','CREATE') AS owner_create,
    has_table_privilege('ue_inbound_expiry_owner','public.ue_integration_inbound_deliveries','UPDATE') AS owner_table_update`)).rows[0])
    .toEqual({ system_executable: true, tenant_executable: false, owner_create: false, owner_table_update: false })
}, 30_000)

afterAll(async () => pg?.close())
beforeEach(async () => {
  await pg.exec('TRUNCATE ue_legal_holds,ue_governance_instrument_versions,ue_integration_inbound_deliveries,ue_retention_dispositions,audit_logs,ue_authority_approval_requests,ue_authority_approval_decisions;')
  org = randomUUID()
  foreignOrg = randomUUID()
  source = randomUUID()
  await pg.query('INSERT INTO organizations VALUES ($1),($2)', [org, foreignOrg])
})

it('requires the current independently approved opted-in source and actual policy term; never falls back to the floor', async () => {
  await addDeliveries(1)
  const disabled = await approvePolicy(1, { optIn: false })
  await expect(run(invocation(disabled))).resolves.toBeNull()
  const pending = await approvePolicy(2, { approved: false })
  await expect(run(invocation(pending))).resolves.toBeNull()
  const belowFloor = await approvePolicy(3, { days: 179 })
  await expect(run(invocation(belowFloor))).resolves.toBeNull()
  await expect(approvePolicy(4, { approver: 'proposer' })).rejects.toMatchObject({
    constraint: 'ue_governance_instrument_versions_independent_ck',
  })
  const active = invocation(await approvePolicy(5, { days: 400 }))
  await adoptPlan([active])
  await expect(run({ ...active, organizationId: foreignOrg })).resolves.toBeNull()
  await expect(run({ ...active, sourceId: randomUUID() })).resolves.toBeNull()
  expect(await counts()).toEqual({ receipts: 0, audits: 0, expired: 0 })
  await expect(run(active)).resolves.toMatchObject({ receipt: { eligible: 0, disposed: 0, retainDays: 400 } })
})

it('expires one bounded batch with an exact hash-chained audit; idempotently replays after opt-out', async () => {
  const input = await authorizedInvocation(await approvePolicy(1))
  await addDeliveries(101)
  const untouched = [
    ...await addDeliveries(1, 190), ...await addDeliveries(1, 230, org, source, 'pending'),
    ...await addDeliveries(1, 230, org, randomUUID()), ...await addDeliveries(1, 230, foreignOrg),
  ]
  const result = await run({ ...input, organizationId: org.toUpperCase(), runId: input.runId.toUpperCase() })
  const [policy] = (await pg.query<{ content_sha256: string }>(
    'SELECT content_sha256 FROM ue_governance_instrument_versions WHERE id=$1', [input.policyVersionId],
  )).rows
  expect(result).toMatchObject({ receipt: { policySource: 'adopted:v1', policyContentSha256: policy.content_sha256, retainDays: 200,
    eligible: 100, disposed: 100, held: 0 }, replayed: false, disposition: 'expire', cryptographicErasure: false })
  const second = await run(await authorizedInvocation(input.policyVersionId))
  expect(second).toMatchObject({ receipt: { eligible: 1, disposed: 1 } })
  const [{ rows: audits }, { rows: retained }] = await Promise.all([
    pg.query<{ id: string; user_id: string | null; organization_id: string; resource_id: string; action: string; resource_type: string;
      details: Record<string, unknown>; previous_hash: string | null; content_hash: string }>('SELECT * FROM audit_logs ORDER BY created_at'),
    pg.query(`SELECT count(*)::int AS kept FROM ue_integration_inbound_deliveries
      WHERE id=ANY($1::uuid[]) AND payload='{"synthetic":true}' AND payload_digest='retained-digest' AND payload_expired_at IS NULL`, [untouched]),
  ])
  expect(audits[0]).toMatchObject({ id: result?.receipt.id, user_id: null, organization_id: org, resource_id: result?.receipt.id,
    action: SCHEDULED_INBOUND_ACTION, resource_type: 'ue_retention_dispositions', previous_hash: null })
  expect(audits[0].details).toEqual({ ...result?.receipt, actor: SCHEDULED_INBOUND_ACTOR, sourceId: source, policyVersionId: input.policyVersionId,
    runId: input.runId, disposition: 'expire', cryptographicErasure: false })
  expect(audits[1].previous_hash).toBe(audits[0].content_hash)
  for (const audit of audits) expect(audit.content_hash).toBe(canonicalAuditContentHash({
    action: audit.action, resourceType: audit.resource_type, resourceId: audit.resource_id, userId: '', correlationId: '',
    details: audit.details, previousHash: audit.previous_hash,
  }))
  expect(retained).toEqual([{ kept: 4 }])
  expect((await pg.query(`SELECT count(*)::int AS markers FROM ue_integration_inbound_deliveries
    WHERE payload_expired_at IS NOT NULL AND payload='{}' AND payload_digest='retained-digest'
      AND payload_expired_by='${SCHEDULED_INBOUND_ACTOR}'`)).rows).toEqual([{ markers: 101 }])
  await expect(pg.query("UPDATE audit_logs SET details='{}' WHERE id=$1", [result?.receipt.id]))
    .rejects.toThrow('UE_INBOUND_EXPIRY_AUDIT_APPEND_ONLY')
  await approvePolicy(2, { optIn: false })
  await expect(run(invocation(input.policyVersionId))).resolves.toBeNull()
  await expect(run(input)).resolves.toEqual({ ...result, replayed: true, dueRemaining: false })
  expect(await counts()).toEqual({ receipts: 2, audits: 2, expired: 101 })
})

it('uses the exact organization fence and never rewrites a held receipt after an independent release', async () => {
  const input = await authorizedInvocation(await approvePolicy(1))
  await addDeliveries(1)
  const hold = randomUUID()
  await pg.transaction(async tx => {
    await tx.exec(`SET LOCAL app.current_user_id='proposer'`)
    await tx.query(`INSERT INTO ue_legal_holds (id,organization_id,data_classes,resource_ids,reason,legal_authority,placed_by)
      VALUES ($1,$2,ARRAY['inbound_payload'],ARRAY[$3::uuid],'Synthetic preservation rule','Test authority','proposer')`, [hold, org, source])
  })
  const result = await asRole('union_eyes_system', async tx => {
    await tx.query(`SELECT set_config('ue.inbound_expiry_org',$1,true)`, [foreignOrg])
    const held = await runScheduledInboundExpiry(drizzle(tx as unknown as PGlite) as unknown as RLSTx, input)
    expect((await tx.query(`SELECT current_setting('ue.inbound_expiry_org') AS restored`)).rows).toEqual([{ restored: foreignOrg }])
    const locks = await tx.query(`SELECT 1 FROM pg_locks WHERE locktype='advisory' AND pid=pg_backend_pid() AND granted
      AND ((classid::bigint<<32)|objid::bigint)=hashtextextended($1,0)`, [`${RETENTION_DECISION_LOCK_PREFIX}${org}`])
    expect(locks.rows).toHaveLength(1)
    return held
  })
  expect(result).toMatchObject({ receipt: { eligible: 1, disposed: 0, held: 1 } })
  await pg.transaction(async tx => {
    await tx.exec(`SET LOCAL app.current_user_id='reviewer'`)
    await tx.query(`UPDATE ue_legal_holds SET released_by='reviewer',released_at=clock_timestamp(),
      release_reason='Synthetic independent release' WHERE id=$1`, [hold])
  })
  // The receipt keeps saying what happened under the hold; the answer says the hold no longer explains what is left.
  expect(result).toMatchObject({ dueRemaining: true, onHold: true })
  await expect(run(input)).resolves.toEqual({ ...result, replayed: true, onHold: false })
  await expect(run(await authorizedInvocation(input.policyVersionId))).resolves.toMatchObject({ receipt: { eligible: 1, disposed: 1, held: 0 }, dueRemaining: false, onHold: false })
  expect(await counts()).toEqual({ receipts: 2, audits: 2, expired: 1 })
})

it('refuses tenant and bound or fixed-snapshot callers; rejects missing and mismatched audits', async () => {
  const input = await authorizedInvocation(await approvePolicy(1))
  await addDeliveries(1)
  await expect(asRole('union_eyes_runtime', tx => execute(input, tx))).rejects.toMatchObject({ code: '42501' })
  for (const setting of ["SET LOCAL app.current_user_id='proposer'", 'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ']) {
    await expect(asRole('union_eyes_system', async tx => {
      await tx.exec(setting)
      return execute(input, tx)
    })).rejects.toMatchObject({ code: '42501' })
  }
  await expect(asRole('union_eyes_system', tx => tx.query('SELECT payload FROM public.ue_integration_inbound_deliveries')))
    .rejects.toMatchObject({ code: '42501' })
  for (const table of ['ue_authority_approval_requests', 'ue_authority_approval_decisions'])
    await expect(asRole('union_eyes_system', tx => tx.query(`SELECT * FROM public.${table}`)))
      .rejects.toMatchObject({ code: '42501' })
  await expect(asRole('union_eyes_system', tx => execute(input, tx))).rejects.toThrow('UE_INBOUND_EXPIRY_AUDIT_REQUIRED')
  await expect(asRole('union_eyes_system', async tx => {
    const receipt = await execute(input, tx)
    await tx.query(`INSERT INTO public.audit_logs
      (id,audit_id,created_at,updated_at,organization_id,resource_id,resource_type,action,details,content_hash)
      VALUES ($1::uuid,gen_random_uuid(),now(),now(),$2,$1::uuid::text,'ue_retention_dispositions',$3,$4,$5)`,
      [receipt?.id, org, SCHEDULED_INBOUND_ACTION, JSON.stringify({ sourceId: source, policyVersionId: randomUUID(), runId: input.runId }), digest])
  })).rejects.toThrow('UE_INBOUND_EXPIRY_AUDIT_IDENTITY_REQUIRED')
  expect(await counts()).toEqual({ receipts: 0, audits: 0, expired: 0 })
})

it('rolls back interruption and database audit failure, then can retry without duplicate dispositions', async () => {
  const input = await authorizedInvocation(await approvePolicy(1))
  await addDeliveries(1)
  const abort = new AbortController()
  abort.abort(new Error('canceled before dispatch'))
  await expect(run(input, abort.signal)).rejects.toThrow('canceled before dispatch')
  const abortAfterDispatch = new AbortController()
  await expect(asRole('union_eyes_system', async tx => {
    const db = drizzle(tx as unknown as PGlite)
    const dispatch = async (query: SQLWrapper | string) => {
      const result = await db.execute(query)
      abortAfterDispatch.abort(new Error('canceled after dispatch'))
      return result
    }
    return runScheduledInboundExpiry({ execute: dispatch } as unknown as RLSTx, input, abortAfterDispatch.signal)
  })).rejects.toThrow('canceled after dispatch')
  await expect(asRole('union_eyes_system', async tx => {
    await execute(input, tx)
    throw new Error('interrupted between expiry and audit')
  })).rejects.toThrow('interrupted between expiry and audit')
  await pg.exec(`CREATE FUNCTION public.synthetic_audit_cancel() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE query_canceled USING MESSAGE='controlled audit cancellation'; END $$;
    CREATE TRIGGER synthetic_audit_cancel BEFORE INSERT ON public.audit_logs FOR EACH ROW EXECUTE FUNCTION public.synthetic_audit_cancel();`)
  try {
    await expect(run(input)).rejects.toMatchObject({ cause: { code: '57014' } })
    expect(await counts()).toEqual({ receipts: 0, audits: 0, expired: 0 })
  } finally {
    await pg.exec('DROP TRIGGER synthetic_audit_cancel ON public.audit_logs; DROP FUNCTION public.synthetic_audit_cancel();')
  }
  await expect(run(input)).resolves.toMatchObject({ receipt: { disposed: 1 }, replayed: false })
  await expect(run(input)).resolves.toMatchObject({ receipt: { disposed: 1 }, replayed: true })
  expect(await counts()).toEqual({ receipts: 1, audits: 1, expired: 1 })
})

it('dispatches bounded independent transactions, retries the same durable identity and preserves failed policy scopes', async () => {
  const { processScheduledDispositionPlan } = await import('./scheduled-disposition-batch')
  const good = await authorizedInvocation(await approvePolicy(1))
  const refused = { ...good, policyVersionId: randomUUID(), runId: randomUUID() }
  await addDeliveries(205)
  const transaction = <T>(work: (tx: RLSTx) => Promise<T>) => asRole('union_eyes_system', tx => work(drizzle(tx as unknown as PGlite) as unknown as RLSTx))
  const plan = { schema: 'ue.scheduled-disposition-plan.v1' as const, entries: [refused, good] }
  const first = await processScheduledDispositionPlan(transaction, plan)
  expect(first.results.map(result => result.status)).toEqual(['not_executed', 'recorded'])
  expect(first).toMatchObject({ incomplete: true, maximumPrimaryRowsPerEntry: 100, providerDeletionExecuted: false })
  expect(await counts()).toEqual({ receipts: 1, audits: 1, expired: 100 })
  const retry = await processScheduledDispositionPlan(transaction, plan)
  expect(retry.results[1]).toMatchObject({ status: 'recorded', result: { replayed: true, receipt: { disposed: 100 } } })
  expect(await counts()).toEqual({ receipts: 1, audits: 1, expired: 100 })
})

it('requires an exact current kernel-bound plan before a new receipt, while replay remains read-only after replacement', async () => {
  const input = invocation(await approvePolicy(1))
  await addDeliveries(1)
  await expect(run(input)).rejects.toMatchObject({ cause: { message: expect.stringContaining('UE_RETENTION_EXECUTION_PLAN_NOT_CURRENT') } })
  await adoptPlan([{ ...input, runId: randomUUID() }])
  await expect(run(input)).rejects.toMatchObject({ cause: { message: expect.stringContaining('UE_RETENTION_EXECUTION_PLAN_SCOPE_OR_APPROVAL_INVALID') } })
  await adoptPlan([input])
  await pg.exec("UPDATE ue_authority_approval_requests SET status='open'")
  await expect(run(input)).rejects.toMatchObject({ cause: { message: expect.stringContaining('UE_RETENTION_EXECUTION_PLAN_SCOPE_OR_APPROVAL_INVALID') } })
  await adoptPlan([input])
  const result = await run(input)
  expect(result?.receipt.executionPlanVersionId).toBeTypeOf('string')
  expect(result?.receipt.executionPlanSha256).toMatch(/^[a-f0-9]{64}$/)
  await adoptPlan([input], { expiresAt: new Date(Date.now() - 1_000).toISOString() })
  await expect(run(input)).resolves.toEqual({ ...result, replayed: true, dueRemaining: false })
  expect(await counts()).toEqual({ receipts: 1, audits: 1, expired: 1 })
})

it.each([
  ['array entry', { entries: [[]] }], ['null entry', { entries: [null] }],
  ['number entry', { entries: [5] }], ['numeric purpose', { purpose: 12345678901 }],
  ['non-string window', { notBefore: 2026 }], ['non-string expiry', { expiresAt: false }],
  ['overlong window', { notBefore: new Date(Date.now() - 60_000).toISOString(), expiresAt: new Date(Date.now() + 25 * 3_600_000).toISOString() }],
  ['expired window', { expiresAt: new Date(Date.now() - 1_000).toISOString() }],
])('fails closed without a SQL type error for a %s', async (_label, override) => {
  const input = invocation(await approvePolicy(1))
  await addDeliveries(1)
  await adoptPlan([input], override)
  await expect(run(input)).rejects.toMatchObject({ cause: { code: '42501' } })
  expect(await counts()).toEqual({ receipts: 0, audits: 0, expired: 0 })
})

it('names only runs that are due now, reports an unreadable plan, and answers the system role alone', async () => {
  const due = () => asRole('union_eyes_system', async tx => (await tx.query('SELECT organization_id,source_id,policy_version_id,run_id,lapsed FROM public.ue_due_scheduled_inbound_expiry()')).rows)
  await expect(due()).resolves.toEqual([])
  const first = invocation(randomUUID())
  await adoptPlan([first], { notBefore: new Date(Date.now() + 60_000).toISOString() })
  await expect(due()).resolves.toEqual([])
  const current = [invocation(randomUUID()), invocation(randomUUID())]
  await adoptPlan(current)
  expect(await due()).toEqual(current.map(entry => ({ organization_id: org, source_id: source, policy_version_id: entry.policyVersionId, run_id: entry.runId, lapsed: false })))
  await adoptPlan(current, { expiresAt: new Date(Date.now() - 1_000).toISOString() })
  expect(await due()).toEqual(current.map(entry => ({ organization_id: org, source_id: source, policy_version_id: entry.policyVersionId, run_id: entry.runId, lapsed: true })))
  for (const damaged of [{ entries: 'none' }, { entries: [{ sourceId: 'not-an-id' }] }, { entries: [{}] }, { expiresAt: 'soon' }]) {
    await adoptPlan(current, damaged)
    expect(await due()).toEqual([{ organization_id: org, source_id: null, policy_version_id: null, run_id: null, lapsed: false }])
  }
  await expect(asRole('union_eyes_runtime', tx => tx.query('SELECT * FROM public.ue_due_scheduled_inbound_expiry()'))).rejects.toMatchObject({ code: '42501' })
  await expect(asRole('union_eyes_system', async tx => {
    await tx.exec("SELECT set_config('app.current_org_id','" + org + "',true)")
    return tx.query('SELECT * FROM public.ue_due_scheduled_inbound_expiry()')
  })).rejects.toMatchObject({ code: '42501' })
})

it('stops calling a run lapsed once it left a receipt, and says when due records are still there', async () => {
  const lapsed = () => asRole('union_eyes_system', async tx => (await tx.query('SELECT run_id FROM public.ue_due_scheduled_inbound_expiry() WHERE lapsed')).rows)
  const version = await approvePolicy(1)
  await addDeliveries(101)
  const [done, missed] = [invocation(version), invocation(version)]
  await adoptPlan([done, missed])
  await expect(run(done)).resolves.toMatchObject({ receipt: { disposed: 100 }, dueRemaining: true })
  await adoptPlan([done, missed], { expiresAt: new Date(Date.now() - 1_000).toISOString() })
  // One due record is left and nothing holds it, so both runs still need a new plan.
  expect(await lapsed()).toEqual([{ run_id: done.runId }, { run_id: missed.runId }])
  const hold = randomUUID()
  await pg.transaction(async tx => {
    await tx.exec(`SET LOCAL app.current_user_id='proposer'`)
    await tx.query(`INSERT INTO ue_legal_holds (id,organization_id,data_classes,resource_ids,reason,legal_authority,placed_by)
      VALUES ($1,$2,ARRAY['inbound_payload'],ARRAY[$3::uuid],'Synthetic preservation rule','Test authority','proposer')`, [hold, org, source])
  })
  expect(await lapsed()).toEqual([{ run_id: missed.runId }])
  await pg.transaction(async tx => {
    await tx.exec(`SET LOCAL app.current_user_id='reviewer'`)
    await tx.query(`UPDATE ue_legal_holds SET released_by='reviewer',released_at=clock_timestamp(),
      release_reason='Synthetic independent release' WHERE id=$1`, [hold])
  })
  expect(await lapsed()).toEqual([{ run_id: done.runId }, { run_id: missed.runId }])
  await adoptPlan([done, missed])
  await expect(run(missed)).resolves.toMatchObject({ receipt: { disposed: 1 }, dueRemaining: false })
  await expect(run(done)).resolves.toMatchObject({ replayed: true, dueRemaining: false })
  await adoptPlan([done, missed], { expiresAt: new Date(Date.now() - 1_000).toISOString() })
  expect(await lapsed()).toEqual([])
})
