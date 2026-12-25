import { beforeEach, describe, expect, it, vi } from 'vitest'

/** One request transaction and one system connection, as two logs, so a record says which of them it was written on and when. */
const m = vi.hoisted(() => ({ log: [] as string[], held: false, systemFails: false, error: vi.fn() }))

vi.mock('@/lib/db/with-rls-context', () => ({
  withRLSContext: async (_context: unknown, fn: (tx: unknown) => Promise<unknown>) => fn({ on: 'request' }),
  withSystemContext: async (fn: (tx: unknown) => Promise<unknown>) => {
    if (m.systemFails) throw new Error('no connection')
    const out = await fn({ on: 'system', execute: async () => [] })
    m.log.push('system commit')
    return out
  },
}))
vi.mock('@/lib/audit/atomic-audit', () => ({
  persistAtomicAudit: async (tx: { on: string }, entry: { action: string }, outcome = 'success') => { m.log.push(`${tx.on}: ${entry.action} ${outcome}`) },
}))
vi.mock('@/lib/logger', () => ({ logger: { error: m.error } }))

import { tenantContextStorage } from '@/db/tenant-context-storage'
import { settlingTransaction } from '@/lib/db/after-transaction'
import { persistIndependentAudit, persistRefusalAudit } from '../independent-audit'

const entry = (action: string) => ({ organizationId: '11111111-1111-4111-8111-111111111111', userId: 'u1', action, resourceType: 'thing' })
const requestDb = { execute: async () => [{ held: m.held }] }

/** A request transaction as withRLSContext opens it: work queued inside runs once it has ended. */
const request = <T>(handler: () => Promise<T>): Promise<T> =>
  settlingTransaction(async () => {
    try {
      const out = await tenantContextStorage.run(requestDb as never, handler)
      m.log.push('request commit')
      return out
    } catch (error) {
      m.log.push('request rollback')
      throw error
    }
  })

beforeEach(() => {
  m.log = []
  m.held = false
  m.systemFails = false
  m.error.mockClear()
})

describe('persistIndependentAudit', () => {
  it('commits on its own connection before the request goes on, so a later rollback cannot remove it', async () => {
    await expect(request(async () => {
      await persistIndependentAudit(entry('provider.call.requested'))
      m.log.push('effect')
      throw new Error('later step failed')
    })).rejects.toThrow('later step failed')
    expect(m.log).toEqual(['system: provider.call.requested success', 'system commit', 'effect', 'request rollback'])
  })

  it('uses the organization\'s own transaction when no request transaction is open', async () => {
    await persistIndependentAudit(entry('provider.call.requested'))
    expect(m.log).toEqual(['request: provider.call.requested success'])
  })

  it('refuses at once, instead of waiting for itself, when the request already holds the organization\'s audit chain', async () => {
    m.held = true
    await expect(request(() => persistIndependentAudit(entry('provider.call.requested')))).rejects.toThrow('AUDIT_RECORD_CANNOT_PRECEDE_AN_UNCOMMITTED_CHANGE')
    expect(m.log).toEqual(['request rollback'])
  })
})

describe('persistRefusalAudit', () => {
  const refuse = () => request(async () => {
    await persistRefusalAudit(entry('case.assign'))
    throw new Error('not permitted')
  })

  it('is written after the refused request has rolled back, also when that request held the audit chain', async () => {
    m.held = true
    await expect(refuse()).rejects.toThrow('not permitted')
    expect(m.log).toEqual(['request rollback', 'system: case.assign failure', 'system commit'])
  })

  it('leaves the refusal as it is, and reports the loss, when the record cannot be written', async () => {
    m.systemFails = true
    await expect(refuse()).rejects.toThrow('not permitted')
    expect(m.error).toHaveBeenCalledWith('refusal_audit_not_recorded', expect.objectContaining({ action: 'case.assign' }))
  })

  it('is written directly when no request transaction is open', async () => {
    await persistRefusalAudit(entry('case.assign'))
    expect(m.log).toEqual(['request: case.assign failure'])
  })
})
