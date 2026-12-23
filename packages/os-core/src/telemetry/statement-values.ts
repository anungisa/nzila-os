/**
 * Keeps statement values out of logs and error reports (SEC-06).
 *
 * A failed query's message ends with every value it was given: case reasons, names, addresses. The statement and the
 * database's own reason are what an operator needs; the values belong to the people in the record. This module has no
 * imports so the server, edge and browser reporters can all apply it.
 */
// Only a line that names a source position is a stack frame: a narrative can also hold an indented line starting "at".
const FRAME = String.raw`\n\s+at (?:async )?(?:[^\n]* \()?[^\s()]*[/\\.:][^\s()]*:\d+:\d+\)?|\n\s+at [^\s()]+ \(<anonymous>\)`
const BOUND_VALUES = new RegExp(String.raw`(?:\n|\\n)params:[\s\S]*?((?:${FRAME})*)$`)
const MAX_DEPTH = 8

/** Removes the bound values and keeps any stack frames that follow them. */
export function withoutBoundValues(text: string): string {
  return text.replace(BOUND_VALUES, '\nparams: [REDACTED]$1')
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
