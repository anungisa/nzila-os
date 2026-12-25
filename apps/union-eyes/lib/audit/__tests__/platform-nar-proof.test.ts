import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DecisionProofAdapterRequest, DecisionRecord } from '@nzila/decision-core'
import type { NarProofAdapterOptions, NarRecord } from '@nzila/nar'

const m = vi.hoisted(() => ({
  admission: vi.fn(),
  storage: vi.fn(),
  values: vi.fn(),
  geometry: vi.fn(),
  tip: vi.fn(),
  signingSecret: vi.fn(async () => 'test-only-platform-nar-secret'),
  statements: [] as string[],
  records: [] as NarRecord[],
}))
vi.mock('../decision-proof-signing-admission', () => ({ assertDecisionProofSigningAdmission: m.admission }))
const sqlText = (q: { queryChunks?: unknown[] }) =>
  (q.queryChunks ?? []).map((c) => (typeof c === 'object' && c && 'value' in c ? (c as { value: string[] }).value.join('') : '?')).join('')
vi.mock('@nzila/db/platform', () => {
  const tx = {
    execute: async (q: { queryChunks?: unknown[] }) => {
      const text = sqlText(q)
      m.statements.push(text)
      return text.includes('pg_advisory_xact_lock') ? [] : m.geometry()
    },
    select: () => ({ from: () => ({ where: () => ({ limit: m.tip }) }) }),
    insert: () => ({ values: m.values }),
  }
  return { platformDb: { transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx) } }
})
vi.mock('@nzila/db/schema', () => ({
  auditRecords: { narHash: 'nar_hash', organizationId: 'organization_id', createdAt: 'created_at' },
}))
vi.mock('@/db/db', () => {
  throw new Error('Platform NAR must not use the application database')
})
vi.mock('@nzila/nar', async (original) => {
  const actual = await original<typeof import('@nzila/nar')>()
  return {
    ...actual,
    getNarSigningSecret: m.signingSecret,
    createNarProofAdapter: (options: NarProofAdapterOptions) =>
      actual.createNarProofAdapter({
        ...options,
        persistImmutableStorage: m.storage,
        persistRecord: async (record) => {
          m.records.push(record)
          return options.persistRecord(record)
        },
      }),
  }
})

import { createNarRecord, verifyNarRecord } from '@nzila/nar'
import { createPlatformNarProofAdapter, NarChainReconciliationRequiredError } from '../platform-nar-proof'

const decision: DecisionRecord = {
  id: 'decision-1',
  organizationId: '11111111-1111-4111-8111-111111111111',
  domain: 'labour',
  resourceType: 'claim',
  resourceId: 'case-1',
  actor: { id: 'canonical-non-uuid-member', type: 'user' },
  input: { memberId: 'canonical-non-uuid-member' },
  policy: { id: 'labour.grievance.intake', version: '1.0.0', domain: 'labour' },
  outcome: { status: 'approved' },
  createdAt: '2026-11-17T00:00:00Z',
}
const context = {
  decisionType: 'union.grievance.intake.submitted',
  actionType: 'claim:intake',
  entry: {
    type: 'union.grievance.intake.submitted', domain: 'labour', resourceType: 'claim',
    requiredAuthority: ['claim:intake'], requiredPolicy: 'labour.grievance.intake',
    auditRequired: true, replaySupported: true, exportSupported: true,
    retentionClass: 'union_7_year', proofRequired: true, enforcementLevel: 'block',
  },
} satisfies DecisionProofAdapterRequest

const signingSecret = 'test-only-platform-nar-secret'
let tip: NarRecord

beforeEach(async () => {
  vi.clearAllMocks()
  vi.stubEnv('NAR_SIGNING_KEY_ID', 'nar-default')
  vi.stubEnv('NAR_SIGNING_SECRET', signingSecret)
  m.admission.mockResolvedValue(undefined)
  m.records = []
  m.statements = []
  tip = await createNarRecord({
    decision: { ...decision, id: 'tip-decision' }, decisionType: context.decisionType, actionType: context.actionType,
    isGenesis: true, keyId: 'nar-default', secret: signingSecret,
  })
  m.tip.mockResolvedValue([{
    ...tip, narHash: tip.seal.hash, narSignature: tip.seal.signature, previousHash: null, keyId: tip.seal.keyId,
    createdAt: new Date(tip.createdAt), storageType: null, storageUri: null, immutable: null, retentionUntil: null,
  }])
  m.geometry.mockResolvedValue([{ empty: false, hash: tip.seal.hash, issue: null }])
  m.values.mockResolvedValue(undefined)
  // The fixture models a local sandbox honestly; it supplies no immutable-store proof.
  m.storage.mockResolvedValue({
    type: 'local_sandbox',
    uri: 'sandbox://owned-platform-nar-fixture',
    immutable: false,
    retentionUntil: '2033-11-17T00:00:00Z',
  })
  afterEach(() => vi.unstubAllEnvs())
})

