import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ rows: [] as unknown[][], createProof: vi.fn(), logger: { error: vi.fn() } }))
vi.mock('@nzila/db/platform', () => ({
  platformDb: { select: () => ({ from: () => ({ where: () => ({ limit: async () => m.rows.shift() ?? [] }) }) }) },
}))
vi.mock('@nzila/db/schema', () => ({ auditRecords: { id: 'id', decisionRecordId: 'decision_record_id' } }))
vi.mock('../platform-nar-proof', () => ({ createPlatformNarProofAdapter: () => ({ createProof: m.createProof }) }))
vi.mock('@/lib/logger', () => ({ logger: m.logger }))

import { createHash } from 'node:crypto'
import { canonicalStringify, signNarHash } from '@nzila/nar'
import {
  authorizePlatformDecision, ensurePlatformDecisionProof, inspectPlatformDecisionProof, platformDecisionId,
  platformDecisionObligation, PlatformDecisionNotAuthorized, readPlatformDecisionEnvelope, settlePlatformDecisionProof,
  settledDecision, type PlatformDecisionEnvelope,
} from '../platform-decision-obligation'

const request = (scope = ['case:escalate']) => ({
  organizationId: 'org-1', resourceId: 'case-1', actionType: 'case:escalate',
  actor: { id: 'user-1', type: 'user' as const, authorityScope: scope }, authorityScope: scope,
  input: { caseId: 'case-1', reason: 'escalated_to_grievance' },
  policy: { id: 'labour.case.escalation', version: '1.0.0', domain: 'labour' as const },
})
const authorize = () => authorizePlatformDecision('union.case.escalated', 'case-1', request(), { operation: 'POST /test' })
const obligation = platformDecisionObligation('union.case.escalated', 'case-1')
// A deliberately loose view of a decoded envelope, for tampering with fields the reader must reject.
type Tamperable = { outcomeDigest: string; decision: { id: string; input: Record<string, unknown>; outcome: Record<string, unknown>; actor: { id: string } } }
const sha = (v: unknown) => createHash('sha256').update(canonicalStringify(v)).digest('hex')

/** A ledger row exactly as the platform adapter would have written it for this envelope. */
function ledgerRow(envelope: PlatformDecisionEnvelope, overrides: Record<string, unknown> = {}) {
  const d = envelope.decision
  const narHash = 'f'.repeat(64)
  return {
    id: 'audit-1', decisionRecordId: envelope.decisionId, organizationId: d.organizationId, resourceType: d.resourceType,
    resourceId: d.resourceId, actorId: d.actor.id, actorType: d.actor.type, decisionType: envelope.decisionType,
    actionType: envelope.actionType, policyId: d.policy.id, policyVersion: d.policy.version,
    inputHash: sha(d.input), outcomeHash: sha(d.outcome), payload: d, narHash,
    narSignature: signNarHash(narHash, 'nar-test-signing-secret'), keyId: 'nar-default', ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  m.rows = []
  delete process.env.NAR_SIGNING_KEY_ID
  m.createProof.mockResolvedValue({ auditRecordId: 'audit-new' })
})

