import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DecisionProofAdapterRequest, DecisionRecord } from '@nzila/decision-core'

const m = vi.hoisted(() => ({ rows: [] as unknown[][],readError:undefined as unknown, createProof: vi.fn(), getSecret: vi.fn(), logger: { error: vi.fn() } }))
vi.mock('@nzila/db/platform', () => ({
  platformDb: { select: () => ({ from: () => ({ where: () => ({ limit: async () => {if(m.readError)throw m.readError;return m.rows.shift() ?? []} }) }) }) },
}))
vi.mock('@nzila/db/schema', () => ({ auditRecords: { id: 'id', decisionRecordId: 'decision_record_id' } }))
vi.mock('../platform-nar-proof', async (original) => ({
  ...await original<typeof import('../platform-nar-proof')>(),
  createPlatformNarProofAdapter: () => ({ createProof: m.createProof }),
}))
vi.mock('@nzila/os-core/secrets', () => ({ getSecret: m.getSecret }))
vi.mock('@/lib/logger', () => ({ logger: m.logger }))

import { createHash } from 'node:crypto'
import { canonicalStringify, createNarRecord } from '@nzila/nar'
import {
  authorizePlatformDecision, inspectPlatformDecisionProof, platformDecisionId,
  platformDecisionObligation, PlatformDecisionNotAuthorized, readPlatformDecisionEnvelope, settlePlatformDecisionProof,
  proofSettlementStatus, settledDecision, type PlatformDecisionEnvelope,
} from '../platform-decision-obligation'
import { NarChainReconciliationRequiredError } from '../platform-nar-proof'

const request = (scope = ['case:escalate']) => ({
  organizationId: 'org-1', resourceId: 'case-1', actionType: 'case:escalate',
  actor: { id: 'user-1', type: 'user' as const, authorityScope: scope }, authorityScope: scope,
  input: { caseId: 'case-1', reason: 'escalated_to_grievance' },
  policy: { id: 'labour.case.escalation', version: '1.0.0', domain: 'labour' as const },
})
const authorize = () => authorizePlatformDecision('union.case.escalated', 'case-1', request(), { operation: 'POST /test' })
const lease = { decisionId: 'fixture-decision', leaseId: 'fixture-lease' }
// This suite mocks the platform adapter; independent DB-current admission is tested separately.
const ensurePlatformDecisionProof = (envelope: PlatformDecisionEnvelope) => settlePlatformDecisionProof(envelope, lease)
const obligation = platformDecisionObligation('union.case.escalated', 'case-1')
// A deliberately loose view of a decoded envelope, for tampering with fields the reader must reject.
type Tamperable = { outcomeDigest: string; decision: { id: string; input: Record<string, unknown>; outcome: Record<string, unknown>; actor: { id: string } } }
const sha = (v: unknown) => createHash('sha256').update(canonicalStringify(v)).digest('hex')
const currentSecret = 'nar-unit-current-secret'
const historicalSecret = 'nar-unit-historical-secret'
const historicalKeyId = '760ab6579a6d4628b1b11fbb73a74dee'

/** A ledger row exactly as the platform adapter would have written it for this envelope. */
async function ledgerRow(envelope: PlatformDecisionEnvelope, keyId = 'nar-default', secret = currentSecret) {
  const createdAt = '2026-12-10T17:00:00.123Z'
  const storage = { type: 'local_sandbox' as const, uri: 'file:///owned-proof-fixture.nar.json', immutable: false, retentionUntil: createdAt }
  const record = await createNarRecord({
    decision: envelope.decision, decisionType: envelope.decisionType, actionType: envelope.actionType,
    recordId: 'audit-1', createdAt, previousHash: '1'.repeat(64), keyId, secret, storage,
  })
  const { seal, payload, storage: _storage, ...body } = record
  return {
    ...body, payload: JSON.parse(JSON.stringify(payload)) as DecisionRecord,
    narHash: seal.hash, narSignature: seal.signature, keyId: seal.keyId, previousHash: seal.previousHash ?? null,
    createdAt: new Date(record.createdAt), storageType: storage.type, storageUri: storage.uri,
    immutable: storage.immutable, retentionUntil: new Date(storage.retentionUntil),
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  m.rows = []
  m.readError=undefined
  m.getSecret.mockReset()
  vi.stubEnv('NAR_SIGNING_KEY_ID', 'nar-default')
  vi.stubEnv('NAR_SIGNING_SECRET', currentSecret)
  m.createProof.mockImplementation(async (decision: DecisionRecord, context: DecisionProofAdapterRequest) => {
    const { id, seal } = await createNarRecord({
      decision, decisionType: context.decisionType, actionType: context.actionType,
      recordId: 'audit-new', isGenesis: true, secret: currentSecret,
    })
    return { auditRecordId: id, hash: seal.hash, signature: seal.signature, verified: true }
  })
})

