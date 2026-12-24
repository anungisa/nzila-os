import { afterEach, expect, it, vi } from 'vitest'
import { PgDialect } from 'drizzle-orm/pg-core'
import { AUTH_EXECUTION_ROLES, authContextSettings, authExecutionRole } from '../auth-storage-authority'
import type { SQL } from 'drizzle-orm'

async function fixture() {
  vi.resetModules()
  vi.stubEnv('AUTH_DATABASE_URL', 'postgres://auth-gateway@example.invalid/auth')
  vi.stubEnv('AUTH_SYSTEM_DATABASE_URL', 'postgres://auth-system-gateway@example.invalid/auth')
  const clients: Array<{ end: ReturnType<typeof vi.fn> }> = []
  const postgres = vi.fn(() => {
    const client = { end: vi.fn(async () => {}) }
    clients.push(client)
    return client
  })
  const principal = { gateway: true, other_gateway: false, rolsuper: false, rolbypassrls: false, rolcreatedb: false, rolcreaterole: false, rolinherit: false, rolcanlogin: true, owns_auth: false, installed: ['nzila_auth'] as string[] | null }
  const tx = { execute: vi.fn(async (_statement: SQL) => [principal]) }
  vi.doMock('postgres', () => ({ default: postgres }))
  vi.doMock('drizzle-orm/postgres-js', () => ({ drizzle: () => ({ transaction: async (callback: (value: typeof tx) => unknown) => callback(tx) }) }))
  const module = await import('../auth-client')
  return { module, postgres, clients, tx }
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
  vi.doUnmock('postgres')
  vi.doUnmock('drizzle-orm/postgres-js')
})

it('checks the login and installs the role and every selector, including cleared ones, in one query before the callback', async () => {
  const { module, tx } = await fixture()
  const context = { phase: 'identity', userId: 'owned-user' } as const
  const dialect = new PgDialect()
  await module.executeAuthContext(context, async () => {
    expect(tx.execute).toHaveBeenCalledTimes(1)
    const statement = dialect.sqlToQuery(tx.execute.mock.calls[0]![0])
    const selectors = Object.entries(authContextSettings(context)).flat()
    const expected = ['role', authExecutionRole(context), ...selectors, 'lock_timeout', '5s', 'statement_timeout', '15s']
    const [gateway, otherGateway, ...installed] = statement.params
    expect([gateway, otherGateway]).toEqual([AUTH_EXECUTION_ROLES.gateway, AUTH_EXECUTION_ROLES.systemGateway])
    expect(installed).toEqual(expected)
    expect(statement.sql.match(/set_config\(/g)).toHaveLength(expected.length / 2)
    expect(statement.sql).not.toContain('owned-user')
    expect(expected).toContain('')
  })
})

it('leaves the role and selectors alone unless every login check passes', async () => {
  const { module, tx } = await fixture()
  await module.executeAuthContext({ phase: 'identity', userId: 'owned-user' }, async () => undefined)
  const { sql } = new PgDialect().sqlToQuery(tx.execute.mock.calls[0]![0])
  const guard = sql.match(/CASE WHEN ([\s\S]*?) THEN ARRAY\[([\s\S]*?)\] END/)!
  expect(guard[1]!.replace(/\blogin\./g, '').replace(/\s+/g, ' ').trim()).toBe(
    'gateway AND rolcanlogin AND NOT (other_gateway OR rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolinherit OR owns_auth)')
  expect(guard[2].match(/set_config\(/g)).toHaveLength(sql.match(/set_config\(/g)!.length)
})

it('propagates a settings failure without entering the authenticated callback', async () => {
  const { module, tx } = await fixture()
  const error = new Error('settings refused')
  tx.execute.mockRejectedValueOnce(error)
  const callback = vi.fn()
  await expect(module.executeAuthContext({ phase: 'identity', userId: 'owned-user' }, callback))
    .rejects.toBe(error)
  expect(callback).not.toHaveBeenCalled()
})

it.each([
  ['superuser', { rolsuper: true }], ['row-security bypass', { rolbypassrls: true }], ['inherited rights', { rolinherit: true }],
  ['nothing installed', { installed: null }], ['no gateway membership', { gateway: false }], ['both gateways', { other_gateway: true }], ['auth table owner', { owns_auth: true }],
])('refuses an unsafe login (%s) without entering the callback', async (_name, unsafe) => {
  const { module, tx } = await fixture()
  const [safe] = await tx.execute(undefined as never)
  tx.execute.mockResolvedValueOnce([{ ...safe!, ...unsafe }])
  const callback = vi.fn()
  await expect(module.executeAuthContext({ phase: 'identity', userId: 'owned-user' }, callback))
    .rejects.toThrow('Unsafe auth database principal')
  expect(callback).not.toHaveBeenCalled()
})

it('uses independently bounded dedicated gateway pools and closes both without changing identity authority', async () => {
  vi.stubEnv('AUTH_DB_POOL_MAX', '1')
  vi.stubEnv('AUTH_SYSTEM_DB_POOL_MAX', '2')
  const { module, postgres, clients } = await fixture()
  const result = await Promise.all([
    ...Array.from({ length: 12 }, () => module.executeAuthContext({ phase: 'identity', userId: 'owned-user' }, async () => 'identity')),
    module.executeAuthContext({ phase: 'cleanup', actorUserId: 'owned-operator', reason: 'bounded test' }, async () => 'cleanup'),
  ])
  expect(result).toHaveLength(13)
  expect(postgres).toHaveBeenCalledTimes(2)
  expect(postgres).toHaveBeenCalledWith('postgres://auth-gateway@example.invalid/auth', { max: 1, idle_timeout: 30, prepare: false })
  expect(postgres).toHaveBeenCalledWith('postgres://auth-system-gateway@example.invalid/auth', { max: 2, idle_timeout: 30, prepare: false })
  await module.closeAuthClients()
  expect(clients.every(client => client.end.mock.calls.length === 1)).toBe(true)
})

it('preserves the existing five-connection default for deployments without a pool override', async () => {
  vi.stubEnv('AUTH_DB_POOL_MAX', undefined)
  const { module, postgres } = await fixture()
  await module.executeAuthContext({ phase: 'identity', userId: 'owned-user' }, async () => undefined)
  expect(postgres).toHaveBeenCalledWith(expect.any(String), { max: 5, idle_timeout: 30, prepare: false })
  await module.closeAuthClients()
})

it.each(['0', '-1', '1.5', 'NaN', '', 'bad'])('refuses invalid cap %j before opening a connection or executing a callback', async value => {
  vi.stubEnv('AUTH_DB_POOL_MAX', value)
  const { module, postgres } = await fixture()
  const callback = vi.fn()
  await expect(module.executeAuthContext({ phase: 'identity', userId: 'owned-user' }, callback)).rejects.toThrow('AUTH_DB_POOL_MAX must be a positive integer')
  expect(postgres).not.toHaveBeenCalled()
  expect(callback).not.toHaveBeenCalled()
})
