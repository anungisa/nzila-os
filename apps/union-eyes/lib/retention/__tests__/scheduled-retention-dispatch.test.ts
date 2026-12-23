import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ rows: [] as unknown[], run: vi.fn() }))
vi.mock('@/lib/db/system-transaction-scope', () => ({ withSystemContext: (work: (tx: unknown) => unknown) => work({ execute: async () => ({ rows: m.rows }) }) }))
vi.mock('../scheduled-disposition-runtime', () => ({ runScheduledDispositionPlan: m.run }))
const { dispatchAdoptedRetentionPlans } = await import('../scheduled-retention-dispatch')

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const row = (org: number, run = 300 + org) => ({ organization_id: id(org), source_id: id(100 + org), policy_version_id: id(200 + org), run_id: id(run) })
const settled = (replayed: boolean, disposed = 4, held = 0) => ({ status: 'recorded', result: { replayed, receipt: { disposed, held } } })
beforeEach(() => { m.rows = []; m.run.mockReset() })

describe('scheduled dispatch of adopted retention plans', () => {
  it('does nothing when no organization has a run due', async () => {
    expect(await dispatchAdoptedRetentionPlans()).toMatchObject({ plans: 0, attempted: 0, failures: [] })
    expect(m.run).not.toHaveBeenCalled()
  })

  it('dispatches each organization separately with the approved run identities, in the order the database gives', async () => {
    m.rows = [row(4), row(4, 900), row(1)]
    m.run.mockImplementation(async plan => ({ results: plan.entries.map((entry: { runId: string }) => ({ ...entry, ...settled(false) })) }))
    expect(await dispatchAdoptedRetentionPlans()).toMatchObject({ plans: 2, attempted: 3, recorded: 3, disposed: 12, failures: [] })
    expect(m.run.mock.calls.map(([plan]) => plan.entries.map((entry: { runId: string }) => entry.runId))).toEqual([[id(304), id(900)], [id(301)]])
  })

  it('does not count a repeated receipt as a new disposal', async () => {
    m.rows = [row(1)]
    m.run.mockResolvedValue({ results: [{ runId: id(301), ...settled(true, 9) }] })
    expect(await dispatchAdoptedRetentionPlans()).toMatchObject({ recorded: 1, replayed: 1, disposed: 0 })
  })

  it.each(['not_executed', 'admission_refused', 'execution_unconfirmed'])('reports %s as a failure and continues with the next organization', async status => {
    m.rows = [row(1), row(2)]
    m.run.mockResolvedValueOnce({ results: [{ runId: id(301), status, result: null }] }).mockResolvedValueOnce({ results: [{ runId: id(302), ...settled(false) }] })
    expect(await dispatchAdoptedRetentionPlans()).toMatchObject({ attempted: 2, recorded: 1, failures: [{ scope: `organization:${id(1)}/run:${id(301)}`, reason: status }] })
  })

  it('reports an adopted plan the database could not read instead of skipping it', async () => {
    m.rows = [{ organization_id: id(1), source_id: null, policy_version_id: null, run_id: null }]
    expect((await dispatchAdoptedRetentionPlans()).failures.map(failure => failure.scope)).toEqual([`organization:${id(1)}`])
    expect(m.run).not.toHaveBeenCalled()
  })

  it('leaves the rest for the next tick once its time is spent', async () => {
    m.rows = [row(1)]
    expect(await dispatchAdoptedRetentionPlans(0)).toMatchObject({ plans: 1, attempted: 0, deferred: 1 })
  })
})
