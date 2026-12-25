/**
 * Keeps statement values out of logs and error reports (SEC-06).
 *
 * A failed query's message ends with every value it was given: case reasons, names, addresses. The statement and the
 * database's own reason are what an operator needs; the values belong to the people in the record. This module has no
 * imports so the server, edge and browser reporters can all apply it.
 */
const MARKERS = ['\nparams:', '\\nparams:'] // As written, and inside a string that was already serialised.
const MAX_DEPTH = 8

/** Removes the bound values and everything after them: text cannot show where a value ends and a stack frame begins. */
export function withoutBoundValues(text: string): string {
  const found = MARKERS.map(marker => text.indexOf(marker)).filter(index => index >= 0)
  return found.length ? text.slice(0, Math.min(...found)) + '\nparams: [REDACTED]' : text
}

/** An error's own stack repeats its message and then lists frames, so here the values can go and the frames can stay. */
export function stackWithoutBoundValues({ message, stack }: { message: string; stack?: string }): string | undefined {
  if (!stack) return stack
  const end = message ? stack.indexOf(message) + message.length : -1
  return end < message.length || !message ? withoutBoundValues(stack) : withoutBoundValues(stack.slice(0, end)) + withoutBoundValues(stack.slice(end))
}

export function withoutPrivateValues(value: unknown, depth = 0, seen: WeakSet<object> = new WeakSet()): unknown {
  if (typeof value === 'string') return withoutBoundValues(value)
  if (value === null || typeof value !== 'object') return value
  if (seen.has(value)) return '[CIRCULAR]'
  if (depth >= MAX_DEPTH) return '[TRUNCATED]'
  seen.add(value)
  try {
    if (value instanceof Error) {
      const { code, cause } = value as { code?: unknown; cause?: unknown }
      return {
        name: value.name, message: withoutBoundValues(value.message), ...(typeof code === 'string' ? { code } : {}),
        ...(cause === undefined ? {} : { cause: withoutPrivateValues(cause, depth + 1, seen) }),
      }
    }
    if (Array.isArray(value)) return value.map(item => withoutPrivateValues(item, depth + 1, seen))
    const prototype = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null) return value
    const isQuery = 'query' in value && 'params' in value
    return Object.fromEntries(Object.entries(value).map(([key, item]) =>
      [key, isQuery && key === 'params' ? '[REDACTED]' : withoutPrivateValues(item, depth + 1, seen)]))
  } finally {
    seen.delete(value)
  }
}

/** For Sentry's `beforeSend` and `beforeSendLog`: automatic capture never passes through the application's logger. */
export function withoutPrivateReportValues<T extends object>(report: T): T {
  const fields = ['message', 'logentry', 'exception', 'extra', 'contexts', 'breadcrumbs', 'attributes'] as const
  const record = report as Record<string, unknown>
  for (const field of fields) if (field in record) record[field] = withoutPrivateValues(record[field])
  return report
}
