import { beforeEach, describe, expect, it, vi } from 'vitest'

const opened = vi.hoisted(() => [] as Array<{ url: string; connection: Record<string, unknown> }>)
vi.mock('postgres', () => ({
  default: (url: string, options: { connection: Record<string, unknown> }) => {
    opened.push({ url, connection: options.connection })
    return Object.assign(() => undefined, { options: { parsers: {}, serializers: {} }, unsafe: () => undefined, begin: () => undefined })
  },
}))

describe('settings every application connection starts with', () => {
  beforeEach(() => {
    opened.length = 0
    vi.resetModules()
    vi.stubEnv('DATABASE_URL', 'postgresql://tenant@localhost/settings')
    vi.stubEnv('SYSTEM_DATABASE_URL', 'postgresql://system@localhost/settings')
  })

  // Row security makes the planner overestimate a one-millisecond read, and PostgreSQL then compiles it for one to two seconds.
  it('never compiles a query, on the tenant pool or on the system pool', async () => {
    const { client } = await import('../db')
    void client.options
    const { systemDb } = await import('../system-db')
    void systemDb.select
    expect(opened.map(({ url, connection }) => [new URL(url).username, connection.jit])).toEqual([['tenant', 'off'], ['system', 'off']])
    for (const { connection } of opened) expect(Number(connection.statement_timeout)).toBeGreaterThan(0)
  })
})