describe('platform NAR persistence service', () => {
  it('persists the exact real signed record on the separate platform connection before acknowledging its proof', async () => {
    const proof = await createPlatformNarProofAdapter().createProof(decision, context)
    const record = m.records[0]
    expect((await verifyNarRecord(record, signingSecret)).valid).toBe(true)
    expect(m.values).toHaveBeenCalledWith(
      expect.objectContaining({
        id: record.id,
        decisionRecordId: decision.id,
        organizationId: decision.organizationId,
        actorId: decision.actor.id,
        resourceId: decision.resourceId,
        payload: decision,
        inputHash: record.inputHash,
        outcomeHash: record.outcomeHash,
        narHash: proof.hash,
        narSignature: proof.signature,
        previousHash: tip.seal.hash,
        keyId: record.seal.keyId,
        storageType: 'local_sandbox',
        storageUri: 'sandbox://owned-platform-nar-fixture',
        immutable: false,
        createdAt: new Date(record.createdAt),
        retentionUntil: new Date('2033-11-17T00:00:00Z'),
      }),
    )
    expect(proof.auditRecordId).toBe(record.id)
    expect(m.storage.mock.invocationCallOrder[0]).toBeLessThan(m.values.mock.invocationCallOrder[0])
  })
  it('serializes on the organization chain lock before reading chain geometry (CR-13)', async () => {
    await createPlatformNarProofAdapter().createProof(decision, context)
    expect(m.statements[0]).toContain('pg_advisory_xact_lock')
    expect(m.geometry.mock.invocationCallOrder[0]).toBeLessThan(m.signingSecret.mock.invocationCallOrder[0])
  })
  it('starts a genesis record when the geometry confirms an empty organization', async () => {
    m.geometry.mockResolvedValue({ rows: [{ empty: true, hash: null, issue: null }] })
    await createPlatformNarProofAdapter().createProof(decision, context)
    expect(m.values.mock.calls[0][0].previousHash ?? null).toBeNull()
  })
  it('raises typed reconciliation before signing or storage even when there is an apparent tip (CR-20)', async () => {
    m.geometry.mockResolvedValue([{ empty: false, hash: 'apparent-tip', issue: 'disconnected' }])
    const result = createPlatformNarProofAdapter().createProof(decision, context)
    await expect(result).rejects.toBeInstanceOf(NarChainReconciliationRequiredError)
    await expect(result).rejects.toMatchObject({ code: 'NAR_CHAIN_RECONCILIATION_REQUIRED', issue: 'disconnected' })
    expect(m.signingSecret).not.toHaveBeenCalled()
    expect(m.storage).not.toHaveBeenCalled()
    expect(m.values).not.toHaveBeenCalled()
  })
  it('does not assume genesis if the geometry result is missing', async () => {
    m.geometry.mockResolvedValue([])
    await expect(createPlatformNarProofAdapter().createProof(decision, context)).rejects.toThrow(
      'Platform NAR chain geometry result unavailable',
    )
    expect(m.storage).not.toHaveBeenCalled()
    expect(m.values).not.toHaveBeenCalled()
  })

  it('refuses an unauthenticated predecessor even when the partition is linear', async () => {
    const [row] = await m.tip()
    m.tip.mockResolvedValue([{ ...row, narSignature: '0'.repeat(64) }])
    await expect(createPlatformNarProofAdapter().createProof(decision, context))
      .rejects.toMatchObject({ code: 'NAR_CHAIN_RECONCILIATION_REQUIRED', issue: 'tip_unverified' })
    expect(m.signingSecret).not.toHaveBeenCalled()
    expect(m.storage).not.toHaveBeenCalled()
    expect(m.values).not.toHaveBeenCalled()
  })

  it('requires reconciliation rather than substituting the active key for an unavailable predecessor key', async () => {
    const [row] = await m.tip()
    m.tip.mockResolvedValue([{ ...row, keyId: 'retired-unresolvable-version' }])
    await expect(createPlatformNarProofAdapter().createProof(decision, context))
      .rejects.toMatchObject({ code: 'NAR_CHAIN_RECONCILIATION_REQUIRED', issue: 'tip_key_unavailable' })
    expect(m.storage).not.toHaveBeenCalled()
  })
  it('returns no proof or database acknowledgement if storage fails', async () => {
    m.storage.mockRejectedValue(new Error('storage unavailable'))
    await expect(createPlatformNarProofAdapter().createProof(decision, context)).rejects.toThrow(
      'storage unavailable',
    )
    expect(m.values).not.toHaveBeenCalled()
  })
  it('propagates platform persistence failure without substituting an application database write', async () => {
    m.values.mockRejectedValue(new Error('platform ledger unavailable'))
    await expect(createPlatformNarProofAdapter().createProof(decision, context)).rejects.toThrow(
      'platform ledger unavailable',
    )
    expect(m.values).toHaveBeenCalledTimes(1)
  })
})

it('refuses signing before the chain or provider when trusted admission fails', async () => {
 m.admission.mockRejectedValue(new Error('lease refused'))
 await expect(createPlatformNarProofAdapter().createProof(decision, context)).rejects.toThrow('lease refused')
 expect(m.geometry).not.toHaveBeenCalled()
 expect(m.signingSecret).not.toHaveBeenCalled()
 expect(m.storage).not.toHaveBeenCalled()
 expect(m.values).not.toHaveBeenCalled()
})

it('rechecks a revoked or expired lease immediately before providerwrite', async () => {
 m.admission.mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('lease expired'))
 await expect(createPlatformNarProofAdapter().createProof(decision, context)).rejects.toThrow('lease expired')
 expect(m.storage).not.toHaveBeenCalled()
 expect(m.values).not.toHaveBeenCalled()
})

it('refuses ledger persistence when admission expires after providerwrite; leaves reconciliation outstanding', async () => {
 m.admission.mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined)
  .mockRejectedValueOnce(new Error('lease expired'))
 await expect(createPlatformNarProofAdapter().createProof(decision, context)).rejects.toThrow('lease expired')
 expect(m.storage).toHaveBeenCalledOnce()
 expect(m.values).not.toHaveBeenCalled()
})
