import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { buildClaimEvidenceMap } from './ue-step2-claim-map.mjs'
const head = 'a'.repeat(40), old = 'b'.repeat(40)
const requirements = Array.from({ length: 176 }, (_, index) => ({ id: `R${index}`, evidence: { capabilityRegistry: index === 0 ? ['CAP'] : [], implementationPaths: [] } }))
const closure = candidate => ({ summary: { candidate }, rows: requirements.map(row => ({ id: row.id, disposition: 'QUALIFIED', dimensions: { evidenceValidity: 'APPLICABLE' }, tests: [{ file: 'test.ts', test: 'test', kind: 'component', state: 'PASSED', evidence: ['old-pilot'] }] })) })
const registry = [{ id: 'CAP', title: 'Capability', state: 'REAL', ownedBy: ['lib/cap.ts'], evidence: ['historical pilot receipt'] }]
const build = (changes = {}) => buildClaimEvidenceMap({ candidate: head, requirements, closure: closure(head), registry, sourceExists: () => true, ...changes })

test('never turns historical pilot or mismatched closure evidence into current or production proof', () => {
  const map = build({ closure: closure(old) })
  assert.equal(map.closureSourceStatus, 'HISTORICAL_OTHER_CANDIDATE_NOT_CURRENT_PROOF')
  assert.equal(map.claims[0].relatedRequirements[0].tests[0].state, 'STALE_OTHER_CANDIDATE')
  assert.equal(map.claims[0].currentClaim.productionProven, false)
})
test('retains exact registry and canonical statuses without granting acceptance even on the same candidate', () => {
  const map = build()
  assert.equal(map.claims[0].registryState, 'REAL')
  assert.equal(map.claims[0].relatedRequirements[0].canonicalDisposition, 'QUALIFIED')
  assert.equal(map.step2Accepted, false)
  assert.equal(map.productionEvidenceEstablished, false)
  assert.equal(map.approvedScopeDenominator, 654)
})
test('withholds REAL source claims when either owning files or registry evidence is absent', () => {
  assert.equal(build({ sourceExists: () => false }).claims[0].effectiveSourceState, 'NOT_IMPLEMENTED')
  assert.equal(build({ registry: [{ ...registry[0], evidence: [] }] }).claims[0].effectiveSourceState, 'NOT_IMPLEMENTED')
})
test('refuses duplicate/missing authority identities, unsafe paths and mutable candidate aliases', () => {
  assert.throws(() => build({ requirements: requirements.slice(1) }), /Frozen176/)
  assert.throws(() => build({ registry: [...registry, ...registry] }), /Duplicate capability/)
  assert.throws(() => build({ candidate: 'HEAD' }), /Exact candidate/)
  assert.throws(() => build({ registry: [{ ...registry[0], ownedBy: ['../secret'] }] }), /Unsafe source/)
})

test('actual TypeScript CLI loads the registry and refuses a mutable candidate before reading authority inputs', () => {
  const result = spawnSync(process.execPath, ['--import', 'tsx', 'tooling/scripts/ue-step2-claim-map.mts',
    '--candidate', 'HEAD', '--requirements', 'NONEXISTENT_FROZEN_INPUT', '--closure', 'NONEXISTENT_CLOSURE_INPUT', '--out', 'NONEXISTENT_OUTPUT'],
  { cwd: new URL('../../../', import.meta.url), encoding: 'utf8', timeout: 30_000 })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /An exact clean committed candidate is required/)
  assert.doesNotMatch(result.stderr, /does not provide an export|Cannot find module|ENOENT/)
})
