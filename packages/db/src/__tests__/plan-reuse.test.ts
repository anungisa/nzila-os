import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPlanReuse, planReuseEnabled, reusePlans } from '../plan-reuse'

type Sent = { scope: string; text: string; params: unknown; options: Record<string, unknown> }

/** The shape of a postgres.js client that matters here: a transaction and a savepoint hand their work a scope of their own. */
function driver() {
  const sent: Sent[] = []
  const scope = (name: string): Record<string, unknown> => ({
    unsafe: (text: string, params: unknown, options: Record<string, unknown>) => {
      sent.push({ scope: name, text, params, options })
      return Promise.resolve([])
    },
    savepoint: (...args: unknown[]) => (args.at(-1) as (inner: unknown) => unknown)(scope(name + '/savepoint')),
  })
  const client: Record<string, unknown> & { begin: (...args: unknown[]) => unknown } = { ...scope('pool'), savepoint: undefined, begin: (...args: unknown[]) => (args.at(-1) as (tx: unknown) => unknown)(scope('transaction')), reserve: async () => scope('reserved') }
  return { client, sent }
}
const client = (value: unknown) => reusePlans(value as never) as unknown as {
  unsafe: (text: string, params?: unknown, options?: unknown) => unknown
  begin: (...args: unknown[]) => Promise<unknown>
  reserve: () => Promise<{ unsafe: (text: string, params?: unknown) => unknown }>
}

afterEach(() => vi.unstubAllEnvs())

describe('which statements keep their plan', () => {
  it('names a text once it has been sent three times, and keeps it named', () => {
    const reuse = createPlanReuse()
    expect([1, 2, 3, 4].map(() => reuse.named('SELECT $1'))).toEqual([false, false, true, true])
    expect(reuse.named('SELECT $1 + 1')).toBe(false)
  })

  it('names at most 200 texts, so text assembled per request cannot fill the server', () => {
    const reuse = createPlanReuse()
    const named = Array.from({ length: 1000 }, (_, i) => [1, 2, 3].map(() => reuse.named(`SELECT $1 -- ${i}`))[2])
    expect(named.filter(Boolean)).toHaveLength(200)
    expect(reuse.named('SELECT $1 -- 0')).toBe(true)
    expect(reuse.named('SELECT $1 -- 999')).toBe(false)
  })

  it('forgets one-off texts and still names a repeated one afterwards', () => {
    const reuse = createPlanReuse()
    for (let i = 0; i < 5000; i++) reuse.named(`SELECT $1 -- once ${i}`)
    expect([1, 2, 3].map(() => reuse.named('SELECT $1 -- often'))[2]).toBe(true)
  })

  it('never names a very long text', () => {
    const reuse = createPlanReuse(), text = 'SELECT $1 -- ' + 'x'.repeat(20_000)
    expect([1, 2, 3, 4].map(() => reuse.named(text))).toEqual([false, false, false, false])
  })
})

describe('a client that reuses plans', () => {
  it('counts one text across the pool, transactions, savepoints and reserved connections', async () => {
    const { client: raw, sent } = driver(), sql = client(raw)
    await sql.unsafe('SELECT $1', ['a'])
    await sql.begin(async (tx: { unsafe: (text: string, params: unknown[]) => unknown; savepoint: (work: (sp: { unsafe: (text: string, params: unknown[]) => unknown }) => unknown) => unknown }) => {
      await tx.unsafe('SELECT $1', ['b'])
      await tx.savepoint((sp) => sp.unsafe('SELECT $1', ['c']))
    })
    await (await sql.reserve()).unsafe('SELECT $1', ['d'])
    expect(sent.map((s) => [s.scope, s.params, s.options.prepare])).toEqual([
      ['pool', ['a'], false], ['transaction', ['b'], false], ['transaction/savepoint', ['c'], true], ['reserved', ['d'], true],
    ])
  })

  it('passes begin options through, and leaves a statement without parameters a simple query', async () => {
    const { client: raw, sent } = driver(), begin = vi.fn(raw.begin)
    raw.begin = begin
    const sql = client(raw)
    await sql.begin('isolation level serializable', async (tx: { unsafe: (text: string) => unknown }) => { for (let i = 0; i < 4; i++) await tx.unsafe('SELECT 1') })
    expect(begin.mock.calls[0]![0]).toBe('isolation level serializable')
    expect(sent.every((s) => !('prepare' in s.options))).toBe(true)
  })

  it('respects a caller that states its own choice, in either argument position', () => {
    const { client: raw, sent } = driver(), sql = client(raw)
    for (let i = 0; i < 4; i++) sql.unsafe('SELECT $1', ['a'], { prepare: false })
    sql.unsafe('SELECT 1', { onexecute: 'x' })
    expect(sent.slice(0, 4).every((s) => s.options.prepare === false)).toBe(true)
    expect(sent[4]).toMatchObject({ params: [], options: { onexecute: 'x' } })
  })

  it('is left exactly as built when DB_PLAN_REUSE is off', () => {
    vi.stubEnv('DB_PLAN_REUSE', 'off')
    const { client: raw } = driver(), unsafe = raw.unsafe
    expect(planReuseEnabled()).toBe(false)
    expect(reusePlans(raw as never)).toBe(raw)
    expect(raw.unsafe).toBe(unsafe)
  })
})
