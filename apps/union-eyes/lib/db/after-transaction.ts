/**
 * Work that must happen once the current request transaction has ended, whichever way it ended.
 *
 * A route runs inside one tenant transaction, and a nested scope is only a savepoint of it. A record that has to outlive a rolled-back
 * request (a refusal: the refusal itself is what rolls the request back) therefore cannot be written there, and writing it on a second
 * connection while the first one still holds the organization's audit chain would make the request wait on itself. It is queued here and
 * written as soon as the transaction has committed or rolled back, before the request is answered.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { logger } from '@/lib/logger'

type SettledWork = () => Promise<void>
const settled = new AsyncLocalStorage<SettledWork[]>()

/** Queues `work` for the end of the outermost tenant transaction. False when there is none: the caller then does the work itself. */
export function afterTransactionSettles(work: SettledWork): boolean {
  const queue = settled.getStore()
  if (!queue) return false
  queue.push(work)
  return true
}

/** Runs the outermost tenant transaction and, once it has ended, the work queued inside it. A failure there never changes its result. */
export async function settlingTransaction<T>(transaction: () => Promise<T>): Promise<T> {
  const queue: SettledWork[] = []
  try {
    return await settled.run(queue, transaction)
  } finally {
    for (const work of queue) {
      try {
        await work()
      } catch (error) {
        logger.error('work_after_transaction_failed', { error })
      }
    }
  }
}
