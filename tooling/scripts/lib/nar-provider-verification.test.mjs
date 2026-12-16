import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { MAX_LEDGER_INPUT_BYTES, parseLedgerInput, readbackExitCode, verifyProviderReadback } from './nar-provider-verification.mjs'

const candidateSha = 'a'.repeat(40)
const record = {
  id: 'record-1', decisionRecordId: 'decision-1', organizationId: 'org-1', decisionType: 'case.escalated', actionType: 'case:escalate',
  actorId: 'actor-1', actorType: 'user', resourceType: 'case', resourceId: 'case-1', policyId: 'policy-1', policyVersion: '1',
  inputHash: 'a'.repeat(64), outcomeHash: 'b'.repeat(64), createdAt: '2026-12-15T01:00:00.000Z', payload: { sensitive: 'PRIVATE_CASE_DETAILS' },
  seal: { algorithm: 'sha256', keyId: 'unit-version', signedAt: '2026-12-15T01:00:00.000Z', hash: 'c'.repeat(64), signature: 'd'.repeat(64) },
  storage: { type: 'azure_blob', immutable: true, uri: 'https://private.blob.core.windows.net/audit/object', retentionUntil: '2033-12-15T01:00:00.000Z' },
}
const bytes = Buffer.from(JSON.stringify(record))
const invoke = async (overrides = {}, input = {}) => {
  const events = []
  const ports = {
    assertCandidate: async () => { events.push('admit') },
    verifySeal: async () => { events.push('seal'); return { valid: true, keyStatus: 'historical_key' } },
    verifyObject: async () => { events.push('provider'); return { status: 'verified' } },
    ...overrides,
  }
  return { receipt: await verifyProviderReadback({ bytes, candidateSha, ...input }, ports), events }
}

test('verifies seal before provider read, binds exact bytes and rechecks source before returning a bounded receipt', async () => {
  const { receipt, events } = await invoke()
  assert.deepEqual(events, ['admit', 'seal', 'provider', 'admit'])
  assert.equal(receipt.status, 'verified')
  assert.equal(receipt.inputSha256, createHash('sha256').update(bytes).digest('hex'))
  assert.equal(receipt.ledgerOriginVerified, false)
  assert.equal(receipt.signingAuthorizationVerified, false)
  assert.equal(receipt.uploadRetryOrphanOrRotationQualified, false)
  assert.equal(receipt.providerWritePerformed, false)
  assert.ok(JSON.stringify(receipt).length < 1200)
  assert.ok(!JSON.stringify(receipt).includes('PRIVATE_CASE_DETAILS'))
  assert.ok(!JSON.stringify(receipt).includes(record.storage.uri))
})

test('refuses abbreviated candidates without any credential or provider port', async () => {
  const { receipt, events } = await invoke({}, { candidateSha: 'a'.repeat(9) })
  assert.equal(receipt.code, 'EXACT_CANDIDATE_REQUIRED'); assert.deepEqual(events, [])
})

for (const [name, bad] of [
  ['empty', Buffer.alloc(0)], ['oversized', Buffer.alloc(MAX_LEDGER_INPUT_BYTES + 1)],
  ['malformed', Buffer.from('{')], ['non-record', Buffer.from('[]')],
  ['missing seal', Buffer.from(JSON.stringify({ ...record, seal: null }))],
  ['unlocked reference', Buffer.from(JSON.stringify({ ...record, storage: { ...record.storage, immutable: false } }))],
]) test('refuses ' + name + ' input before any provider or key lookup', async () => {
  assert.throws(() => parseLedgerInput(bad), /LEDGER_INPUT_INVALID/)
  const { receipt, events } = await invoke({}, { bytes: bad })
  assert.equal(receipt.status, 'invalid'); assert.deepEqual(events, [])
})

test('refuses a dirty or incorrect candidate before seal verification', async () => {
  const { receipt, events } = await invoke({ assertCandidate: async () => { throw new Error('private diagnostics') } })
  assert.equal(receipt.code, 'CANDIDATE_NOT_EXACT_CLEAN'); assert.deepEqual(events, [])
  assert.ok(!JSON.stringify(receipt).includes('private diagnostics'))
})

for (const [name, value, status] of [
  ['invalid seal', { valid: false, keyStatus: 'current_key' }, 'conflict'],
  ['unavailable historical key', { valid: false, keyStatus: 'unavailable' }, 'unavailable'],
]) test('refuses ' + name + ' before reading object', async () => {
  const { receipt, events } = await invoke({ verifySeal: async () => value })
  assert.equal(receipt.status, status); assert.deepEqual(events, ['admit'])
})

test('keeps key lookup failure separate from invalid seal and hides provider diagnostics', async () => {
  const { receipt, events } = await invoke({ verifySeal: async () => { throw new Error('PRIVATE_KEY_DIAGNOSTICS') } })
  assert.equal(receipt.status, 'unavailable'); assert.equal(receipt.stage, 'seal')
  assert.deepEqual(events, ['admit']); assert.ok(!JSON.stringify(receipt).includes('PRIVATE_KEY_DIAGNOSTICS'))
})

for (const status of ['conflict', 'unavailable']) test('reports provider ' + status + ' distinctly and redacts arbitrary reason', async () => {
  const { receipt } = await invoke({ verifyObject: async () => ({ status, reason: 'PRIVATE_PROVIDER_DETAIL' }) })
  assert.equal(receipt.status, status); assert.equal(receipt.stage, 'provider')
  assert.ok(!JSON.stringify(receipt).includes('PRIVATE_PROVIDER_DETAIL'))
})

test('reports a thrown provider outage without accepting the valid ledger alone', async () => {
  const { receipt } = await invoke({ verifyObject: async () => { throw new Error('PRIVATE_PROVIDER_DETAIL') } })
  assert.equal(receipt.status, 'unavailable'); assert.equal(receipt.stage, 'provider')
  assert.ok(!JSON.stringify(receipt).includes('PRIVATE_PROVIDER_DETAIL'))
})

test('refuses source drift during successful provider readback', async () => {
  let checks = 0
  const { receipt } = await invoke({ assertCandidate: async () => { if (++checks === 2) throw new Error('changed') } })
  assert.equal(receipt.status, 'invalid'); assert.equal(receipt.code, 'CANDIDATE_CHANGED_DURING_READBACK')
})

test('exit codes separate invalid admission, conflict and unavailable provider', () => {
  assert.deepEqual(['verified', 'invalid', 'conflict', 'unavailable'].map(readbackExitCode), [0, 2, 3, 4])
})

test('actual CLI refuses an incorrect full SHA before touching an absent input or provider', () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url))
  const actual = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
  const wrong = actual === 'a'.repeat(40) ? 'b'.repeat(40) : 'a'.repeat(40)
  const run = spawnSync(process.execPath, ['--import', 'tsx', 'tooling/scripts/verify-nar-provider-object.mts', '--candidate', wrong, '--input', '/tmp/nar-readback-absent-private-input.json'], { cwd: root, encoding: 'utf8', timeout: 15000 })
  assert.equal(run.status, 2)
  assert.deepEqual(JSON.parse(run.stdout), { status: 'invalid', stage: 'admission', code: 'READBACK_ADMISSION_OR_INPUT_FAILED', providerWritePerformed: false })
  assert.equal(run.stderr, '')
})
