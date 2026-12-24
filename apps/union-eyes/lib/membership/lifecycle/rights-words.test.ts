import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { factKinds, factValues } from './contract'
import { ADMISSIBLE_EMPLOYMENT_STATUSES, EMPLOYMENT_TYPES } from './rights-policy'
import { RIGHTS_REASON_CODES, rightsReason } from './rights-words'

describe('the words of a rights reason', () => {
  it('has a sentence for every reason the evaluator gives', () => {
    const source = readFileSync('lib/membership/lifecycle/rights-policy.ts', 'utf8')
    const given = [...source.slice(source.indexOf('export function')).matchAll(/['`]([A-Z][A-Z_]{5,})(?=[:'`])/g)].map((m) => m[1])
    expect(new Set(given).size).toBeGreaterThan(12)
    expect([...new Set(given)].filter((code) => !RIGHTS_REASON_CODES.includes(code))).toEqual([])
  })

  it('never shows a code, for any fact, value, status or type', () => {
    const reasons = [
      ...factKinds.flatMap((facet) => [`FACT_MISSING:${facet}`, ...factValues[facet].map((value) => `FACT_NOT_SATISFIED:${facet}=${value}`)]),
      ...ADMISSIBLE_EMPLOYMENT_STATUSES.map((status) => `EMPLOYMENT_STATUS_NOT_ADMITTED:${status}`),
      ...EMPLOYMENT_TYPES.map((type) => `EMPLOYMENT_TYPE_NOT_ADMITTED:${type}`),
    ]
    for (const reason of reasons) {
      const [en, fr] = [rightsReason(reason, false), rightsReason(reason, true)]
      expect(en, reason).not.toMatch(/[A-Z_]{4,}|_/)
      expect(fr, reason).not.toMatch(/[A-Z_]{4,}|_/)
      expect(fr, reason).not.toBe(en)
    }
  })

  it('says what is wrong in the reader’s language', () => {
    expect(rightsReason('FACT_NOT_SATISFIED:standing=not_in_standing', false)).toBe('The policy does not admit this: standing, not in good standing.')
    expect(rightsReason('FACT_MISSING:standing', true)).toBe('Pas encore consigné : situation de membre en règle.')
    expect(rightsReason('EMPLOYMENT_STATUS_NOT_ADMITTED:layoff|on_leave', false)).toBe('The policy does not admit this employment status: laid off, on leave.')
    expect(rightsReason('ATTESTATION_REQUIRED:oath_taken', false)).toBe('A person must confirm: oath taken.')
  })
})
