import { describe, expect, it } from 'vitest'
import { FICTIONAL_P01_ALDER } from './institutional-journey-fixtures'
import { SageInstitutionalContractStore } from './institutional-contract-store'

describe('SageInstitutionalContractStore', () => {
  it('round-trips a seeded mandate through snapshot and restore', () => {
    const store = new SageInstitutionalContractStore()
    store.authority.registerActor(FICTIONAL_P01_ALDER.actors.director)
    store.authority.attestSeedMandate(FICTIONAL_P01_ALDER.currentMandate)

    const restored = new SageInstitutionalContractStore()
    restored.restore(store.snapshot())

    expect(restored.authority.listMandates(FICTIONAL_P01_ALDER.institutionId)).toHaveLength(1)
    expect(restored.authority.getActor(FICTIONAL_P01_ALDER.actors.director.principalId)?.principalId).toBe(
      FICTIONAL_P01_ALDER.actors.director.principalId,
    )
  })
})
