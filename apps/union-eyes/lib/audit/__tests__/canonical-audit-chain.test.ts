import { describe, expect, it } from 'vitest'
import { appendCanonicalAuditLog, canonicalAuditContentHash, canonicalPythonJson, crossLanguageCanonicalNumber } from '../canonical-audit-chain'
import type { RLSTx } from '@/lib/db/with-rls-context'

// Vectors produced by backend/core/services.py compute_content_hash (real Python execution).
describe('canonical audit hash parity with backend/core/services.py', () => {
  it('matches Python for a typical entitlement-denial record with no previous hash', () => {
    expect(
      canonicalAuditContentHash({
        action: 'entitlement_check_failed',
        resourceType: 'entitlement',
        resourceId: '',
        userId: '',
        correlationId: '',
        details: {
          timestamp: '2026-10-15T03:00:00.000Z',
          outcome: 'failure',
          severity: 'error',
          eventType: 'system.security_alert',
          metadata: { reason: 'No active entitlement', featureKey: 'grievance_case_suite' },
        },
        previousHash: null,
      }),
    ).toBe('e54b724d15cc6bf4b015b8249e3bd0c0ae6765a25e563e3bc07bbdf8370f75fb')
  })

  it('matches Python for sorted keys, non-ASCII, astral, control characters and DEL', () => {
    expect(
      canonicalAuditContentHash({
        action: 'data.update',
        resourceType: 'claims',
        resourceId: 'c-1',
        userId: 'u-1',
        correlationId: '',
        details: {
          z: 1,
          a: [1, 2.5, { n: null, '😀': true, é: 'ü' }],
          q: 'line\n"quote"\t\\ \u007f \u0001',
        },
        previousHash: 'a'.repeat(64),
      }),
    ).toBe('ace002b6ee4363ebc47e6c292c8e82ce2a1e16af018dd28367c99e2df28866a9')
  })

  it('rejects values the Python chain cannot represent instead of hashing a different payload', () => {
    expect(() =>
      canonicalAuditContentHash({
        action: 'a',
        resourceType: 'b',
        resourceId: '',
        userId: '',
        correlationId: '',
        details: { bad: Number.NaN },
        previousHash: null,
      }),
    ).toThrow('UE_AUDIT_NON_FINITE_NUMBER')
  })
})

// Each value was serialized by JSON.stringify, cast to PostgreSQL 16 jsonb, read back as text and encoded by Python 3.11
// json.dumps(sort_keys=True, ensure_ascii=True): the path a stored record takes to verify_audit_chain.
const JSONB_PYTHON_VECTORS: Array<[number, string]> = [
    [1, "1"],
    [1, "1"],
    [0, "0"],
    [0.1, "0.1"],
    [0.5, "0.5"],
    [1.5, "1.5"],
    [123.456, "123.456"],
    [0.0001, "0.0001"],
    [0.00015, "0.00015"],
    [0.000015, "1.5e-05"],
    [1e-7, "1e-07"],
    [-2.5e-8, "-2.5e-08"],
    [1000000000000000, "1000000000000000"],
    [10000000000000000, "10000000000000000"],
    [15000000000000000, "15000000000000000"],
    [123456789012345680000, "123456789012345680000"],
    [1e+21, "1000000000000000000000"],
    [5e-324, "5e-324"],
    [9007199254740992, "9007199254740992"],
    [9007199254740994, "9007199254740994"],
    [-0.00001, "-1e-05"],
    [12345.678, "12345.678"],
]

describe('cross-language numeric contract for new canonical audit records', () => {
  it.each(JSONB_PYTHON_VECTORS)('%s is admitted only where it encodes exactly as Python verifies it', (value, python) => {
    // Admission is conservative: every admitted value agrees, every diverging value is refused.
    if (crossLanguageCanonicalNumber(value)) expect(canonicalPythonJson(value)).toBe(python)
    if (canonicalPythonJson(value) !== python) expect(crossLanguageCanonicalNumber(value)).toBe(false)
  })

  it.each([1.5e-5, 1e-7, -1e-5, 1e21, Number.MAX_VALUE])('refuses to append a record carrying %s before touching the chain', async (value) => {
    const tx = { execute: () => { throw new Error('chain must not be touched') } } as unknown as RLSTx
    await expect(appendCanonicalAuditLog(tx, { organizationId: '11111111-1111-4111-8111-111111111111', action: 'a',
      resourceType: 'r', details: { nested: [{ value }] } })).rejects.toThrow('UE_AUDIT_NUMBER_OUTSIDE_CROSS_LANGUAGE_DOMAIN')
  })
})
