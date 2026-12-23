import { randomUUID } from 'node:crypto'
import { beforeEach, expect, it, vi } from 'vitest'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { runScheduledInboundExpiry } from '../scheduled-inbound-expiry'

const mocks = vi.hoisted(() => ({ audit: vi.fn() }))
vi.mock('@/lib/auth/canonical-bootstrap', () => ({ currentStateContextEnabled: () => true }))
vi.mock('@/lib/audit/canonical-audit-chain', () => ({ appendCanonicalAuditLog: mocks.audit }))
const input = { organizationId: randomUUID(), sourceId: randomUUID(), policyVersionId: randomUUID(), runId: randomUUID() }
const receipt = () => ({ id: randomUUID(), policySource: 'adopted:v1', policyContentSha256: 'a'.repeat(64),
  executionPlanVersionId: randomUUID(), executionPlanSha256: 'b'.repeat(64), retainDays: 200,
  eligible: 1, disposed: 1, held: 0, runAt: new Date().toISOString(), replayed: true, dueRemaining: false, onHold: false })
const run = (value: unknown) => runScheduledInboundExpiry({ execute: vi.fn().mockResolvedValue([{ receipt: value }]) } as unknown as RLSTx, input)
beforeEach(() => vi.resetAllMocks())

it.each(['executionPlanVersionId', 'executionPlanSha256'] as const)('rejects a receipt with only %s absent', async field => {
  await expect(run({ ...receipt(), [field]: null })).rejects.toThrow()
  expect(mocks.audit).not.toHaveBeenCalled()
})
it('retains legacy read-only replay when both plan binding fields are absent', async () => {
  const legacy = { ...receipt(), executionPlanVersionId: null, executionPlanSha256: null }
  const { replayed, dueRemaining, onHold, ...expected } = legacy
  await expect(run(legacy)).resolves.toMatchObject({ receipt: expected, replayed, dueRemaining, onHold })
  expect(mocks.audit).not.toHaveBeenCalled()
})
it('requires a plan binding before appending a newly issued receipt', async () => {
  await expect(run({ ...receipt(), replayed: false, executionPlanVersionId: null, executionPlanSha256: null })).rejects.toThrow()
  expect(mocks.audit).not.toHaveBeenCalled()
  const value = { ...receipt(), replayed: false }
  const { replayed, dueRemaining, onHold, ...expected } = value
  await expect(run(value)).resolves.toMatchObject({ receipt: expected, replayed, dueRemaining, onHold })
  expect(mocks.audit).toHaveBeenCalledOnce()
})