describe('platform decision envelope (CR-12)', () => {
  it('derives one stable UUID-shaped decision id per governed act', () => {
    expect(platformDecisionId('union.case.escalated', 'case-1')).toBe(obligation.decisionId)
    expect(obligation.decisionId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(platformDecisionId('union.case.escalated', 'case-2')).not.toBe(obligation.decisionId)
  })

  it('freezes the authorized decision with its bindings and digests', () => {
    const envelope = authorize()
    expect(envelope).toMatchObject({
      decisionId: obligation.decisionId, version: 'ue.platform-decision-envelope.v1', decisionType: 'union.case.escalated',
      actionType: 'case:escalate', provenance: { operation: 'POST /test', identity: 'case-1' },
      inputDigest: sha(envelope.decision.input), outcomeDigest: sha(envelope.decision.outcome),
    })
    expect(envelope.decision).toMatchObject({ id: obligation.decisionId, organizationId: 'org-1', resourceId: 'case-1',
      actor: { id: 'user-1' }, policy: { id: 'labour.case.escalation', version: '1.0.0' }, outcome: { status: 'approved' } })
    expect(readPlatformDecisionEnvelope(envelope)).toEqual({ kind: 'envelope', envelope })
  })

  it('refuses to issue an envelope without the verified authority', () => {
    expect(() => authorizePlatformDecision('union.case.escalated', 'case-1', request([]), { operation: 'POST /test' }))
      .toThrow(PlatformDecisionNotAuthorized)
  })

  it.each([
    ['input', (e: Tamperable) => { e.decision.input.reason = 'other' }, 'INPUT_DIGEST_MISMATCH'],
    ['outcome', (e: Tamperable) => { e.decision.outcome.status = 'rejected'; e.outcomeDigest = sha(e.decision.outcome) }, 'OUTCOME_NOT_APPROVED'],
    ['actor', (e: Tamperable) => { e.decision.actor.id = 'user-2' }, 'ENVELOPE_DIGEST_MISMATCH'],
    ['decision id', (e: Tamperable) => { e.decision.id = 'other' }, 'DECISION_ID_MISMATCH'],
  ])('detects a tampered %s and never settles it', async (_label, mutate, reason) => {
    const envelope = JSON.parse(JSON.stringify(authorize()))
    mutate(envelope)
    expect(readPlatformDecisionEnvelope(envelope)).toMatchObject({ kind: 'tampered', reason })
    expect(await settlePlatformDecisionProof(envelope)).toMatchObject({ status: 'reconciliation_required', reason })
    expect(m.createProof).not.toHaveBeenCalled()
  })

  it('surfaces a pre-envelope obligation for reconciliation instead of re-deriving it', async () => {
    expect(await settlePlatformDecisionProof(obligation))
      .toEqual({ status: 'reconciliation_required', decisionId: obligation.decisionId, reason: 'LEGACY_OBLIGATION_WITHOUT_ENVELOPE' })
    expect(await settlePlatformDecisionProof(undefined)).toBeNull()
  })
})

describe('settlement of the committed envelope', () => {
  it('seals the exact committed decision, without re-evaluating it', async () => {
    const envelope = authorize()
    const settled = await ensurePlatformDecisionProof(envelope)
    expect(settled).toMatchObject({ status: 'recorded', decisionId: envelope.decisionId })
    const [sealed, context] = m.createProof.mock.calls[0]
    expect({ ...sealed, proof: undefined }).toEqual({ ...envelope.decision, proof: undefined })
    expect(context).toMatchObject({ decisionType: 'union.case.escalated', actionType: 'case:escalate' })
    expect(settledDecision(settled)).toMatchObject({ id: envelope.decisionId, proof: { auditRecordId: 'audit-new' } })
  })

  it('still seals the original decision when the authority behind it has since been revoked', async () => {
    const envelope = authorize()
    // A contemporary evaluation would now refuse; settlement must not consult it.
    expect(() => authorizePlatformDecision('union.case.escalated', 'case-1', request([]), { operation: 'POST /test' })).toThrow()
    expect(await ensurePlatformDecisionProof(envelope)).toMatchObject({ status: 'recorded' })
    expect(m.createProof.mock.calls[0][0].actor.authorityScope).toEqual(['case:escalate'])
  })

  it('accepts an existing ledger record only when every binding, the payload and the signature match', async () => {
    const envelope = authorize()
    m.rows.push([ledgerRow(envelope)])
    expect(await ensurePlatformDecisionProof(envelope)).toMatchObject({
      status: 'already_recorded', auditRecordId: 'audit-1', sealVerification: 'current_key', decision: envelope.decision })
    expect(m.createProof).not.toHaveBeenCalled()
  })

  it.each([
    ['organizationId', { organizationId: 'org-2' }],
    ['resourceId', { resourceId: 'case-9' }],
    ['actorId', { actorId: 'user-9' }],
    ['policyVersion', { policyVersion: '2.0.0' }],
    ['outcomeHash', { outcomeHash: '0'.repeat(64) }],
    ['signature', { narSignature: 'forged' }],
  ])('quarantines a ledger record with a conflicting %s instead of reporting it settled', async (field, overrides) => {
    const envelope = authorize()
    m.rows.push([ledgerRow(envelope, overrides)])
    const settled = await ensurePlatformDecisionProof(envelope)
    expect(settled).toMatchObject({ status: 'reconciliation_required', reason: 'LEDGER_RECORD_CONFLICT' })
    expect((settled as { mismatches: string[] }).mismatches).toContain(field)
    expect(m.logger.error).toHaveBeenCalled()
  })

  it('reports a record sealed under a rotated key as historical rather than verifying it with the current key', async () => {
    const envelope = authorize()
    m.rows.push([ledgerRow(envelope, { keyId: 'nar-2025', narSignature: 'old-key-signature' })])
    expect(await ensurePlatformDecisionProof(envelope)).toMatchObject({ status: 'already_recorded', sealVerification: 'historical_key' })
  })

  it('verifies the record a concurrent settlement wrote when it wins the unique decision id', async () => {
    const envelope = authorize()
    m.rows.push([], [ledgerRow(envelope, { id: 'audit-winner' })])
    m.createProof.mockRejectedValueOnce(Object.assign(new Error('duplicate'), { cause: { code: '23505' } }))
    expect(await ensurePlatformDecisionProof(envelope)).toMatchObject({ status: 'already_recorded', auditRecordId: 'audit-winner' })
  })

  it('leaves the envelope pending, without throwing, when the platform ledger is unavailable', async () => {
    const envelope = authorize()
    m.createProof.mockRejectedValueOnce(new Error('platform ledger unavailable'))
    expect(await settlePlatformDecisionProof(envelope)).toEqual({ status: 'pending', decisionId: envelope.decisionId })
    expect(m.logger.error).toHaveBeenCalledOnce()
  })

  it('inspects evidence read-only: never seals a missing record', async () => {
    const envelope = authorize()
    expect(await inspectPlatformDecisionProof(envelope)).toEqual({ status: 'pending', decisionId: envelope.decisionId })
    m.rows.push([ledgerRow(envelope)])
    expect(await inspectPlatformDecisionProof(envelope)).toMatchObject({ status: 'already_recorded' })
    expect(m.createProof).not.toHaveBeenCalled()
  })
})