afterEach(() => vi.unstubAllEnvs())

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
    ['decision id', (e: Tamperable) => { e.decision.id = platformDecisionId('union.case.escalated', 'case-2') }, 'DECISION_ID_MISMATCH'],
  ])('detects a tampered %s and never settles it', async (_label, mutate, reason) => {
    const envelope = JSON.parse(JSON.stringify(authorize()))
    mutate(envelope)
    expect(readPlatformDecisionEnvelope(envelope)).toMatchObject({ kind: 'tampered', reason })
    expect(await settlePlatformDecisionProof(envelope, lease)).toMatchObject({ status: 'reconciliation_required', reason })
    expect(m.createProof).not.toHaveBeenCalled()
  })

  it('classifies structurally invalid JSON for reconciliation without attempting a seal', async () => {
    const original = authorize()
    const malformed = { ...original, decision: { ...original.decision, outcome: null } }
    expect(readPlatformDecisionEnvelope(malformed)).toMatchObject({ kind: 'tampered', reason: 'ENVELOPE_SCHEMA_INVALID' })
    expect(await settlePlatformDecisionProof(malformed)).toMatchObject({ status: 'reconciliation_required', reason: 'ENVELOPE_SCHEMA_INVALID' })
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

  it('inspects an existing ledger seal only when every binding, the payload and the signature match', async () => {
    const envelope = authorize()
    m.rows.push([await ledgerRow(envelope)])
    expect(await inspectPlatformDecisionProof(envelope)).toMatchObject({
      status: 'already_recorded', auditRecordId: 'audit-1', sealVerification: 'current_key', decision: envelope.decision })
    expect(m.createProof).not.toHaveBeenCalled()
  })

  it('does not count a valid ledger seal over a local sandbox object as durable provider verification', async () => {
    const envelope = authorize()
    const row = await ledgerRow(envelope)
    m.rows.push([row], [row])
    await expect(inspectPlatformDecisionProof(envelope)).resolves.toMatchObject({ status: 'already_recorded' })
    await expect(inspectPlatformDecisionProof(envelope, { requireProviderObject: true })).resolves.toMatchObject({
      status: 'reconciliation_required', reason: 'PROVIDER_OBJECT_IMMUTABLE_REFERENCE_REQUIRED',
    })
    expect(m.createProof).not.toHaveBeenCalled()
  })

  it.each([
    ['organizationId', { organizationId: 'org-2' }],
    ['resourceId', { resourceId: 'case-9' }],
    ['actorId', { actorId: 'user-9' }],
    ['policyVersion', { policyVersion: '2.0.0' }],
    ['outcomeHash', { outcomeHash: '0'.repeat(64) }],
    ['signature', { narSignature: '0'.repeat(64) }],
    ['hash', { id: 'wrong-audit-id' }],
    ['hash', { previousHash: '2'.repeat(64) }],
    ['hash', { createdAt: new Date('2026-12-10T17:00:00.124Z') }],
    ['hash', { storageUri: 'file:///other-owned-proof-fixture.nar.json' }],
    ['hash', { immutable: true }],
    ['hash', { retentionUntil: new Date('2026-12-10T17:00:00.124Z') }],
    ['storage', { storageUri: null }],
  ])('quarantines a ledger record with a conflicting %s instead of reporting it settled', async (field, overrides) => {
    const envelope = authorize()
    m.rows.push([{ ...await ledgerRow(envelope), ...overrides }])
    const settled = await ensurePlatformDecisionProof(envelope)
    expect(settled).toMatchObject({ status: 'reconciliation_required', reason: 'LEDGER_RECORD_CONFLICT' })
    expect((settled as { mismatches: string[] }).mismatches).toContain(field)
    expect(proofSettlementStatus(settled).state).toBe('reconciliation_required')
    expect(m.logger.error).toHaveBeenCalled()
  })

  it('binds the complete signed payload to the envelope rather than accepting an extra proof field', async () => {
    const envelope = authorize()
    const row = await ledgerRow(envelope)
    m.rows.push([{ ...row, payload: { ...row.payload, proof: { auditRecordId: 'audit-other' } } }])
    await expect(inspectPlatformDecisionProof(envelope)).resolves.toMatchObject({
      status: 'reconciliation_required', mismatches: ['payload'],
    })
  })

  it('requires reconciliation for a valid historical record when the exact key is unavailable', async () => {
    const envelope = authorize()
    m.rows.push([await ledgerRow(envelope, historicalKeyId, historicalSecret)])
    await expect(settlePlatformDecisionProof(envelope, lease)).resolves.toMatchObject({
      status: 'reconciliation_required', reason: 'LEDGER_SIGNING_KEY_UNAVAILABLE', mismatches: ['keyId'],
    })
    expect(m.getSecret).not.toHaveBeenCalled()
    expect(m.createProof).not.toHaveBeenCalled()
  })

  it('accepts a valid historical record only with the exact provider-confirmed version', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('KEY_VAULT_URI', 'https://nar-unit.invalid')
    m.getSecret.mockResolvedValue({ value: historicalSecret, version: historicalKeyId })
    const envelope = authorize()
    m.rows.push([await ledgerRow(envelope, historicalKeyId, historicalSecret)])
    await expect(inspectPlatformDecisionProof(envelope)).resolves.toMatchObject({
      status: 'already_recorded', sealVerification: 'historical_key',
    })
    expect(m.getSecret).toHaveBeenCalledExactlyOnceWith('nar-signing-secret', { version: historicalKeyId })
  })

  it('refuses a concurrent winner that has a valid ledger seal but no immutable provider reference', async () => {
    const envelope = authorize()
    m.rows.push([], [await ledgerRow(envelope)])
    m.createProof.mockRejectedValueOnce(Object.assign(new Error('duplicate'), { cause: { code: '23505' } }))
    expect(await ensurePlatformDecisionProof(envelope)).toMatchObject({ status: 'reconciliation_required', reason: 'PROVIDER_OBJECT_IMMUTABLE_REFERENCE_REQUIRED' })
  })

  it('surfaces a chain admission refusal as reconciliation instead of a transport retry', async () => {
    const envelope = authorize()
    m.createProof.mockRejectedValueOnce(new NarChainReconciliationRequiredError('disconnected'))
    await expect(settlePlatformDecisionProof(envelope, lease)).resolves.toMatchObject({
      status: 'reconciliation_required', reason: 'NAR_CHAIN_RECONCILIATION_REQUIRED', mismatches: ['disconnected'],
    })
  })

  it('preserves structured transient ledger unavailability without throwing or manufacturing a receipt', async () => {
    const envelope = authorize()
    m.createProof.mockRejectedValueOnce(Object.assign(new Error('owned driver failure'), { cause: { code:'08006' } }))
    expect(await settlePlatformDecisionProof(envelope, lease)).toEqual({ status: 'reconciliation_required', decisionId: envelope.decisionId,reason:'LEDGER_READ_UNAVAILABLE' })
    expect(m.logger.error).toHaveBeenCalledExactlyOnceWith(
      'Platform decision proof settlement requires reconciliation', undefined, { decisionId: envelope.decisionId,reason:'LEDGER_READ_UNAVAILABLE' },
    )
  })
  it('keeps a legitimate producer behind retained orphan custody eligible for bounded ledger retry',async()=>{
    const envelope=authorize()
    m.createProof.mockRejectedValueOnce(Object.assign(new Error('LEDGER_READ_UNAVAILABLE'),{name:'NarPreparedSettlementError',code:'LEDGER_READ_UNAVAILABLE'}))
    expect(await settlePlatformDecisionProof(envelope,lease)).toEqual({status:'reconciliation_required',decisionId:envelope.decisionId,reason:'LEDGER_READ_UNAVAILABLE'})
  })

  it.each([
    {error:new Error('platform ledger unavailable'),reason:'PROOF_SETTLEMENT_FAILURE_UNCLASSIFIED'},
    {error:{code:'23514'},reason:'PROOF_SETTLEMENT_LEDGER_REFUSED'},
    {error:{code:'42501'},reason:'PROOF_SETTLEMENT_LEDGER_REFUSED'},
    {error:{code:'28P01'},reason:'PROOF_SETTLEMENT_LEDGER_REFUSED'},
    {error:{code:'08004'},reason:'PROOF_SETTLEMENT_LEDGER_REFUSED'},
    {error:{code:'08P01'},reason:'PROOF_SETTLEMENT_LEDGER_REFUSED'},
    {error:{statusCode:403},reason:'PROOF_SETTLEMENT_PROVIDER_REFUSED'},
    {error:{statusCode:503,cause:{code:'23514'}},reason:'PROOF_SETTLEMENT_LEDGER_REFUSED'},
    {error:{code:'08006',cause:{statusCode:401}},reason:'PROOF_SETTLEMENT_PROVIDER_REFUSED'},
  ])('never reclassifies unknown/integrity/authority failures as a retryable outage: $reason',async({error,reason})=>{
    const envelope=authorize();m.createProof.mockRejectedValueOnce(error)
    expect(await settlePlatformDecisionProof(envelope,lease)).toEqual({status:'reconciliation_required',decisionId:envelope.decisionId,reason})
  })
  it.each([408,429,500,502,503,504])('retains explicit provider HTTP %s availability as a bounded retryable outcome',async statusCode=>{
    const envelope=authorize();m.createProof.mockRejectedValueOnce({statusCode})
    expect(await settlePlatformDecisionProof(envelope,lease)).toMatchObject({status:'reconciliation_required',reason:'PROVIDER_OBJECT_UNAVAILABLE'})
  })
  it('refuses a cyclic error cause rather than accepting an incomplete transient classification',async()=>{
    const envelope=authorize(),error:{code:string;cause?:unknown}={code:'08006'};error.cause=error
    m.createProof.mockRejectedValueOnce(error)
    expect(await settlePlatformDecisionProof(envelope,lease)).toMatchObject({status:'reconciliation_required',reason:'PROOF_SETTLEMENT_FAILURE_UNCLASSIFIED'})
  })

  it('inspects evidence read-only: never seals a missing record', async () => {
    const envelope = authorize()
    expect(await inspectPlatformDecisionProof(envelope)).toEqual({ status: 'pending', decisionId: envelope.decisionId })
    m.rows.push([await ledgerRow(envelope)])
    expect(await inspectPlatformDecisionProof(envelope)).toMatchObject({ status: 'already_recorded' })
    expect(m.createProof).not.toHaveBeenCalled()
  })

  it.each([
    {error:{code:'42501'},reason:'PROOF_SETTLEMENT_LEDGER_REFUSED'},
    {error:{code:'23514'},reason:'PROOF_SETTLEMENT_LEDGER_REFUSED'},
    {error:new Error('unavailable'),reason:'PROOF_SETTLEMENT_FAILURE_UNCLASSIFIED'},
  ])('does not classify a read-only inspector authority/integrity/unknown failure as an outage: $reason',async({error,reason})=>{
    const envelope=authorize();m.readError=error
    for(const options of [undefined,{requireProviderObject:true}]){
      expect(await inspectPlatformDecisionProof(envelope,options)).toEqual({status:'reconciliation_required',decisionId:envelope.decisionId,reason})
    }
    expect(m.createProof).not.toHaveBeenCalled()
  })
  it('retains typed read-only connection unavailability for ordinary status and durable worker retry',async()=>{
    const envelope=authorize();m.readError={cause:{code:'08006'}}
    expect(await inspectPlatformDecisionProof(envelope)).toEqual({status:'pending',decisionId:envelope.decisionId})
    expect(await inspectPlatformDecisionProof(envelope,{requireProviderObject:true})).toEqual({status:'reconciliation_required',decisionId:envelope.decisionId,reason:'LEDGER_READ_UNAVAILABLE'})
    expect(m.createProof).not.toHaveBeenCalled()
  })
})

it('never signs a complete self-hashed envelope without a committed lease', async () => {
  const envelope = authorize()
  expect(await settlePlatformDecisionProof(envelope)).toMatchObject({ status: 'reconciliation_required', reason: 'UNAUTHENTICATED_METADATA_WITHOUT_LEDGER_RECORD' })
  expect(m.createProof).not.toHaveBeenCalled()
})

it('requires provider verification for a leased existing-ledger receipt', async () => {
 const envelope=authorize()
 m.rows.push([await ledgerRow(envelope)])
 expect(await settlePlatformDecisionProof(envelope, lease)).toMatchObject({ status:'reconciliation_required', reason:'PROVIDER_OBJECT_IMMUTABLE_REFERENCE_REQUIRED' })
 expect(m.createProof).not.toHaveBeenCalled()
})
