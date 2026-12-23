import { beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const m = vi.hoisted(() => ({ config: undefined as unknown, dispatch: vi.fn() }))
vi.mock('@/lib/api/framework', () => ({ withApi: (config: unknown, handler: () => Promise<Response>) => { m.config = config; return handler } }))
vi.mock('@/lib/retention/scheduled-retention-dispatch', () => ({ dispatchAdoptedRetentionPlans: m.dispatch }))
const route = await import('../cron/retention-dispositions/route') as unknown as { GET?: unknown; POST: (request: NextRequest) => Promise<Response> }
const post = () => route.POST(new NextRequest('http://localhost/api/cron/retention-dispositions', { method: 'POST' }))
const report = { plans: 1, attempted: 1, recorded: 1, replayed: 0, disposed: 3, held: 0, deferred: 0, failures: [] as unknown[] }
beforeEach(() => m.dispatch.mockReset())

it('is cron-authenticated, answers POST alone and reports what was disposed', async () => {
  expect(m.config).toMatchObject({ auth: { cron: true } })
  expect(route.GET).toBeUndefined()
  m.dispatch.mockResolvedValue(report)
  const response = await post()
  expect(response.status).toBe(200)
  expect(JSON.stringify(await response.json())).toContain('"disposed":3')
})

it('fails the job when a run is refused or unconfirmed', async () => {
  m.dispatch.mockResolvedValue({ ...report, recorded: 0, failures: [{ scope: 'organization:synthetic', reason: 'admission_refused' }] })
  expect((await post()).status).toBeGreaterThanOrEqual(500)
})
