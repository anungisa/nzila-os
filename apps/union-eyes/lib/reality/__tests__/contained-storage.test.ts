import { afterEach, describe, expect, it, vi } from 'vitest'
import decisions from '../../operations/catalog-v2-decisions.json'
import { CONTAINED_STORAGE_REASONS, ContainedStorageUnavailable, containedStorageHandlers, requireContainedStorageAuthority, type ContainedStorage } from '../contained-storage'

const storages = Object.keys(CONTAINED_STORAGE_REASONS) as ContainedStorage[]

describe('contained storage boundary', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('refuses every contained relation 501 NOT_IMPLEMENTED with its reason in a canonical deployment', () => {
    vi.stubEnv('UE_CANONICAL_BOOTSTRAP_V2', '1')
    for (const storage of storages) {
      let refusal: unknown
      try { requireContainedStorageAuthority(storage) } catch (error) { refusal = error }
      expect(refusal).toBeInstanceOf(ContainedStorageUnavailable)
      expect(refusal).toMatchObject({ status: 501, code: 'NOT_IMPLEMENTED', storage, message: CONTAINED_STORAGE_REASONS[storage] })
    }
  })

  it('covers relations the compiled canonical source contains with no runtime or system grant', () => {
    expect(storages.sort()).toEqual([
      'arbitration_decisions', 'commercial_contracts', 'donation_campaigns', 'dues_transactions', 'employer_remittances', 'member_dues_ledger',
      'payments', 'per_capita_remittances', 'platform_cost_ledger_entries', 'signature_audit_trail',
    ])
    for (const storage of storages)
      expect((decisions as { entries: { table: string }[] }).entries.find((entry) => entry.table === storage), storage)
        .toMatchObject({
          // A module admission reads named contract columns under row-level security; no role may read or write a whole contract.
          classification: storage === 'commercial_contracts' ? 'TENANT_RLS_REQUIRED' : 'CONTAINED_NO_AUTHORITY',
          runtime: [],
          system: [],
        })
  })

  it('answers 501 NOT_IMPLEMENTED from a wrapped route handler in canonical mode without running it, and runs it in the legacy lineage', async () => {
    let ran = 0
    const handlers = containedStorageHandlers('arbitration_decisions', { GET: async () => { ran += 1; return new Response('ok') } })
    vi.stubEnv('UE_CANONICAL_BOOTSTRAP_V2', '1')
    const refused = await handlers.GET()
    expect(refused.status).toBe(501)
    expect(refused.headers.get('X-Error-Code')).toBe('NOT_IMPLEMENTED')
    expect(await refused.json()).toMatchObject({ code: 'NOT_IMPLEMENTED', capabilityState: 'NOT_IMPLEMENTED', message: CONTAINED_STORAGE_REASONS.arbitration_decisions })
    expect(ran).toBe(0)
    vi.stubEnv('UE_CANONICAL_BOOTSTRAP_V2', '0')
    expect(await (await handlers.GET()).text()).toBe('ok')
    expect(ran).toBe(1)
    vi.unstubAllEnvs()
  })

  it('leaves the legacy lineage, whose historical catalog still grants them, unchanged', () => {
    vi.stubEnv('UE_CANONICAL_BOOTSTRAP_V2', '0')
    for (const storage of storages) expect(() => requireContainedStorageAuthority(storage)).not.toThrow()
  })
})
