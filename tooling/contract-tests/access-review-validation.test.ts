import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { REQUIRED_CONTROLS, REQUIRED_EVIDENCE, REQUIRED_FINDINGS, validateAccessReview } from '../../scripts/ue/access-review-validate'

const quarter = '2026-Q4'

const approvedReview = {
  schemaVersion: 1,
  quarter,
  status: 'approved',
  signoffStatus: 'signed',
  preparedBy: 'security-operations@example.test',
  reviewer: 'reviewer@example.test',
  reviewDate: '2026-10-04',
  approvedBy: 'approver@example.test',
  approvedAt: '2026-10-04T17:30:00.000Z',
  evidence: REQUIRED_EVIDENCE.map((requirement, index) => ({
    kind: 'export', requirement, reference: 'held privately', sha256: String(index).repeat(64),
  })),
  findings: Object.fromEntries(REQUIRED_FINDINGS.map((name) => [name, 0])),
  controls: Object.fromEntries(REQUIRED_CONTROLS.map((name) => [name, true])),
  exceptions: [],
}
const ROOT = resolve(__dirname, '../..')

describe('quarterly access review validation', () => {
  it('accepts a completed and evidence-backed approval', () => {
    expect(validateAccessReview(approvedReview, quarter)).toEqual([])
  })

  it('rejects a missing packet', () => {
    expect(validateAccessReview({}, quarter).length).toBeGreaterThan(0)
  })

  it.each([
    ['pending review', { status: 'pending-review', signoffStatus: 'pending-review' }],
    ['draft review', { status: 'draft', signoffStatus: 'draft' }],
    ['rejected review', { status: 'rejected', signoffStatus: 'rejected' }],
    [
      'framework-only status',
      { status: 'attestation-framework-active', signoffStatus: 'attestation-framework-active' },
    ],
    [
      'live enumeration without approval',
      { status: 'live-enumeration', signoffStatus: 'pending-review' },
    ],
  ])('rejects %s', (_description, overrides) => {
    expect(
      validateAccessReview({ ...approvedReview, ...overrides }, quarter).length,
    ).toBeGreaterThan(0)
  })

  it('rejects missing or malformed evidence references', () => {
    expect(validateAccessReview({ ...approvedReview, evidence: [] }, quarter)).toContain(
      'evidence must reference at least one review evidence artifact.',
    )
    expect(
      validateAccessReview({ ...approvedReview, evidence: [{ kind: 'export' }] }, quarter),
    ).toContain('Each evidence artifact must include a non-empty kind and reference.')
  })

  it('rejects an owner statement in place of the required evidence', () => {
    const errors = validateAccessReview(
      { ...approvedReview, evidence: [{ kind: 'owner-attestation', reference: 'The owner says access was reviewed.' }] },
      quarter,
    )
    expect(errors).toEqual(REQUIRED_EVIDENCE.map((requirement) => `No evidence for: ${requirement}.`))
  })

  it('accepts a file of the repository or a digest, and nothing else', () => {
    const evidence = approvedReview.evidence.map(({ sha256: _digest, ...artifact }, index) => ({ ...artifact, reference: `reports/evidence-${index}.csv` }))
    expect(validateAccessReview({ ...approvedReview, evidence }, quarter, () => true)).toEqual([])
    expect(validateAccessReview({ ...approvedReview, evidence }, quarter, () => false)).toHaveLength(REQUIRED_EVIDENCE.length)
    expect(validateAccessReview({ ...approvedReview, evidence: evidence.map((item) => ({ ...item, reference: '/etc/hosts' })) }, quarter)).toHaveLength(REQUIRED_EVIDENCE.length)
  })

  it('rejects one artifact cited for two items, and a packet cited as its own evidence', () => {
    const same = approvedReview.evidence.map((item) => ({ ...item, sha256: 'a'.repeat(64) }))
    expect(validateAccessReview({ ...approvedReview, evidence: same }, quarter)).toHaveLength(REQUIRED_EVIDENCE.length - 1)
    const file = approvedReview.evidence.map(({ sha256: _digest, ...item }, index) => ({ ...item, reference: index < 2 ? 'README.md' : `reports/evidence-${index}.csv` }))
    expect(validateAccessReview({ ...approvedReview, evidence: file }, quarter, () => true)).toEqual([
      `One artifact is cited for two items: ${REQUIRED_EVIDENCE[0]}; ${REQUIRED_EVIDENCE[1]}.`,
    ])
    const packet = file.map((item, index) => ({ ...item, reference: index === 0 ? 'reports/compliance/access-review/2026-Q4.json' : `reports/evidence-${index}.csv` }))
    expect(validateAccessReview({ ...approvedReview, evidence: packet }, quarter, () => true)).toEqual([`A review packet is not evidence for itself: ${REQUIRED_EVIDENCE[0]}.`])
  })

  it('rejects missing findings, control results and exceptions', () => {
    const errors = validateAccessReview({ ...approvedReview, findings: null, controls: null, exceptions: null }, quarter)
    expect(errors).toHaveLength(REQUIRED_FINDINGS.length + REQUIRED_CONTROLS.length + 1)
  })

  it('needs an owner and a date for an exception or a failed control', () => {
    const failed = { ...approvedReview, controls: { ...approvedReview.controls, mfaEnforced: false } }
    expect(validateAccessReview(failed, quarter)).toHaveLength(1)
    expect(validateAccessReview({ ...approvedReview, exceptions: ['one account'] }, quarter)).toHaveLength(1)
    expect(validateAccessReview({ ...failed, remediationOwner: 'a person', remediationTarget: '2026-11-01' }, quarter)).toEqual([])
  })

  it('rejects an unidentified preparer', () => {
    expect(validateAccessReview({ ...approvedReview, preparedBy: 'unidentified-operator' }, quarter)).toHaveLength(1)
  })

  it('asks for the same evidence as the packet generator', () => {
    const generator = readFileSync(join(ROOT, 'scripts/ue/access-review-generate.ts'), 'utf8')
    for (const requirement of REQUIRED_EVIDENCE) expect(generator).toContain(`'${requirement}'`)
  })

  it('requires a reviewer different from the packet preparer', () => {
    expect(
      validateAccessReview(
        { ...approvedReview, reviewer: approvedReview.preparedBy },
        quarter,
      ),
    ).toContain('reviewer must be different from the packet preparer.')
  })

  it('rejects invalid dates and a packet for another quarter', () => {
    const errors = validateAccessReview(
      { ...approvedReview, reviewDate: '2026-02-30', quarter: '2026-Q3' },
      quarter,
    )
    expect(errors).toContain('quarter must be 2026-Q4.')
    expect(errors).toContain('reviewDate must be a valid YYYY-MM-DD date.')
  })
})
