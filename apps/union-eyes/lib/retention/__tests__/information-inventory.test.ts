import { randomUUID } from 'node:crypto'
import { beforeEach, expect, it, vi } from 'vitest'
import { DATA_CLASSES } from '../data-classes'
import { informationInventorySchema } from '../information-inventory-contract'
const mocks = vi.hoisted(() => ({ require: vi.fn(), history: vi.fn(), approval: vi.fn() }))
vi.mock('@/lib/operations/control-authority', () => ({ requireOperationalAdministrator: mocks.require }))
vi.mock('@/lib/authority/store/route-adapter', () => ({ drizzleExecutor: (x: unknown) => x }))
vi.mock('@/lib/authority/store/facts', () => ({ loadIssuanceApproval: mocks.approval }))
vi.mock('@/lib/authority/store/governance-instruments', async original => ({ ...await original<typeof import('@/lib/authority/store/governance-instruments')>(), readInstrumentHistory: mocks.history }))
const { instrumentContentHash } = await import('@/lib/authority/store/governance-instruments')
const { readInformationInventory } = await import('../information-inventory')
const organizationId = randomUUID()
const content = () => ({ schema: 'ue.information-inventory.v1', organizationId, basis: 'Institutional information inventory', controllerReference: 'Controller record', classes: DATA_CLASSES.map(entry => ({ dataClass: entry.id, purposes: ['Governed institutional purpose'], retentionBasis: 'Owner retention assessment', copies: [{ copyId: randomUUID(), systemId: 'source-database', locatorReference: `catalogue:${entry.id}`, kind: 'primary', classification: 'restricted', custody: 'institution', obligationReference: 'Obligation record', evidenceReference: 'Evidence record', evidenceSha256: 'a'.repeat(64) }] })) })
const version = () => { const c = content(); return { id: randomUUID(), version: 1, content: c, contentSha256: instrumentContentHash(c), approvalRequestId: randomUUID(), authoredBy: 'author', approvedBy: 'reviewer' } }
beforeEach(() => { vi.resetAllMocks(); const v = version(); mocks.history.mockResolvedValue({ current: v }); mocks.approval.mockResolvedValue({ status: 'satisfied', subjectType: 'instrument_version', subjectId: v.id, approvingLines: ['reviewer'] }) })
it('requires every known class, exact copy identities and one primary per class', () => {
  const c = content(); expect(informationInventorySchema.safeParse(c).success).toBe(true)
  expect(informationInventorySchema.safeParse({ ...c, classes: c.classes.slice(1) }).success).toBe(false)
  expect(informationInventorySchema.safeParse({ ...c, classes: [...c.classes.slice(1), c.classes[1]] }).success).toBe(false)
  c.classes[1].copies[0].copyId = c.classes[0].copies[0].copyId; expect(informationInventorySchema.safeParse(c).success).toBe(false)
})
it('refuses credentialed or signed locators and unknown heuristic classes', () => {
  const c = content(); c.classes[0].copies[0].locatorReference = 'https://key:secret@host/blob?sig=credential'; expect(informationInventorySchema.safeParse(c).success).toBe(false)
  c.classes[0].copies[0].locatorReference = 'reference'; c.classes[0].dataClass = 'guessed_table'; expect(informationInventorySchema.safeParse(c).success).toBe(false)
})
it('reads an adopted exact bound inventory without granting export or claiming provider verification', async () => {
  const result = await readInformationInventory({} as never, { organizationId, userId: 'administrator' }); expect(result).toMatchObject({ state: 'adopted', externalCopiesVerified: false, exportAuthorized: false, version: { number: 1 } }); expect(mocks.require).toHaveBeenCalledOnce()
})
it('refuses unauthorized readers before accessing institutional inventory', async () => {
  mocks.require.mockRejectedValue(new Error('denied')); await expect(readInformationInventory({} as never, { organizationId, userId: 'outsider' })).rejects.toThrow('denied'); expect(mocks.history).not.toHaveBeenCalled()
})
it.each(['wrong-organization', 'changed-content', 'self-approval', 'missing-kernel'])('refuses %s without falling back to an older policy', async bad => {
  const v = version(); if (bad === 'wrong-organization') v.content.organizationId = randomUUID(); if (bad === 'changed-content') v.content.basis = 'Substituted content'; if (bad === 'self-approval') v.approvedBy = 'author'; if (bad === 'missing-kernel') v.approvalRequestId = ''
  mocks.history.mockResolvedValue({ current: v }); expect(await readInformationInventory({} as never, { organizationId, userId: 'administrator' })).toMatchObject({ state: 'adoption_required', inventory: null, exportAuthorized: false })
})
it.each(['open', 'wrong-subject', 'wrong-version', 'author-line'])('requires the exact independent satisfied approval: %s', async bad => {
  const v = version(); mocks.history.mockResolvedValue({ current: v }); mocks.approval.mockResolvedValue({ status: bad === 'open' ? 'open' : 'satisfied', subjectType: bad === 'wrong-subject' ? 'other' : 'instrument_version', subjectId: bad === 'wrong-version' ? randomUUID() : v.id, approvingLines: bad === 'author-line' ? ['author', 'reviewer'] : ['reviewer'] }); expect(await readInformationInventory({} as never, { organizationId, userId: 'administrator' })).toMatchObject({ state: 'adoption_required' })
})
