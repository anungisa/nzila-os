import type { SqlExecutor } from '@/lib/authority/store/executor'

/** Authoritative policy and source evaluation shares the database wall clock. */
export async function readPortabilityClock(exec: SqlExecutor) {
  const rows = (await exec.query<{ now_ms: string | number }>(
    'SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS now_ms')).rows
  const value = rows.length === 1 ? Number(rows[0].now_ms) : NaN
  if (!Number.isSafeInteger(value) || value <= 0 || value > 8_640_000_000_000_000)
    throw Error('EXIT_PORTABILITY_DATABASE_CLOCK_UNAVAILABLE')
  return new Date(value)
}
