import { beforeEach, expect, it, vi } from 'vitest'
const m = vi.hoisted(() => ({ canonical: true, ambient: undefined as unknown, dispatch: vi.fn(), system: vi.fn() }))
vi.mock('@/lib/auth/canonical-bootstrap', () => ({ currentStateContextEnabled: () => m.canonical }))
vi.mock('@/db/system-context-storage', () => ({ getActiveSystemDb: () => m.ambient }))
vi.mock('@/lib/db/system-transaction-scope', () => ({ withSystemContext: m.system }))
vi.mock('../scheduled-disposition-batch', () => ({ processScheduledDispositionPlan: m.dispatch }))
const { runScheduledDispositionPlan } = await import('../scheduled-disposition-runtime')
const plan = { schema: 'ue.scheduled-disposition-plan.v1' as const, entries: [] }
beforeEach(() => { vi.clearAllMocks(); m.canonical = true; m.ambient = undefined })
it('refuses noncanonical admission before opening a worker transaction', () => { m.canonical = false; expect(() => runScheduledDispositionPlan(plan)).toThrow('CANONICAL_REQUIRED'); expect(m.dispatch).not.toHaveBeenCalled() })
it('refuses an ambient system transaction rather than recording progress before outer commit', () => { m.ambient = {}; expect(() => runScheduledDispositionPlan(plan)).toThrow('OWN_TRANSACTIONS_REQUIRED'); expect(m.dispatch).not.toHaveBeenCalled() })
it('passes only its dedicated transaction adapter and preserves caller cancellation', async () => { const signal = new AbortController().signal, events: string[] = []; m.system.mockImplementation(async work => { events.push('begin'); const result = await work('worker-tx'); events.push('commit'); return result }); m.dispatch.mockImplementation(async transaction => { const result = await transaction(async (tx: unknown) => { expect(tx).toBe('worker-tx'); events.push('run'); return 'receipt' }); events.push('acknowledged'); return result }); expect(await runScheduledDispositionPlan(plan, signal)).toBe('receipt'); expect(events).toEqual(['begin', 'run', 'commit', 'acknowledged']); expect(m.dispatch).toHaveBeenCalledWith(expect.any(Function), plan, signal) })
