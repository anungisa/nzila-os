import { randomUUID } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { processScheduledDispositionPlan } from '../scheduled-disposition-batch'
const input = () => ({ organizationId: randomUUID(), sourceId: randomUUID(), policyVersionId: randomUUID(), runId: randomUUID() })
const transaction = async <T>(work: (tx: never) => Promise<T>) => work({} as never)
it('rejects oversized and repeated dispatch identities before any transaction', async () => {
  const tx = vi.fn(transaction), entry = input()
  for (const entries of [Array.from({ length: 21 }, input), [entry, entry]]) await expect(processScheduledDispositionPlan(tx, { schema: 'ue.scheduled-disposition-plan.v1', entries })).rejects.toThrow()
  expect(tx).not.toHaveBeenCalled()
})
it('retains exact run identity after uncertain commits and exposes no error payload', async () => {
  const entry = input(), run = vi.fn().mockRejectedValue(new Error('SECRET synthetic source credential'))
  const plan = { schema: 'ue.scheduled-disposition-plan.v1' as const, entries: [entry] }
  const first = await processScheduledDispositionPlan(transaction, plan, undefined, run)
  expect(first.results).toMatchObject([{ ...entry, status: 'execution_unconfirmed' }]); expect(JSON.stringify(first)).not.toContain('SECRET')
  await processScheduledDispositionPlan(transaction, plan, undefined, run)
  expect(run.mock.calls.map(call => call[1])).toEqual([entry, entry])
})
it('stops dispatching further scopes after cancellation without manufacturing a success receipt', async () => {
  const abort = new AbortController(), run = vi.fn().mockImplementation(async () => { abort.abort(); throw new Error('cancelled') })
  await expect(processScheduledDispositionPlan(transaction, { schema: 'ue.scheduled-disposition-plan.v1', entries: [input(), input()] }, abort.signal, run)).rejects.toThrow()
  expect(run).toHaveBeenCalledOnce()
})
