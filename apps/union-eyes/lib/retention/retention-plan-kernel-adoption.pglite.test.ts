import { installPrivateGovernanceFixture } from '@/db/__tests__/private-governance-testkit'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { freshDb, kit } from '@/db/__tests__/authority-kernel-testkit'
import { ORG, U } from '@/db/__tests__/authority-kernel-harness'
import { appendInstrumentVersion, approveInstrumentVersion, readInstrumentHistory } from '@/lib/authority/store/governance-instruments'
import { recordApprovalDecision } from '@/lib/authority/store/mutations'
import { asRlsTx } from '@/lib/authority/store/audit'
import { appendCanonicalAuditLog } from '@/lib/audit/canonical-audit-chain'
import type { SqlExecutor } from '@/lib/authority/store/executor'
import { retentionExecutionPlanSchema } from './retention-execution-plan-contract'
import { compileScheduledInboundExpirySql } from '@/db/auth/scheduled-inbound-expiry-provisioning'
import { RETENTION_DECISION_FENCE } from '@/db/auth/retention-decision-fence'
import { compileGuardFunction } from '@/db/auth/physical-guard-catalog'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/pglite'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { runScheduledInboundExpiry } from './scheduled-inbound-expiry'
import { dispatchAdoptedRetentionPlans } from './scheduled-retention-dispatch'

vi.mock('@/lib/auth/canonical-bootstrap', () => ({ currentStateContextEnabled: () => true }))

// The scheduled caller opens its own system transactions; here each one is a real system-role transaction on this database.
vi.mock('@/lib/db/system-transaction-scope', () => ({ withSystemContext: (work: (tx: RLSTx) => Promise<unknown>) => asSystem(work) }))

let db: PGlite
const asSystem = <T>(work: (tx: RLSTx) => Promise<T>) => k.asAdmin(() => db.transaction(async tx => {
  await tx.exec("SET LOCAL ROLE union_eyes_system; SET LOCAL app.current_org_id=''; SET LOCAL app.current_user_id=''")
  return work(drizzle(tx as unknown as PGlite) as unknown as RLSTx)
}))
let k: ReturnType<typeof kit>
const key = 'retention-execution-plan'
const plan = () => ({ schema: 'ue.retention-execution-plan.v1', organizationId: ORG,
  purpose: 'Synthetic institution-authorized inbound payload expiry',
  notBefore: new Date(Date.now() - 60_000).toISOString(), expiresAt: new Date(Date.now() + 3 * 3_600_000).toISOString(),
  entries: [{ organizationId: ORG, sourceId: randomUUID(), policyVersionId: randomUUID(), runId: randomUUID() }] })
const audit = (tx: SqlExecutor) => (entry: Parameters<typeof appendCanonicalAuditLog>[1]) => appendCanonicalAuditLog(asRlsTx(tx), entry).then(() => undefined)
const append = (content: unknown = plan(), instrumentKey = key) => k.as(U.president)(tx => appendInstrumentVersion(tx, k.deps, {
  organizationId: ORG, authorUserId: U.president, kind: 'policy', key: instrumentKey, content,
  sourceInstrument: 'Synthetic institution resolution', approval: 'kernel', namedApproverIds: [U.vp],
}, audit(tx)))
const approve = (id: string, instrumentKey = key) => k.as(U.president)(tx => approveInstrumentVersion(tx, k.deps, {
  organizationId: ORG, actorUserId: U.president, kind: 'policy', key: instrumentKey, versionId: id, approval: 'kernel',
}, audit(tx)))

