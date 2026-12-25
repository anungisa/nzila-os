import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { scopeNodes, supportingImplementationWitnesses } from './ue-step2-plan-model.mjs'

const recon = JSON.parse(readFileSync(new URL('../../../docs/union-eyes/staging/UE_V2_BASE_PRODUCT_SCOPE_RECONCILIATION.json', import.meta.url)))
const frozen = JSON.parse(readFileSync(new URL('../../../docs/union-eyes/step2/UE_STEP2_ACCEPTANCE_REGISTER.json', import.meta.url)))
const identities = rows => rows.map(row => `${row.inventory}:${row.id}`).sort()

test('preserves all654 frozen identities and both REQUIRED implementation witnesses without mutation', () => {
  const before = JSON.stringify(recon)
  assert.deepEqual(identities(scopeNodes(recon)), identities(frozen.scopeNodes))
  const supporting = supportingImplementationWitnesses(recon)
  assert.equal(supporting.length, 2)
  assert.ok(supporting.every(row => row.requirementId === 'UEQ-OPS-07' && row.denominatorAmendment === false))
  assert.ok(supporting.every(row => recon.registryCapabilities.find(item => item.id === row.id).scope === 'REQUIRED'))
  assert.equal(JSON.stringify(recon), before)
})

test('exposes any other required inventory addition as an unexplained scope delta', () => {
  const changed = structuredClone(recon)
  changed.registryCapabilities.push({ id: 'UNAPPROVED-NEW-REQUIREMENT', scope: 'REQUIRED', baseActionIds: ['C20'] })
  const extra = scopeNodes(changed).filter(row => !new Set(identities(frozen.scopeNodes)).has(`${row.inventory}:${row.id}`))
  assert.deepEqual(extra.map(row => row.id), ['UNAPPROVED-NEW-REQUIREMENT'])
})

test('refuses altered or deferred witness mappings instead of quietly dropping an obligation', () => {
  for (const mutation of [row => { row.baseActionIds = ['C01'] }, row => { row.scope = 'DEFERRED' }]) {
    const changed = structuredClone(recon)
    mutation(changed.registryCapabilities.find(row => row.id === 'UE-INSTITUTION-EXIT-METADATA-PROTOCOL'))
    assert.throws(() => scopeNodes(changed), /Supporting implementation witness mapping differs/)
  }
})

test('supports the original inventory without adding later witnesses or changing654 identities', () => {
  const original = structuredClone(recon)
  const ids = new Set(supportingImplementationWitnesses(recon).map(row => row.id))
  original.registryCapabilities = original.registryCapabilities.filter(row => !ids.has(row.id))
  assert.equal(supportingImplementationWitnesses(original).length, 0)
  assert.deepEqual(identities(scopeNodes(original)), identities(frozen.scopeNodes))
})
