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
