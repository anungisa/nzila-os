import { expect, it, vi } from 'vitest'
vi.mock('../policy', () => ({ resolveRetention: async () => [{ dataClass: 'inbound_payload', retainDays: 180, floorDays: 180, source: 'product_floor' }] }))
vi.mock('@/lib/audit/atomic-audit', () => ({ persistAtomicAudit: vi.fn() }))
const { retentionDue } = await import('../disposition')
it.each([{ rows: [] }, { rows: [{ eligible: -1, held: 0 }] }, { rows: [{ eligible: 1, held: 2 }] }, { rows: [{ eligible: 1.5, held: 0 }] }])('refuses missing or inconsistent due counts rather than fabricating zero: %j', async ({ rows }) => {
  const tx = { execute: vi.fn().mockResolvedValue(rows) }; await expect(retentionDue(tx as never, '11111111-1111-4111-8111-111111111111')).rejects.toThrow('UE_RETENTION_DUE_COUNT_UNAVAILABLE')
})
it('accepts an observed zero count as distinct from unavailable evidence', async () => { const tx = { execute: vi.fn().mockResolvedValue([{ eligible: 0, held: 0 }]) }; expect(await retentionDue(tx as never, '11111111-1111-4111-8111-111111111111')).toMatchObject([{ eligible: 0, held: 0 }]) })