beforeAll(async () => {
  db = await freshDb({ canonicalAudit: true })
  k = kit(db)
  await k.asAdmin(async () => {
    await db.exec(`CREATE TABLE organizations(id uuid PRIMARY KEY); INSERT INTO organizations VALUES ('${ORG}')`)
    await db.exec(readFileSync(new URL('../../db/migrations-platform/0093_governance_instrument_versions.sql', import.meta.url), 'utf8'))
    await db.exec(`SELECT ue_create_direct_org_rls_policy('ue_governance_instrument_versions');
      GRANT SELECT,INSERT,UPDATE ON ue_governance_instrument_versions TO union_eyes_runtime`)
    await installPrivateGovernanceFixture(db)
    await db.exec(`CREATE TABLE ue_operational_incidents(id uuid PRIMARY KEY,organization_id uuid,kind text,status text,privacy_review jsonb,
      CONSTRAINT ue_operational_incidents_privacy_close_check CHECK(true));
      CREATE TABLE ingestion_batches(id uuid PRIMARY KEY,created_by text);
      CREATE TABLE ue_ingestion_reconciliation_items(id uuid PRIMARY KEY);
      CREATE TABLE ue_integration_inbound_deliveries(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),organization_id uuid NOT NULL,
        source_id uuid NOT NULL,status text NOT NULL,executed_at timestamptz NOT NULL,payload jsonb NOT NULL,
        payload_expired_at timestamptz,payload_expired_by text,payload_digest text NOT NULL);`)
    await db.exec(readFileSync(new URL('../../db/migrations-platform/0128_governed_retention_and_privacy_notices.sql', import.meta.url), 'utf8'))
    await db.exec(`CREATE TRIGGER ue_integration_delivery_guard BEFORE UPDATE OR DELETE ON ue_integration_inbound_deliveries
      FOR EACH ROW EXECUTE FUNCTION public.ue_integration_delivery_guard()`)
    for (const table of ['ue_legal_holds','ue_integration_inbound_deliveries','ue_retention_dispositions'])
      await db.exec(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY; ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`)
    for (const statement of [...RETENTION_DECISION_FENCE.functions.flatMap(compileGuardFunction), ...RETENTION_DECISION_FENCE.triggers.map(trigger => trigger.definition)])
      await db.exec(statement)
    await db.transaction(async tx => { await tx.exec(compileScheduledInboundExpirySql()) })
    // The installed catalogue grants the system role SELECT here; the private-governance policy still hides the plan.
    await db.exec('GRANT SELECT ON ue_governance_instrument_versions TO union_eyes_system')
    // Mirrors the central bootstrap's machine audit admission; the kernel fixture otherwise admits only runtime actors.
    await db.exec(`GRANT INSERT ON audit_logs TO union_eyes_system;
      CREATE POLICY synthetic_inbound_machine_audit ON audit_logs FOR INSERT TO union_eyes_system
      WITH CHECK(user_id IS NULL AND action='retention.inbound.scheduled')`)
  })
}, 30_000)
afterAll(async () => db?.close())

it('adopts the exact plan through stored request, real kernel vote, independent approval and canonical audit', async () => {
  const content = plan()
  expect(retentionExecutionPlanSchema.safeParse(content).success).toBe(true)
  const proposed = await append(content)
  await expect(approve(proposed.versionId)).rejects.toThrow('APPROVAL_NOT_SATISFIED')
  await expect(k.as(U.president)(tx => recordApprovalDecision(tx, k.deps, {
    organizationId: ORG, approvalRequestId: proposed.approvalRequestId!, approverUserId: U.president, decision: 'approved',
  }))).rejects.toThrow()
  const voted = await k.as(U.vp)(tx => recordApprovalDecision(tx, k.deps, {
    organizationId: ORG, approvalRequestId: proposed.approvalRequestId!, approverUserId: U.vp, decision: 'approved',
  }))
  expect(voted.kernel).toMatchObject({ effect: 'allow', authorityLineUserId: U.vp })
  await expect(approve(proposed.versionId)).resolves.toMatchObject({ versionId: proposed.versionId, approvedBy: U.vp })
  const history = await k.as(U.president)(tx => readInstrumentHistory(tx, { organizationId: ORG, kind: 'policy', key }))
  expect(history.current).toMatchObject({ id: proposed.versionId, content, contentSha256: proposed.contentSha256, approvalRequestId: proposed.approvalRequestId })
})

it('refuses adoption if the independent approver loses membership after the real vote', async () => {
  const proposed = await append()
  await k.as(U.vp)(tx => recordApprovalDecision(tx, k.deps, {
    organizationId: ORG, approvalRequestId: proposed.approvalRequestId!, approverUserId: U.vp, decision: 'approved',
  }))
  await k.asAdmin(() => db.query('UPDATE user_management.organization_users SET is_active=false WHERE organization_id=$1 AND user_id=$2', [ORG, U.vp]))
  try { await expect(approve(proposed.versionId)).rejects.toThrow('APPROVAL_NOT_SATISFIED') }
  finally { await k.asAdmin(() => db.query('UPDATE user_management.organization_users SET is_active=true WHERE organization_id=$1 AND user_id=$2', [ORG, U.vp])) }
})

it('executes only the exact real-kernel-adopted tuple through the fenced SQL primitive and replays after supersession', async () => {
  const sourceId = randomUUID()
  const policy = await append({ schema: 'ue.retention.v1', basis: 'Synthetic institution resolution',
    classes: { inbound_payload: { retainDays: 200 } }, scheduledInboundSourceId: sourceId }, 'retention')
  await k.as(U.vp)(tx => recordApprovalDecision(tx, k.deps, {
    organizationId: ORG, approvalRequestId: policy.approvalRequestId!, approverUserId: U.vp, decision: 'approved',
  }))
  await approve(policy.versionId, 'retention')
  const input = { organizationId: ORG, sourceId, policyVersionId: policy.versionId, runId: randomUUID() }
  const content = { ...plan(), entries: [input] }
  const adopted = await append(content)
  await k.as(U.vp)(tx => recordApprovalDecision(tx, k.deps, {
    organizationId: ORG, approvalRequestId: adopted.approvalRequestId!, approverUserId: U.vp, decision: 'approved',
  }))
  await approve(adopted.versionId)
  const run = (entry = input) => asSystem(tx => runScheduledInboundExpiry(tx, entry))
  await k.asAdmin(() => db.query(`INSERT INTO ue_integration_inbound_deliveries
    (organization_id,source_id,status,executed_at,payload,payload_digest)
    VALUES ($1,$2,'executed',now()-interval '230 days','{"synthetic":true}','synthetic-digest')`, [ORG, sourceId]))
  await expect(run({ ...input, runId: randomUUID() })).rejects.toMatchObject({ cause: { code: '42501' } })
  const receipt = await run()
  expect(receipt).toMatchObject({ receipt: { disposed: 1, executionPlanVersionId: adopted.versionId, executionPlanSha256: adopted.contentSha256 } })
  const nextRunId = randomUUID()
  const replacement = await append({ ...plan(), entries: [{ ...input, runId: nextRunId }] })
  await k.as(U.vp)(tx => recordApprovalDecision(tx, k.deps, {
    organizationId: ORG, approvalRequestId: replacement.approvalRequestId!, approverUserId: U.vp, decision: 'approved',
  }))
  await approve(replacement.versionId)
  await expect(run()).resolves.toEqual({ ...receipt, replayed: true })

  // The system role cannot read the plan; the database names the due run.
  await expect(asSystem(async tx => (await tx.execute(sql`SELECT id FROM ue_governance_instrument_versions WHERE instrument_key=${key}`)).rows)).resolves.toEqual([])
  // The scheduled job finds the plan in force by itself, disposes once under the approved run identity, and repeats harmlessly.
  await k.asAdmin(() => db.query(`INSERT INTO ue_integration_inbound_deliveries
    (organization_id,source_id,status,executed_at,payload,payload_digest)
    VALUES ($1,$2,'executed',now()-interval '230 days','{"synthetic":"second"}','synthetic-digest-2')`, [ORG, sourceId]))
  await expect(dispatchAdoptedRetentionPlans()).resolves.toMatchObject({ plans: 1, attempted: 1, recorded: 1, disposed: 1, replayed: 0, failures: [] })
  await expect(dispatchAdoptedRetentionPlans()).resolves.toMatchObject({ plans: 1, recorded: 1, disposed: 0, replayed: 1, failures: [] })
  const evidence = await k.asAdmin(() => db.query(`SELECT
    (SELECT count(*)::int FROM ue_integration_inbound_deliveries WHERE payload_expired_at IS NULL) AS remaining,
    (SELECT count(*)::int FROM audit_logs WHERE action='retention.inbound.scheduled' AND details->>'runId'=$1) AS audited`, [nextRunId]))
  expect(evidence.rows).toEqual([{ remaining: 0, audited: 1 }])
})
