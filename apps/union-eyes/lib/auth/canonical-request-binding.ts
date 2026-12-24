import { currentStateContextEnabled } from './canonical-bootstrap'

/**
 * One canonical organization binding for a whole raw route handler (one not built on `withApi`, which has its own
 * `canonicalRequestScope`). Without it every step that needs the actor (the entitlement check, the case transaction, the evidence pack)
 * establishes and retires its own session bridge, and each bridge waits on the actor's per-principal case-mail lock.
 *
 * The handler answers every failure itself. When no binding can be established it runs exactly as it would have without one and
 * returns its own refusal, so this never decides who may do what.
 */
export async function withRequestBinding<T>(handler: () => Promise<T>): Promise<T> {
  if (!currentStateContextEnabled()) return handler()
  const { withCanonicalApiContext } = await import('./canonical-context')
  let established = false
  try {
    return await withCanonicalApiContext(() => {
      established = true
      return handler()
    })
  } catch (error) {
    // Once the handler has started, its error is the answer; running it a second time could repeat a write.
    if (established) throw error
    return handler()
  }
}
