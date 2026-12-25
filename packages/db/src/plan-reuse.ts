/**
 * Plan reuse for the statements a server sends over and over.
 *
 * drizzle's postgres.js driver sends every statement unnamed. PostgreSQL then parses and plans it again each time, and the
 * driver waits one more round trip to learn the parameter types. A signed-in request sends dozens of statements whose text
 * never changes, so most of the database's work on them was repeated planning.
 *
 * reusePlans names a statement once its text has been sent AFTER times by this process. PostgreSQL keeps the plan on that
 * connection and revalidates it itself: a plan that depends on row-level security is rebuilt when the role changes, and any
 * plan is rebuilt when a table it reads changes. Parameters and session settings are read at every execution, so a reused
 * plan never carries one person's values into another's request.
 *
 * Bounded on purpose. Text assembled per request (a list of twelve, then thirteen, identifiers) would otherwise leave a plan
 * on every connection for each variant, so a process names at most MAX_STATEMENTS texts, and never a very long one.
 *
 * A pooler that hands out a different server connection per transaction cannot be used with named statements. The deployment
 * template keeps PgBouncer off; an installation that adds one sets DB_PLAN_REUSE=off.
 */
import type postgres from 'postgres'

const AFTER = 3
const MAX_STATEMENTS = 200
const MAX_CANDIDATES = 2000
const MAX_TEXT = 16_384

export interface PlanReuse {
  /** Whether this occurrence of the text is sent under a name. */
  named(text: string): boolean
}

export function createPlanReuse(): PlanReuse {
  const names = new Set<string>()
  let seen = new Map<string, number>()
  return {
    named(text) {
      if (names.has(text)) return true
      if (names.size >= MAX_STATEMENTS || text.length > MAX_TEXT) return false
      const count = (seen.get(text) ?? 0) + 1
      if (count < AFTER) {
        // One-off texts are forgotten together instead of being kept for the life of the process.
        if (seen.size >= MAX_CANDIDATES) seen = new Map()
        seen.set(text, count)
        return false
      }
      seen.delete(text)
      names.add(text)
      return true
    },
  }
}

type Unsafe = (text: string, params?: unknown[] | Record<string, unknown>, options?: Record<string, unknown>) => unknown
type Scope = { unsafe: Unsafe; savepoint?: (...args: unknown[]) => unknown }
type Client = Scope & { begin: (...args: unknown[]) => unknown; reserve?: () => Promise<Scope> }

export function planReuseEnabled(): boolean {
  return process.env.DB_PLAN_REUSE !== 'off'
}

/** Apply to a client built with `prepare: planReuseEnabled()`. Without parameters a statement stays a simple query. */
export function reusePlans<T extends postgres.Sql>(client: T, reuse: PlanReuse = createPlanReuse()): T {
  if (!planReuseEnabled()) return client
  const scoped = (scope: Scope): Scope => {
    const unsafe = scope.unsafe
    scope.unsafe = (text, params, options) => {
      // postgres.js also accepts the options in place of the parameters.
      const values = Array.isArray(params) ? params : [], settings = options ?? (Array.isArray(params) ? {} : (params ?? {}))
      return unsafe(text, values, values.length > 0 && !('prepare' in settings) ? { ...settings, prepare: reuse.named(text) } : settings)
    }
    // A transaction and a savepoint each hand their work a scope of their own.
    if (scope.savepoint) scope.savepoint = within(scope.savepoint)
    return scope
  }
  const within = (open: (...args: unknown[]) => unknown) => (...args: unknown[]) => {
    const work = args.at(-1)
    return typeof work === 'function' ? open(...args.slice(0, -1), (scope: Scope) => work(scoped(scope))) : open(...args)
  }
  const target = client as unknown as Client
  scoped(target)
  target.begin = within(target.begin)
  if (target.reserve) {
    const reserve = target.reserve
    target.reserve = async () => scoped(await reserve())
  }
  return client
}
