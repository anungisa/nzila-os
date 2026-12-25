import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { sql } from 'drizzle-orm'
import type { DecisionProofAdapterRequest, DecisionRecord } from '@nzila/decision-core'
import { verifyNarRecord, type NarRecord } from '@nzila/nar'

const state = vi.hoisted(() => ({ execute: undefined as unknown,
  tenant: '11111111-1111-4111-8111-111111111111', driverEnvelope: 'rows' as 'rows' | 'array',
  getSecret: vi.fn(), signingSecret: 'test-only-canonical-nar-secret' }))
vi.mock('@/lib/db/with-rls-context', () => ({
  withRLSContext: async (context: { organizationId: string }, operation: (tx: unknown) => unknown) => {
    if (context.organizationId !== state.tenant) throw new Error('MEMBERSHIP_REQUIRED')
    return (state.execute as (op: typeof operation) => unknown)(operation)
  },
}))
vi.mock('@nzila/nar', async (original) => ({
  ...(await original<typeof import('@nzila/nar')>()),
  getNarSigningSecret: async () => state.signingSecret,
}))
vi.mock('@nzila/os-core/secrets', () => ({ getSecret: state.getSecret }))

import { canonicalNarProofAdapter, createCanonicalNarProofAdapter } from '../canonical-nar-proof'
import { appendCanonicalAuditLog } from '../canonical-audit-chain'
import { inspectCanonicalCaseProof, readCanonicalCaseProofsIn } from '../canonical-case-proof-status'
import { ESCALATION_RECEIPT_VERSION, readCanonicalEscalationReceiptIn, verifyCanonicalEscalationReceipt } from '@/lib/cases/escalation-receipt'
import type { RLSTx } from '@/lib/db/with-rls-context'

const org = '11111111-1111-4111-8111-111111111111'
const otherOrg = '22222222-2222-4222-8222-222222222222'
const decision: DecisionRecord = {
  id: 'decision-1', organizationId: org, domain: 'labour', resourceType: 'claim', resourceId: 'pending',
  actor: { id: 'platform-member', type: 'user' }, input: { memberId: 'platform-member' },
  policy: { id: 'labour.grievance.intake', version: '1.0.0', domain: 'labour' },
  outcome: { status: 'approved' }, createdAt: '2026-10-22T00:00:00Z',
}
const context = { decisionType: 'union.grievance.intake.submitted', actionType: 'claim:intake' } as DecisionProofAdapterRequest
let pg: PGlite

