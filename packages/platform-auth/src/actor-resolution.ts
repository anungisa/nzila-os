import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * Resolve the signed-in actor once per request instead of once per caller.
 *
 * One API request asks "who is this?" from its wrapper, its database context, its authorization kernel and its audit
 * trail. Each answer re-validated the same cookie in its own transaction: up to sixteen validations and several hundred
 * statements for one read. Inside an explicit request scope the first live answer is shared between those readers.
 *
 * A shared answer identifies the caller; it is not authority to change anything:
 *  - the organization binder re-reads the active user and membership, and PostgreSQL re-reads the parent session on every
 *    business statement; a provider sign-in, which has no parent session, is resolved live by the binder;
 *  - every helper that opens a principal's own auth transaction (tenant administration, lifecycle, MFA administration)
 *    resolves live through withoutActorResolution, because PostgreSQL does not re-read the session for those writes.
 *
 * Bounds: only successful answers are kept, all of them expire together at most ACTOR_RESOLUTION_TTL_MS after the first,
 * none outlive the operation, and once a request changes sessions, credentials or authority it remembers nothing more.
 */
export const ACTOR_RESOLUTION_TTL_MS = 5_000

interface Scope {
  active: boolean
  answers: Map<string, Promise<unknown>>
  expiresAt: number
  outer?: Scope
}

const scopes = new AsyncLocalStorage<Scope>()

function close(scope: Scope | undefined): void {
  for (let current = scope; current; current = current.outer) {
    current.active = false
    current.answers.clear()
  }
}

export async function withActorResolution<T>(operation: () => Promise<T>): Promise<T> {
  // A nested handler belongs to the same request, including one that has stopped remembering.
  if (scopes.getStore()) return operation()
  const scope: Scope = { active: true, answers: new Map(), expiresAt: 0 }
  try {
    return await scopes.run(scope, operation)
  } finally {
    // Detached work must resolve its own actor.
    close(scope)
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
  // One deadline for the whole scope: an answer built from another answer must not extend it.
  if (Date.now() >= scope.expiresAt) {
    scope.answers = new Map()
    scope.expiresAt = Date.now() + ACTOR_RESOLUTION_TTL_MS
  }
  const { answers } = scope
  const known = answers.get(key)
  if (known) return known as Promise<T>
  const value = resolve()
  answers.set(key, value)
  const forget = () => {
    if (answers.get(key) === value) answers.delete(key)
  }
  // A refusal is never remembered: the next caller asks again.
  void value.then((answer) => { if (!keep(answer)) forget() }, forget)
  return value
}

/** Everything inside is answered, or refused, live. A change made inside also ends the enclosing request's memory. */
export function withoutActorResolution<T>(operation: () => Promise<T>): Promise<T> {
  return scopes.run({ active: false, answers: new Map(), expiresAt: 0, outer: scopes.getStore() }, operation)
}

/**
 * Call on any change to sessions, credentials or authority. The request remembers nothing from here on, so a lookup that
 * runs beside the change, before it commits, cannot put the old answer back.
 */
export function forgetActorResolutions(): void {
  close(scopes.getStore())
}
