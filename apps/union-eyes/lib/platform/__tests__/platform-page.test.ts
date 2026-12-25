import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// The screens over every organization opened on the account marker (is_system_admin) alone and showed members, cases and agreements of the unions.
const h = vi.hoisted(() => ({
  requireUser: vi.fn(),
  authority: vi.fn(),
  audit: vi.fn(),
  tx: { name: 'system transaction' },
  order: [] as string[],
}))
vi.mock('next/navigation', () => ({ redirect: (to: string) => { throw new Error(`REDIRECT ${to}`) } }))
vi.mock('@/lib/api-auth-guard', () => ({ requireUser: h.requireUser }))
vi.mock('../platform-staff', () => ({ requirePlatformStaffAuthority: h.authority }))
vi.mock('@/lib/audit/atomic-audit', () => ({ persistAtomicAudit: h.audit }))
vi.mock('@/lib/db/with-rls-context', () => ({
  withSystemContext: async (work: (tx: unknown) => Promise<unknown>) => { h.order.push('open'); const result = await work(h.tx); h.order.push('commit'); return result },
}))

import { ApiError } from '@/lib/api/framework'
import { readPlatformPage } from '../platform-page'

const page = { name: 'support', capability: 'platform.organization.manage', locale: 'fr-CA' } as const
const read = vi.fn()

beforeEach(() => {
  vi.resetAllMocks()
  h.order.length = 0
  h.requireUser.mockResolvedValue({ userId: 'staff', organizationId: 'org' })
  h.authority.mockResolvedValue({ userId: 'staff', organizationId: 'org' })
  h.audit.mockImplementation(async () => { h.order.push('audit') })
  read.mockImplementation(async () => { h.order.push('read'); return 'figures' })
})

describe('readPlatformPage', () => {
  it('asks for the live authority first, then reads and records in one transaction', async () => {
    expect(await readPlatformPage(page, read)).toBe('figures')

    expect(h.authority).toHaveBeenCalledWith({ userId: 'staff', organizationId: 'org' }, 'platform.organization.manage')
    expect(read).toHaveBeenCalledWith(h.tx)
    expect(h.order).toEqual(['open', 'read', 'audit', 'commit'])
    expect(h.audit).toHaveBeenCalledWith(h.tx, expect.objectContaining({ userId: 'staff', organizationId: 'org', action: 'platform_page.support.read' }))
  })

  it('sends a person without the authority to their own dashboard, having read nothing', async () => {
    h.authority.mockRejectedValue(ApiError.forbidden('no'))

    await expect(readPlatformPage(page, read)).rejects.toThrow('REDIRECT /fr-CA/dashboard')
    expect(h.order).toEqual([])
  })

  it('gives no figures when the read cannot be recorded, and hides no other failure behind a redirect', async () => {
    h.audit.mockRejectedValue(new Error('ledger unavailable'))
    await expect(readPlatformPage(page, read)).rejects.toThrow('ledger unavailable')

    h.authority.mockRejectedValue(new Error('connection lost'))
    await expect(readPlatformPage(page, read)).rejects.toThrow('connection lost')
  })
})

describe('the screens', () => {
  const ROOT = path.resolve(__dirname, '../../..')
  const screens = (readdirSync(path.join(ROOT, 'app'), { recursive: true }) as string[])
    .filter((file) => /(page|layout)\.tsx$/.test(file))
    .map((file) => ({ file, text: readFileSync(path.join(ROOT, 'app', file), 'utf8') }))
  const platform = screens.filter(({ text }) => text.includes('readPlatformPage('))

  it('no screen opens the system role by itself', () => {
    expect(screens.length).toBeGreaterThan(150)
    expect(screens.filter(({ text }) => /\bwithSystemContext\b/.test(text)).map(({ file }) => file)).toEqual([])
  })

  it('every screen over all organizations goes through the gate', () => {
    expect(platform.map(({ file }) => file.split(path.sep).join('/')).sort()).toEqual(
      ['analytics-admin', 'billing-admin', 'customer-success', 'data-source', 'sector-analytics', 'support'].map((name) => `[locale]/dashboard/${name}/page.tsx`),
    )
  })

  it('none reads the unions\' own members, cases or agreements', () => {
    const readers = ['lib/customer-success/dashboard-data.ts', 'lib/dashboard-reads/data-source.ts', 'lib/queries/platform-stats.ts'].map((file) => ({ file, text: readFileSync(path.join(ROOT, file), 'utf8') }))
    const content = /\b(FROM|JOIN)\s+(grievances|claims|organization_members|collective_agreements|claim_deadlines|settlements)\b|SUM\((active_)?member_count\)/i
    expect([...platform, ...readers].filter(({ text }) => content.test(text)).map(({ file }) => file)).toEqual([])
  })
})
