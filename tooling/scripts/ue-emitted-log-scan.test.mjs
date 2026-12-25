import assert from 'node:assert/strict'
import { test } from 'node:test'
import { RULES, scanEmittedLog } from './ue-emitted-log-scan.mjs'

const join = (...parts) => parts.join('')
const samples = {
  'statement-values': 'Failed query: INSERT INTO audit_logs VALUES ($1)\nparams: a private reason',
  email: '{"to":"member@example.test"}',
  'signed-token': `token ${[{ alg: 'HS256' }, { sub: 'synthetic' }].map(part => Buffer.from(JSON.stringify(part)).toString('base64url')).join('.')}`,
  'bearer-credential': join('Authorization header Bearer ', 'abcdefghijklmnop'),
  'connection-credential': join('postgres://someone', ':', 'synthetic', '@localhost/db'),
  'named-secret': join('{"api', '_key":"', 'synthetic-value"}'),
  'private-key': join('-----BEGIN ', 'PRIVATE KEY-----'),
  telephone: 'called 613-555-0142 back',
  'social-insurance-number': 'number 046 454 286',
}
test('every rule catches its own sample and never repeats it', () => {
  assert.deepEqual(Object.keys(samples).sort(), Object.keys(RULES).sort())
  for (const [rule, text] of Object.entries(samples)) {
    const result = scanEmittedLog(text)
    assert.ok(result.findings.some(row => row.rule === rule), rule)
    assert.equal(result.passed, false)
    assert.ok(!JSON.stringify(result).includes(text))
  }
})
test('finds statement values inside a JSON-encoded message', () => {
  assert.equal(scanEmittedLog(JSON.stringify({ message: 'Failed query: SELECT 1\nparams: 7' })).passed, false)
})
test('accepts ordinary operational lines', () => {
  const text = ['{"level":"info","timestamp":"2026-12-23T12:00:00.000Z","correlationId":"6f9619ff-8b86-4011-b42d-00c04fc964ff","status":200}',
    'HTTP GET /api/health 200 in 412ms', '{"error":"Failed query: SELECT 1\\nparams: [REDACTED]","password":"[REDACTED]"}'].join('\n')
  assert.deepEqual(scanEmittedLog(text), { lines: 3, findings: [], passed: true })
})
test('an empty log proves nothing', () => assert.equal(scanEmittedLog('\n\n').passed, false))
