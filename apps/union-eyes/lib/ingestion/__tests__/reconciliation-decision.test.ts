import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ execute: vi.fn(), audit: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/db/db', () => ({ db: { execute: m.execute } }))
vi.mock('@/db', () => ({ db: { execute: m.execute } }))
vi.mock('@/lib/audit/atomic-audit', () => ({ persistAtomicAudit: m.audit }))
import { decideReconciliationItem } from '../reconciliation'

const item = { id: 'item', batch_id: 'batch', state: 'open', reason_code: 'UNSUPPORTED_FIELD', record_fingerprint: 'print', detail: { holds: [{ reason: 'UNSUPPORTED_FIELD', detail: { fields: ['legacy_score'] } }] } }
const decide = (decision: 'replay' | 'reject', mapping?: Record<string, unknown>) =>
  decideReconciliationItem({ organizationId: 'org', itemId: 'item', decision, reason: 'Synthetic review', operationId: 'operation', decidedBy: 'reviewer', mapping: mapping as never })

describe('the choices a reviewer sends with a decision', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    m.execute.mockResolvedValueOnce([item]).mockResolvedValueOnce([{ at: '2026-01-01T00:00:00.000000Z' }]).mockResolvedValue([])
  })
  // The route names every choice there is; the ones not made are undefined.
  it('reads a choice not made as not made', async () => {
    await expect(decide('replay', { documentaryFields: ['legacy_score'], confidentiality: undefined, representativeHistoricalOnly: undefined })).resolves.toMatchObject({ state: 'decided' })
    expect(m.audit.mock.calls[0][1].details.mapping).toEqual({ documentaryFields: ['legacy_score'] })
  })
  it('accepts a rejection sent with none of them', async () => {
    await expect(decide('reject', { documentaryFields: undefined, confidentiality: undefined })).resolves.toMatchObject({ state: 'resolved' })
  })
  it('still refuses a choice the record was not held for', async () => {
    await expect(decide('replay', { documentaryFields: ['legacy_score'], confidentiality: { X: 'case_restricted' } })).rejects.toThrow('RECONCILIATION_MAPPING_NOT_PERMITTED')
  })
  it('still refuses a choice sent with a rejection', async () => {
    await expect(decide('reject', { documentaryFields: ['legacy_score'] })).rejects.toThrow('RECONCILIATION_MAPPING_NOT_PERMITTED')
  })
})
