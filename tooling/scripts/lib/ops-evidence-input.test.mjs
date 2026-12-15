import test from 'node:test'
import assert from 'node:assert/strict'
import { qualifyOpsEvidenceInput } from './ops-evidence-input.mjs'
const now = Date.parse('2026-12-07T00:00:00Z')
const options = { now, repository: 'anungisa/nzila-os' }
const current = { collected_at: '2026-12-06T00:00:00Z', source: { repository: options.repository }, metrics: { count: 0 } }
test('current measured zero is retained with its own repository and timestamp', () => { const result = qualifyOpsEvidenceInput(current, options); assert.equal(result.value, current); assert.equal(result.qualification.accepted, true) })
test('missing, undated, future and old exports remain unavailable', () => { for (const input of [null, {}, { ...current, collected_at: 'invalid' }, { ...current, collected_at: '2026-12-08T00:00:00Z' }, { ...current, collected_at: '2026-08-25T00:00:00Z' }]) { const result = qualifyOpsEvidenceInput(input, options); assert.equal(result.value, null); assert.equal(result.qualification.accepted, false); assert.ok(result.qualification.reason) } })
test('the old repository and an unbound export cannot supply new-account metrics', () => { for (const source of [{ repository: 'anungis437/nzila-os' }, {}]) assert.equal(qualifyOpsEvidenceInput({ ...current, source }, options).value, null) })
test('seven-day boundary is accepted and older observation is rejected', () => { for (const [age, accepted] of [[7*86400000,true], [7*86400000+1,false]]) assert.equal(qualifyOpsEvidenceInput({ ...current, collected_at: new Date(now-age).toISOString() }, options).qualification.accepted, accepted) })

test('current operational metrics require explicit collection time, repository and a matching observation window', () => {
  const dora = { ...current, window_days: 30 }
  const opts = { ...options, kind: 'DORA' }
  assert.equal(qualifyOpsEvidenceInput(dora, opts).value, dora)
  for (const input of [{ ...dora, window_days: 7 }, { ...dora, collected_at: undefined, _meta: { generated_at: current.collected_at } }]) {
    assert.equal(qualifyOpsEvidenceInput(input, opts).value, null)
  }
  assert.equal(qualifyOpsEvidenceInput(dora, { ...opts, repository: undefined }).value, null)
  assert.equal(qualifyOpsEvidenceInput(dora, { ...opts, kind: 'unknown' }).value, null)
})
test('current cost input requires a valid, completed and recent measurement period', () => {
  const opts = { ...options, kind: 'cost' }
  const cost = { ...current, period: '2026-11-01..2026-11-30', total_monthly_cost_usd: 0 }
  assert.equal(qualifyOpsEvidenceInput(cost, opts).value, cost)
  for (const period of ['2026-08-01..2026-08-31', '2026-12-01..2026-12-31', '2026-11-30..2026-11-01', '2026-11-01..2026-11-31', 'invalid']) {
    assert.equal(qualifyOpsEvidenceInput({ ...cost, period }, opts).value, null)
  }
})
