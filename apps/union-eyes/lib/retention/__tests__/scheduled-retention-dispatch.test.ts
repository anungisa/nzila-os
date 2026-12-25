import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ rows: [] as unknown[], run: vi.fn() }))
vi.mock('@/lib/db/system-transaction-scope', () => ({ withSystemContext: (work: (tx: unknown) => unknown) => work({ execute: async () => ({ rows: m.rows }) }) }))
vi.mock('../scheduled-disposition-runtime', () => ({ runScheduledDispositionPlan: m.run }))
const { dispatchAdoptedRetentionPlans } = await import('../scheduled-retention-dispatch')

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const row = (org: number, run = 300 + org) => ({ organization_id: id(org), source_id: id(100 + org), policy_version_id: id(200 + org), run_id: id(run), lapsed: false })
const settled = (replayed: boolean, disposed = 4, held = 0, dueRemaining = false, runAt = '2026-12-23T10:00:00.000Z', onHold = held > 0) =>
  ({ status: 'recorded', result: { replayed, dueRemaining, onHold, receipt: { disposed, held, runAt } } })
beforeEach(() => { m.rows = []; m.run.mockReset() })

describe('scheduled dispatch of adopted retention plans', () => {
  it('does nothing when no organization has a run due', async () => {
    expect(await dispatchAdoptedRetentionPlans()).toMatchObject({ plans: 0, attempted: 0, failures: [] })
    expect(m.run).not.toHaveBeenCalled()
  })

  it('dispatches each approved run by itself, in the order the database gives', async () => {
    m.rows = [row(4), row(4, 900), row(1)]
    m.run.mockImplementation(async plan => ({ maximumPrimaryRowsPerEntry: 100, results: plan.entries.map((entry: { runId: string }) => ({ ...entry, ...settled(false) })) }))
    expect(await dispatchAdoptedRetentionPlans()).toMatchObject({ plans: 2, attempted: 3, recorded: 3, disposed: 12, failures: [] })
    expect(m.run.mock.calls.map(([plan]) => plan.entries.map((entry: { runId: string }) => entry.runId))).toEqual([[id(304)], [id(900)], [id(301)]])
  })

  it('does not count a repeated receipt as a new disposal', async () => {
    m.rows = [row(1)]
    m.run.mockResolvedValue({ maximumPrimaryRowsPerEntry: 100, results: [{ runId: id(301), ...settled(true, 9) }] })
    expect(await dispatchAdoptedRetentionPlans()).toMatchObject({ recorded: 1, replayed: 1, disposed: 0 })
  })

  it.each(['not_executed', 'admission_refused', 'execution_unconfirmed'])('reports %s as a failure and continues with the next organization', async status => {
    m.rows = [row(1), row(2)]
    m.run.mockResolvedValueOnce({ maximumPrimaryRowsPerEntry: 100, results: [{ runId: id(301), status, result: null }] }).mockResolvedValueOnce({ maximumPrimaryRowsPerEntry: 100, results: [{ runId: id(302), ...settled(false) }] })
    expect(await dispatchAdoptedRetentionPlans()).toMatchObject({ attempted: 2, recorded: 1, failures: [{ scope: `organization:${id(1)}/run:${id(301)}`, reason: status }] })
  })

  it('reports an adopted plan the database could not read instead of skipping it', async () => {
    m.rows = [{ organization_id: id(1), source_id: null, policy_version_id: null, run_id: null, lapsed: false }]
    expect((await dispatchAdoptedRetentionPlans()).failures.map(failure => failure.scope)).toEqual([`organization:${id(1)}`])
    expect(m.run).not.toHaveBeenCalled()
  })

  it('reports a run it did not reach in time as a failure, never as a clean tick', async () => {
    m.rows = [row(1)]
    expect(await dispatchAdoptedRetentionPlans(0)).toMatchObject({ plans: 1, attempted: 0, deferred: 1,
      failures: [{ scope: `organization:${id(1)}/run:${id(301)}`, reason: 'not reached before the time limit' }] })
    expect(m.run).not.toHaveBeenCalled()
  })

  it('continues past a plan the dispatcher refuses', async () => {
    m.rows = [row(1), row(2)]
    m.run.mockRejectedValueOnce(new Error('invalid')).mockResolvedValueOnce({ maximumPrimaryRowsPerEntry: 100, results: [{ runId: id(302), ...settled(false) }] })
    expect(await dispatchAdoptedRetentionPlans()).toMatchObject({ attempted: 2, recorded: 1, failures: [{ reason: 'plan_refused' }] })
  })

  const answer = (...results: ReturnType<typeof settled>[]) => results.forEach(result => m.run.mockResolvedValueOnce({ results: [result] }))
  const source = `organization:${id(1)}/source:${id(101)}`

  it('reports an approved run whose window closed before it ran, and does not run it', async () => {
    m.rows = [{ ...row(1), lapsed: true }]
    expect(await dispatchAdoptedRetentionPlans()).toMatchObject({ plans: 0, attempted: 0,
      failures: [{ scope: `organization:${id(1)}/run:${id(301)}`, reason: expect.stringContaining('window closed with due records left') }] })
    expect(m.run).not.toHaveBeenCalled()
  })

  it.each([[false, 100], [true, 100], [false, 40]])('reports due records left behind (replayed: %s, disposed: %s)', async (replayed, disposed) => {
    m.rows = [row(1)]
    answer(settled(replayed, disposed, 0, true))
    expect((await dispatchAdoptedRetentionPlans()).failures).toEqual([{ scope: source, reason: 'the approved runs left due records behind' }])
  })

  it('lists records a legal hold keeps, and does not call that a failure', async () => {
    m.rows = [row(1)]
    answer(settled(false, 0, 100, true))
    expect(await dispatchAdoptedRetentionPlans()).toMatchObject({ held: 100, onHold: [source], failures: [] })
  })

  it('reports what a released hold left behind, even though the receipt was made under the hold', async () => {
    m.rows = [row(1)]
    answer(settled(true, 0, 100, true, undefined, false))
    expect(await dispatchAdoptedRetentionPlans()).toMatchObject({ onHold: [], failures: [{ scope: source }] })
  })

  it('is satisfied once a later run for the same source leaves nothing behind', async () => {
    m.rows = [row(1), row(1, 900)]
    answer(settled(false, 100, 0, true), settled(false, 3, 0, false, '2026-12-23T10:00:01.000Z'))
    expect(await dispatchAdoptedRetentionPlans()).toMatchObject({ disposed: 103, failures: [] })
  })

  it('does not let an older replayed receipt hide what the newest run left behind', async () => {
    m.rows = [row(1), row(1, 900)]
    answer(settled(false, 100, 0, true, '2026-12-23T11:00:00.000Z'), settled(true, 3, 0, false))
    expect((await dispatchAdoptedRetentionPlans()).failures.map(failure => failure.scope)).toEqual([source])
  })
})
