import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ rows: [] as unknown[][], enforceDecision: vi.fn(), logger: { error: vi.fn() } }))
vi.mock('@nzila/db/platform', () => ({
  platformDb: { select: () => ({ from: () => ({ where: () => ({ limit: async () => m.rows.shift() ?? [] }) }) }) },
}))
vi.mock('@nzila/db/schema', () => ({ auditRecords: { id: 'id', decisionRecordId: 'decision_record_id' } }))
vi.mock('@nzila/decision-core', () => ({ enforceDecision: m.enforceDecision }))
vi.mock('../platform-nar-proof', () => ({ createPlatformNarProofAdapter: () => ({ createProof: vi.fn() }) }))
vi.mock('@/lib/logger', () => ({ logger: m.logger }))

import {
  ensurePlatformDecisionProof, platformDecisionId, platformDecisionObligation, settlePlatformDecisionProof,
} from '../platform-decision-obligation'

const request = {
  decisionType: 'union.case.escalated', organizationId: 'org-1', resourceId: 'case-1',
  actor: { id: 'user-1', type: 'user' as const }, input: { caseId: 'case-1' },
  policy: { id: 'labour.case.escalation', version: '1.0.0', domain: 'labour' as const },
}
const obligation = platformDecisionObligation('union.case.escalated', 'case-1')

beforeEach(() => {
  vi.clearAllMocks()
  m.rows = []
  m.enforceDecision.mockImplementation(async (r: { decisionId: string }) => ({ allowed: true, decision: { id: r.decisionId } }))
})

describe('platform decision proof obligation', () => {
  it('derives one stable UUID-shaped decision id per governed act', () => {
    expect(platformDecisionId('union.case.escalated', 'case-1')).toBe(obligation.decisionId)
    expect(obligation.decisionId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(platformDecisionId('union.case.escalated', 'case-2')).not.toBe(obligation.decisionId)
    expect(platformDecisionId('union.grievance.intake.submitted', 'case-1')).not.toBe(obligation.decisionId)
  })

  it('records the proof under the obligation id when the ledger holds none', async () => {
    const settled = await ensurePlatformDecisionProof(obligation, request)
    expect(settled).toMatchObject({ status: 'recorded', decisionId: obligation.decisionId })
    expect(m.enforceDecision).toHaveBeenCalledWith(expect.objectContaining({ decisionId: obligation.decisionId, emitAuditPayload: true }))
  })

  it('never records a second proof for an obligation the ledger already holds', async () => {
    m.rows.push([{ id: 'audit-1' }])
    expect(await ensurePlatformDecisionProof(obligation, request))
      .toEqual({ status: 'already_recorded', decisionId: obligation.decisionId, auditRecordId: 'audit-1' })
    expect(m.enforceDecision).not.toHaveBeenCalled()
  })

  it('resolves a concurrent settlement that won the unique decision id to the winning record', async () => {
    m.rows.push([], [{ id: 'audit-winner' }])
    m.enforceDecision.mockRejectedValueOnce(Object.assign(new Error('duplicate'), { cause: { code: '23505' } }))
    expect(await ensurePlatformDecisionProof(obligation, request))
      .toEqual({ status: 'already_recorded', decisionId: obligation.decisionId, auditRecordId: 'audit-winner' })
  })

  it('leaves the obligation pending, without throwing, when the platform ledger is unavailable after the commit', async () => {
    m.enforceDecision.mockRejectedValueOnce(new Error('platform ledger unavailable'))
    await expect(ensurePlatformDecisionProof(obligation, request)).rejects.toThrow('platform ledger unavailable')
    m.enforceDecision.mockRejectedValueOnce(new Error('platform ledger unavailable'))
    expect(await settlePlatformDecisionProof(obligation, request)).toEqual({ status: 'pending', decisionId: obligation.decisionId })
    expect(m.logger.error).toHaveBeenCalledOnce()
  })
})