beforeAll(async () => {
  pg = new PGlite()
  // Isolated PostgreSQL fixture: tenant filtering and append-only runtime grants.
  // Live signed-binding policies are separately exercised by the staging verifier.
  await pg.exec(`CREATE ROLE union_eyes_runtime;
    CREATE TABLE audit_logs (id uuid PRIMARY KEY, audit_id uuid NOT NULL UNIQUE,
      created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL, organization_id uuid NOT NULL,
      action text, resource_type text, resource_id text, user_id text, ip_address inet,
      user_agent text, details jsonb, changes jsonb, content_hash text, previous_hash text);
    ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
    GRANT SELECT, INSERT ON audit_logs TO union_eyes_runtime;
    CREATE POLICY tenant ON audit_logs USING
      (organization_id::text = current_setting('app.current_org_id', true))
      WITH CHECK (organization_id::text = current_setting('app.current_org_id', true));
    CREATE TABLE business_write_fixture (id text);
    GRANT INSERT ON business_write_fixture TO union_eyes_runtime;`)
  const db = drizzle(pg)
  state.execute = (operation: Parameters<typeof db.transaction>[0]) => db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL ROLE union_eyes_runtime`)
    await tx.execute(sql`SELECT set_config('app.current_org_id', ${state.tenant}, true)`)
    // Exercise the real wrapped driver result by default; also retain the
    // postgres-js array contract without masking wrapped-result regressions.
    const postgresJsTx = new Proxy(tx, {
      get(target, property) {
        if (property === 'execute') return async (query: Parameters<typeof tx.execute>[0]) =>
          state.driverEnvelope === 'array' ? (await target.execute(query)).rows : target.execute(query)
        return Reflect.get(target, property)
      },
    })
    return operation(postgresJsTx)
  })
})
beforeEach(async () => {
  state.tenant = org
  state.driverEnvelope = 'rows'
  state.signingSecret = 'test-only-canonical-nar-secret'
  state.getSecret.mockReset()
  vi.stubEnv('NAR_SIGNING_KEY_ID', 'nar-default')
  vi.stubEnv('NAR_SIGNING_SECRET', state.signingSecret)
  await pg.exec('TRUNCATE audit_logs')
})
afterEach(() => vi.unstubAllEnvs())
afterAll(async () => { await pg?.close() })

describe('canonical signed decision proof persistence', () => {
  it('verifies case proof status from scoped stored rows and refuses a mismatched or duplicate seal', async () => {
    const claimId = '33333333-3333-4333-8333-333333333333'
    const decisionId = '44444444-4444-4444-8444-444444444444'
    const tx = state.execute as <T>(work: (transaction: RLSTx) => Promise<T>) => Promise<T>
    const scope = { organizationId: org, claimId }
    const record = { ...decision, id: decisionId, resourceType: 'grievance', resourceId: claimId }
    const read = () => tx((transaction) => readCanonicalCaseProofsIn(transaction, scope))
    expect(await inspectCanonicalCaseProof(await read(), 'intake', scope)).toBeNull()

    const proof = await canonicalNarProofAdapter.createProof(record, context)
    const initial = await read()
    expect(await inspectCanonicalCaseProof(initial, 'intake', scope)).toEqual({
      state: 'verified', status: 'recorded', decisionId, auditRecordId: proof.auditRecordId,
    })
    expect(await inspectCanonicalCaseProof(initial, 'escalation', scope)).toBeNull()
    expect(await tx((transaction) => readCanonicalCaseProofsIn(transaction, { organizationId: otherOrg, claimId }))).toEqual([])

    await pg.exec(`UPDATE audit_logs SET details = jsonb_set(details, '{narRecord,seal,signature}', to_jsonb(repeat('0', 64)))`)
    expect(await inspectCanonicalCaseProof(await read(), 'intake', scope)).toMatchObject({ state: 'reconciliation_required', decisionId: null })
    expect(await inspectCanonicalCaseProof([...initial, ...initial], 'intake', scope)).toMatchObject({ state: 'reconciliation_required' })
  })

  it('reads back a real signed record and chains subsequent decisions without audit_records or blob storage', async () => {
    const first = await canonicalNarProofAdapter.createProof(decision, context)
    const second = await canonicalNarProofAdapter.createProof({ ...decision, id: 'decision-2' }, context)
    const rows = (await pg.query<{ id: string; details: { narRecord: NarRecord }; previous_hash: string; content_hash: string }>(
      'SELECT * FROM audit_logs ORDER BY created_at, id')).rows
    expect(rows).toHaveLength(2)
    expect(first.auditRecordId).toBe(rows[0].id)
    expect(second.auditRecordId).toBe(rows[1].id)
    expect(second.previousHash).toBe(first.hash)
    expect(rows[1].previous_hash).toBe(rows[0].content_hash)
    for (const row of rows) {
      expect((await verifyNarRecord(row.details.narRecord, 'test-only-canonical-nar-secret')).valid).toBe(true)
      expect(row.details.narRecord.storage).toBeUndefined()
    }
  })

  it('reads and authenticates the original committed escalation receipt without exposing proof payload or writing another audit row', async () => {
    const claimId = '33333333-3333-4333-8333-333333333333'
    const id = '44444444-4444-4444-8444-444444444444'
    const grievanceNumber = 'GRV-controlled'
    const transaction = state.execute as <T>(operation: (tx: RLSTx) => Promise<T>) => Promise<T>
    const scope = { organizationId: org, claimId }
    const referral = { organizationId: org, action: 'case.escalate_to_grievance', resourceType: 'claims',
      resourceId: claimId, userId: decision.actor.id, details: {
        receiptVersion: ESCALATION_RECEIPT_VERSION, escalationDecisionId: id,
        grievanceId: claimId, grievanceNumber, formalStatus: 'draft',
      } }
    await transaction(async (tx) => {
      await appendCanonicalAuditLog(tx, referral)
      await createCanonicalNarProofAdapter(tx).createProof({
        ...decision, id, resourceId: claimId, resourceType: 'case',
        policy: { id: 'labour.case.escalation', version: '1.0.0', domain: 'labour' },
        input: { caseId: claimId, grievanceId: claimId, grievanceNumber, formalStatus: 'draft', confidential: 'restricted fixture payload' },
      }, { ...context, decisionType: 'union.case.escalated', actionType: 'case:escalate' })
    })
    const before = (await pg.query('SELECT id, content_hash FROM audit_logs ORDER BY id')).rows
    const read = async () => verifyCanonicalEscalationReceipt(await transaction((tx) => readCanonicalEscalationReceiptIn(tx, scope)))
    const receipt = await read()
    expect(receipt).toMatchObject({ decisionId: id, grievanceId: claimId, grievanceNumber, formalStatus: 'draft',
      auditId: expect.any(String), proofAuditId: expect.any(String), recordedAt: expect.any(String) })
    expect(JSON.stringify(receipt)).not.toContain('restricted fixture payload')
    expect((await pg.query('SELECT id, content_hash FROM audit_logs ORDER BY id')).rows).toEqual(before)
    expect(await transaction((tx) => readCanonicalEscalationReceiptIn(tx, { ...scope, organizationId: otherOrg }))).toBeNull()

    // A receipt must still agree with the signed outcome. Tamper only in this owned database fixture.
    await pg.exec(`UPDATE audit_logs SET details = jsonb_set(details, '{formalStatus}', '"filed"')
      WHERE action = 'case.escalate_to_grievance'`)
    expect(await read()).toBeNull()
  })

  it('retains postgres-js array compatibility for signed proof readback and chaining', async () => {
    state.driverEnvelope = 'array'
    const first = await canonicalNarProofAdapter.createProof(decision, context)
    const second = await canonicalNarProofAdapter.createProof({ ...decision, id: 'decision-array-2' }, context)
    expect(second.previousHash).toBe(first.hash)
    expect((await pg.query('SELECT id FROM audit_logs')).rows).toHaveLength(2)
  })

  it('refuses a tampered head and rolls back without appending', async () => {
    await canonicalNarProofAdapter.createProof(decision, context)
    await pg.exec(`UPDATE audit_logs SET details=jsonb_set(details, '{narRecord,resourceId}', '"tampered"')`)
    await expect(canonicalNarProofAdapter.createProof(decision, context)).rejects.toThrow('UE_NAR_INVALID_CANONICAL_HEAD')
    expect((await pg.query('SELECT * FROM audit_logs')).rows).toHaveLength(1)
  })

  it('does not create a new genesis when an existing proof row has no usable record', async () => {
    await canonicalNarProofAdapter.createProof(decision, context)
    await pg.exec(`UPDATE audit_logs SET details = '{}'::jsonb`)
    await expect(canonicalNarProofAdapter.createProof({ ...decision, id: 'decision-2' }, context)).rejects.toThrow('UE_NAR_INVALID_CANONICAL_HEAD')
    expect((await pg.query('SELECT * FROM audit_logs')).rows).toHaveLength(1)
  })

  it('authenticates the exact historical predecessor across key rotation without falling back to the current key', async () => {
    const historicalId = 'dd7fbed8882c4bcaa4c5988bb8ca6a62'
    vi.stubEnv('NAR_SIGNING_KEY_ID', historicalId)
    const historical = await canonicalNarProofAdapter.createProof(decision, context)
    const historicalSecret = state.signingSecret
    state.signingSecret = 'test-only-rotated-canonical-nar-secret'
    vi.stubEnv('NAR_SIGNING_KEY_ID', 'rotated-test-key')
    vi.stubEnv('NAR_SIGNING_SECRET', state.signingSecret)
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('KEY_VAULT_URI', 'https://nar-unit.invalid')
    state.getSecret.mockRejectedValueOnce(new Error('version unavailable'))
    await expect(canonicalNarProofAdapter.createProof({ ...decision, id: 'after-rotation' }, context))
      .rejects.toThrow('UE_NAR_INVALID_CANONICAL_HEAD')
    state.getSecret.mockResolvedValueOnce({ value: historicalSecret, version: historicalId })
    const next = await canonicalNarProofAdapter.createProof({ ...decision, id: 'after-rotation' }, context)
    expect(next.previousHash).toBe(historical.hash)
    expect(state.getSecret.mock.calls).toEqual([
      ['nar-signing-secret', { version: historicalId }], ['nar-signing-secret', { version: historicalId }],
    ])
  })

  it('rejects a foreign organization before entering a tenant transaction', async () => {
    await expect(canonicalNarProofAdapter.createProof({ ...decision, organizationId: otherOrg }, context))
      .rejects.toThrow('MEMBERSHIP_REQUIRED')
    expect((await pg.query('SELECT * FROM audit_logs')).rows).toHaveLength(0)
  })

  it('preserves tenant boundaries and denies runtime updates/deletes of proofs', async () => {
    await canonicalNarProofAdapter.createProof(decision, context)
    await pg.exec(`BEGIN; SET LOCAL ROLE union_eyes_runtime; SET LOCAL app.current_org_id='${otherOrg}'`)
    expect((await pg.query('SELECT * FROM audit_logs')).rows).toHaveLength(0)
    await pg.exec('ROLLBACK')
    for (const mutation of ['UPDATE audit_logs SET action=\'changed\'', 'DELETE FROM audit_logs']) {
      await pg.exec(`BEGIN; SET LOCAL ROLE union_eyes_runtime; SET LOCAL app.current_org_id='${org}'`)
      await expect(pg.exec(mutation)).rejects.toMatchObject({ code: '42501' })
      await pg.exec('ROLLBACK')
    }
    await pg.exec('BEGIN; SET LOCAL ROLE union_eyes_runtime')
    expect((await pg.query('SELECT * FROM audit_logs')).rows).toHaveLength(0)
    await pg.exec('ROLLBACK')
  })

  it('rolls back if INSERT succeeds but persisted proof readback is altered', async () => {
    await pg.exec(`CREATE FUNCTION alter_nar_fixture() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN NEW.details=jsonb_set(NEW.details,'{narRecord,resourceId}','"altered"'); RETURN NEW; END $$;
      CREATE TRIGGER alter_nar_fixture BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION alter_nar_fixture();`)
    try {
      const transaction = state.execute as (operation: (tx: RLSTx) => Promise<unknown>) => Promise<unknown>
      await expect(transaction(async (tx) => {
        await tx.execute(sql`INSERT INTO business_write_fixture VALUES ('must-roll-back')`)
        return createCanonicalNarProofAdapter(tx).createProof(decision, context)
      })).rejects.toThrow('UE_NAR_CANONICAL_READBACK_FAILED')
      expect((await pg.query('SELECT * FROM audit_logs')).rows).toHaveLength(0)
      expect((await pg.query('SELECT * FROM business_write_fixture')).rows).toHaveLength(0)
    } finally { await pg.exec('DROP TRIGGER alter_nar_fixture ON audit_logs; DROP FUNCTION alter_nar_fixture()') }
  })

  it.each([
    ['a caller whose RLS view of the partition is not verified complete', `SET LOCAL ROLE nar_partial_reader`, 'UE_NAR_CHAIN_VISIBILITY_UNVERIFIED'],
    ['a runtime binding to a different organization', `SELECT set_config('app.current_org_id', '${otherOrg}', true)`, 'UE_NAR_ORGANIZATION_BINDING_MISMATCH'],
  ])('refuses to chain or append for %s', async (_label, statement, code) => {
    await canonicalNarProofAdapter.createProof(decision, context)
    await pg.exec(`DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='nar_partial_reader') THEN
      CREATE ROLE nar_partial_reader; END IF; END $$; GRANT SELECT, INSERT ON audit_logs TO nar_partial_reader;`)
    const transaction = state.execute as (operation: (tx: RLSTx) => Promise<unknown>) => Promise<unknown>
    await expect(transaction(async (tx) => {
      await tx.execute(sql.raw(statement))
      return createCanonicalNarProofAdapter(tx).createProof({ ...decision, id: 'decision-refused' }, context)
    })).rejects.toThrow(code)
    expect((await pg.query('SELECT * FROM audit_logs')).rows).toHaveLength(1)
  })

  it('refuses decisions on a resource type hidden from the chain by a restrictive policy', async () => {
    await expect(canonicalNarProofAdapter.createProof({ ...decision, resourceType: 'ue_authority_reviews' }, context))
      .rejects.toThrow('UE_NAR_RESTRICTED_RESOURCE_TYPE')
    expect((await pg.query('SELECT * FROM audit_logs')).rows).toHaveLength(0)
  })
})
