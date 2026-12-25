import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ connect: vi.fn(), end: vi.fn() }))
vi.mock('postgres', () => ({ default: mocks.connect }))
vi.mock('drizzle-orm/postgres-js', () => ({ drizzle: (connection: unknown) => ({ connection }) }))

import { withDisposableDatabase } from '../client'

describe('withDisposableDatabase', () => {
  beforeEach(() => {
    vi.stubEnv('DATABASE_URL', 'postgresql://disposable.invalid/db')
    mocks.connect.mockReset().mockReturnValue({ end: mocks.end })
    mocks.end.mockReset().mockResolvedValue(undefined)
  })
  afterEach(() => vi.unstubAllEnvs())

  it('opens one connection with the ordinary login and closes it after the work', async () => {
    const value = await withDisposableDatabase(async () => {
      expect(mocks.end).not.toHaveBeenCalled()
      return 'read'
    })
    expect(value).toBe('read')
    expect(mocks.connect).toHaveBeenCalledTimes(1)
    expect(mocks.connect.mock.calls[0][0]).toBe('postgresql://disposable.invalid/db')
    expect(mocks.connect.mock.calls[0][1]).toMatchObject({ max: 1 })
    expect(mocks.end).toHaveBeenCalledTimes(1)
  })

  it('closes the connection and keeps the original error when the work fails', async () => {
    await expect(withDisposableDatabase(async () => { throw new Error('read refused') })).rejects.toThrow('read refused')
    expect(mocks.end).toHaveBeenCalledTimes(1)
  })

  it('refuses to run without a configured database', async () => {
    vi.stubEnv('DATABASE_URL', '')
    await expect(withDisposableDatabase(async () => 'never')).rejects.toThrow('DATABASE_URL')
    expect(mocks.connect).not.toHaveBeenCalled()
  })
})
