import { randomUUID } from 'node:crypto'
import { beforeEach, expect, it, vi } from 'vitest'
import { instrumentContentHash } from '@/lib/authority/store/governance-instruments'
import { retentionExecutionPlanSchema } from '../retention-execution-plan-contract'
const m = vi.hoisted(() => ({ administrator: vi.fn(), history: vi.fn(), approval: vi.fn(), clock: vi.fn() }))
vi.mock('@/lib/operations/control-authority', () => ({ requireOperationalAdministrator: m.administrator }))
vi.mock('@/lib/authority/store/route-adapter', () => ({ drizzleExecutor: (tx: unknown) => tx }))
vi.mock('@/lib/authority/store/facts', () => ({ loadIssuanceApproval: m.approval }))
vi.mock('@/lib/authority/store/governance-instruments', async original => ({ ...await original<typeof import('@/lib/authority/store/governance-instruments')>(), readInstrumentHistory: m.history }))
const { executeGovernedRetentionPlan, readRetentionExecutionPlan } = await import('../retention-execution-plan')
const org = randomUUID(), actor = { organizationId: org, userId: 'administrator' }, now = '2026-12-16T10:00:00.000Z'
const entry = () => ({ organizationId: org, sourceId: randomUUID(), policyVersionId: randomUUID(), runId: randomUUID() })
const plan = () => ({ schema: 'ue.retention-execution-plan.v1' as const, organizationId: org, purpose: 'Governed expiry of retained inbound payloads', notBefore: '2026-12-16T09:00:00.000Z', expiresAt: '2026-12-16T11:00:00.000Z', entries: [entry(), entry()] })
const version = () => { const content = plan(); return { id: randomUUID(), version: 1, content, contentSha256: instrumentContentHash(content), approvalRequestId: randomUUID(), authoredBy: 'author', approvedBy: 'reviewer' } }
let v: ReturnType<typeof version>
const tx = { execute: (...args: unknown[]) => m.clock(...args) }
const transaction = async <T>(work: (tx: never) => Promise<T>) => work(tx as never)
const expected = () => ({ versionId: v.id, contentDigest: v.contentSha256 })
beforeEach(() => { vi.resetAllMocks(); v = version(); m.history.mockResolvedValue({ current: v }); m.approval.mockImplementation(async () => ({ status: 'satisfied', subjectType: 'instrument_version', subjectId: v.id, approvingLines: ['reviewer'] })); m.clock.mockResolvedValue([{ now }]) })
it('requires bounded finite execution windows, fixed distinct identities and exact tenant scope', () => {
  const p = plan(); expect(retentionExecutionPlanSchema.safeParse(p).success).toBe(true)
  expect(retentionExecutionPlanSchema.safeParse({ ...p, expiresAt: '2026-12-18T10:00:00.000Z' }).success).toBe(false)
  expect(retentionExecutionPlanSchema.safeParse({ ...p, expiresAt: p.notBefore }).success).toBe(false)
  const after = (minutes: number) => ({ ...p, expiresAt: new Date(Date.parse(p.notBefore) + minutes * 60_000).toISOString() })
  expect([119, 120].map(minutes => retentionExecutionPlanSchema.safeParse(after(minutes)).success)).toEqual([false, true])
  expect(retentionExecutionPlanSchema.safeParse({ ...p, entries: [...p.entries, p.entries[0]] }).success).toBe(false)
  expect(retentionExecutionPlanSchema.safeParse({ ...p, entries: Array.from({ length: 21 }, entry) }).success).toBe(false)
  expect(retentionExecutionPlanSchema.safeParse({ ...p, entries: [{ ...entry(), organizationId: randomUUID() }] }).success).toBe(false)
})
it('reads only the exact hash-bound independently adopted plan and database clock', async () => { expect(await readRetentionExecutionPlan(tx as never, actor)).toMatchObject({ state: 'adopted', window: 'effective', version: { id: v.id } }); expect(m.administrator).toHaveBeenCalledWith(tx, actor) })
it.each(['missing', 'unadopted', 'foreign', 'tampered', 'wrong-subject', 'wrong-version'])('refuses %s plans before dispatch', async bad => {
  if (bad === 'missing') m.history.mockResolvedValue({ current: null })
  if (bad === 'unadopted') m.approval.mockResolvedValue({ status: 'open', subjectType: 'instrument_version', subjectId: v.id, approvingLines: [] })
  if (bad === 'foreign') v.content.organizationId = randomUUID()
  if (bad === 'tampered') v.content.purpose = 'Substituted execution purpose'
  if (bad === 'wrong-subject') m.approval.mockResolvedValue({ status: 'satisfied', subjectType: 'other', subjectId: v.id, approvingLines: ['reviewer'] })
  if (bad === 'wrong-version') m.approval.mockResolvedValue({ status: 'satisfied', subjectType: 'instrument_version', subjectId: randomUUID(), approvingLines: ['reviewer'] })
  const dispatch = vi.fn(); await expect(executeGovernedRetentionPlan(transaction, transaction, actor, expected(), undefined, dispatch)).rejects.toThrow('PLAN_NOT_CURRENT'); expect(dispatch).not.toHaveBeenCalled()
})
it.each(['2026-12-16T08:59:59.000Z', '2026-12-16T11:00:00.000Z'])('refuses a plan outside its exact execution window: %s', async time => { m.clock.mockResolvedValue([{ now: time }]); const dispatch = vi.fn(); await expect(executeGovernedRetentionPlan(transaction, transaction, actor, expected(), undefined, dispatch)).rejects.toThrow('PLAN_NOT_CURRENT'); expect(dispatch).not.toHaveBeenCalled() })
it('refuses an unavailable clock instead of trusting the process clock', async () => { m.clock.mockResolvedValue([]); await expect(readRetentionExecutionPlan(tx as never, actor)).rejects.toThrow('CLOCK_UNAVAILABLE') })
it('reuses every immutable stored run identity on repeated execution, including held receipts', async () => {
  const seen = new Set<string>(), calls: unknown[] = []
  const dispatch = vi.fn().mockImplementation(async (_transaction, supplied) => {
    const entry = supplied.entries[0]; calls.push(entry)
    const replayed = seen.has(entry.runId); seen.add(entry.runId)
    return { results: [{ ...entry, status: 'recorded', result: { replayed, receipt: { eligible: 1, held: 1, disposed: 0 } } }] }
  })
  const first = await executeGovernedRetentionPlan(transaction, transaction, actor, expected(), undefined, dispatch)
  const repeat = await executeGovernedRetentionPlan(transaction, transaction, actor, expected(), undefined, dispatch)
  expect(calls).toEqual([...v.content.entries, ...v.content.entries]); expect(seen.size).toBe(2)
  expect(first.incomplete).toBe(false); expect(repeat.results.every(result => result.result?.replayed)).toBe(true)
})
it('rechecks the current adopted version before each scope and never executes a superseded remainder', async () => {
  const dispatch = vi.fn().mockImplementation(async (_transaction, supplied) => { m.history.mockResolvedValue({ current: { ...v, id: randomUUID() } }); return { results: [{ ...supplied.entries[0], status: 'recorded', result: null }] } })
  await expect(executeGovernedRetentionPlan(transaction, transaction, actor, expected(), undefined, dispatch)).rejects.toThrow('PLAN_NOT_CURRENT'); expect(dispatch).toHaveBeenCalledOnce()
})
it('refuses authority revoked before execution', async () => { m.administrator.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('revoked')); const dispatch = vi.fn(); await expect(executeGovernedRetentionPlan(transaction, transaction, actor, expected(), undefined, dispatch)).rejects.toThrow('revoked'); expect(dispatch).not.toHaveBeenCalled() })
it('rejects a substituted expected identity and never creates a new plan or nonce', async () => { const dispatch = vi.fn(); await expect(executeGovernedRetentionPlan(transaction, transaction, actor, { ...expected(), contentDigest: 'b'.repeat(64) }, undefined, dispatch)).rejects.toThrow('PLAN_NOT_CURRENT'); expect(dispatch).not.toHaveBeenCalled() })
