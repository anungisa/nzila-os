import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * Resolve the signed-in actor once per request instead of once per caller.
 *
 * One API request asks "who is this?" from its wrapper, its database context, its authorization kernel and its audit
 * trail. Each answer re-validated the same cookie in its own transaction: up to sixteen validations and several hundred
 * statements for one read. Inside an explicit request scope the first live answer is shared.
 *
 * What stays live on every use, so a shared answer grants nothing by itself:
 *  - the organization binder re-reads the active user and membership before it issues a business token;
 *  - PostgreSQL re-reads the parent session on every statement that token runs.
 *
 * Bounds: only successful answers are kept, for at most ACTOR_RESOLUTION_TTL_MS, only until the scope's operation
 * settles, and never across a change to sessions or credentials made in the same request (forgetActorResolutions).
 */
export const ACTOR_RESOLUTION_TTL_MS = 5_000

interface Scope {
  active: boolean
  answers: Map<string, { value: Promise<unknown>; expiresAt: number }>
}

const scopes = new AsyncLocalStorage<Scope>()

export async function withActorResolution<T>(operation: () => Promise<T>): Promise<T> {
  if (scopes.getStore()?.active) return operation()
  const scope: Scope = { active: true, answers: new Map() }
  try {
    return await scopes.run(scope, operation)
  } finally {
    // Detached work must resolve its own actor.
    scope.active = false
    scope.answers.clear()
  }
}

/** The key must name the exact credential the answer was derived from; `keep` says which answers are a resolved actor. */
export function resolveActorOnce<T>(
  key: string,
  resolve: () => Promise<T>,
  keep: (answer: T) => boolean = (answer) => answer !== null && answer !== undefined,
): Promise<T> {
  const scope = scopes.getStore()
  if (!scope?.active) return resolve()
  const known = scope.answers.get(key)
  if (known && known.expiresAt > Date.now()) return known.value as Promise<T>
  const value = resolve()
  const entry = { value: value as Promise<unknown>, expiresAt: Date.now() + ACTOR_RESOLUTION_TTL_MS }
  scope.answers.set(key, entry)
  const forget = () => {
    if (scope.answers.get(key) === entry) scope.answers.delete(key)
  }
  // A refusal is never remembered: the next caller asks again.
  void value.then((answer) => { if (!keep(answer)) forget() }, forget)
  return value
}

/** Inside a principal's own transaction every question is answered (or refused) live, never from memory. */
export function withoutActorResolution<T>(operation: () => Promise<T>): Promise<T> {
  // The remembered answers stay reachable only so that a session change made here can clear them.
  return scopes.run({ active: false, answers: scopes.getStore()?.answers ?? new Map() }, operation)
}

/** Call after any change to sessions, credentials or authority in this request. */
export function forgetActorResolutions(): void {
  scopes.getStore()?.answers.clear()
}
