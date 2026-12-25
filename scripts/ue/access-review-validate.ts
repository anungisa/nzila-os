#!/usr/bin/env tsx
/**
 * access-review-validate.ts — CI governance gate for quarterly access review.
 *
 * A review passes only after it is approved, signed and dated, and after it holds
 * every item of REQUIRED_EVIDENCE, its findings and its control results. An owner
 * statement alone does not pass: each required item needs its own artifact, either a
 * file in this repository or the SHA-256 of a file held privately.
 */

import * as fs from 'node:fs'
import * as path from 'node:path'

const ROOT = path.resolve(__dirname, '..', '..')
const ACCESS_REVIEW_DIR = path.join(ROOT, 'reports', 'compliance', 'access-review')

/** What every quarterly review must hold. The packet repeats the list; it cannot shorten it. */
export const REQUIRED_EVIDENCE = [
  'Current privileged account and elevated-role enumeration',
  'Dormant and orphaned account review',
  'SSO/SCIM provisioning and deprovisioning evidence',
  'Cross-organization access-isolation review',
  'Completed findings, dispositions, and remediation owners',
] as const
/** Counts the reviewer reports, taken from the evidence. */
export const REQUIRED_FINDINGS = [
  'activeAdminCount',
  'privilegedRoleCount',
  'dormantElevatedAccounts',
  'orphanedAdmins',
  'ssoScimMismatches',
  'crossOrgAnomalies',
] as const
/** Controls the reviewer tested. `false` is a valid result, and then needs a remediation owner and date. */
export const REQUIRED_CONTROLS = [
  'rbacVerified',
  'ssoEnforced',
  'mfaEnforced',
  'dormantAccountsAudited',
  'privilegedAccessMinimized',
  'crossOrgIsolationVerified',
] as const

interface AccessReviewJson {
  schemaVersion?: unknown
  quarter?: unknown
  status?: unknown
  preparedBy?: unknown
  reviewer?: unknown
  reviewDate?: unknown
  signoffStatus?: unknown
  approvedBy?: unknown
  approvedAt?: unknown
  evidence?: unknown
  findings?: unknown
  controls?: unknown
  exceptions?: unknown
  remediationOwner?: unknown
  remediationTarget?: unknown
  nextReviewDue?: unknown
}

function currentQuarterLabel(): string {
  const d = new Date()
  const q = Math.ceil((d.getMonth() + 1) / 3)
  return `${d.getFullYear()}-Q${q}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function isValidDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

function isValidTimestamp(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T/.test(value) &&
    Number.isFinite(Date.parse(value))
  )
}

const fileExists = (reference: string): boolean => {
  const file = path.resolve(ROOT, reference)
  return file.startsWith(ROOT + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()
}

export function validateAccessReview(
  value: unknown,
  expectedQuarter: string,
  exists: (reference: string) => boolean = fileExists,
): string[] {
  if (!isRecord(value)) return ['Review packet must contain a JSON object.']

  const review = value as AccessReviewJson
  const errors: string[] = []

  if (review.schemaVersion !== 1) errors.push('schemaVersion must be 1.')
  if (review.quarter !== expectedQuarter) {
    errors.push(`quarter must be ${expectedQuarter}.`)
  }
  if (review.status !== 'approved') errors.push("status must be 'approved'.")
  if (review.signoffStatus !== 'signed') {
    errors.push("signoffStatus must be 'signed'.")
  }
  if (!nonEmptyString(review.preparedBy))
    errors.push('preparedBy must identify the packet preparer.')
  else if (/^(unidentified|unknown|anonymous)\b/i.test(review.preparedBy.trim()))
    errors.push('preparedBy must name a person or account, not an unidentified operator.')
  if (!nonEmptyString(review.reviewer))
    errors.push('reviewer must identify the completed reviewer.')
  if (
    nonEmptyString(review.preparedBy) &&
    nonEmptyString(review.reviewer) &&
    review.preparedBy.trim().toLowerCase() === review.reviewer.trim().toLowerCase()
  ) {
    errors.push('reviewer must be different from the packet preparer.')
  }
  if (!isValidDate(review.reviewDate)) errors.push('reviewDate must be a valid YYYY-MM-DD date.')
  if (!nonEmptyString(review.approvedBy)) errors.push('approvedBy must identify the approver.')
  if (!isValidTimestamp(review.approvedAt)) {
    errors.push('approvedAt must be a valid ISO timestamp.')
  }

  if (!Array.isArray(review.evidence) || review.evidence.length === 0) {
    errors.push('evidence must reference at least one review evidence artifact.')
  } else if (
    !review.evidence.every(
      (artifact) =>
        isRecord(artifact) && nonEmptyString(artifact.kind) && nonEmptyString(artifact.reference),
    )
  ) {
    errors.push('Each evidence artifact must include a non-empty kind and reference.')
  } else {
    const artifacts = review.evidence as Record<string, unknown>[]
    // One file cannot be the proof of two items: it would let a single unrelated file stand for the whole review.
    const usedFor = new Map<string, string>()
    for (const requirement of REQUIRED_EVIDENCE) {
      const own = artifacts.filter((artifact) => artifact.requirement === requirement)
      if (own.length === 0) errors.push(`No evidence for: ${requirement}.`)
      else if (
        !own.some(
          (artifact) =>
            (typeof artifact.sha256 === 'string' && /^[0-9a-f]{64}$/.test(artifact.sha256)) ||
            exists(String(artifact.reference)),
        )
      ) {
        errors.push(`The evidence is neither a file here nor a SHA-256 of a private file: ${requirement}.`)
      }
      for (const artifact of own) {
        const identities = [
          ...(typeof artifact.sha256 === 'string' ? [artifact.sha256] : []),
          ...(exists(String(artifact.reference)) ? [path.normalize(String(artifact.reference))] : []),
        ]
        const other = identities.map((identity) => usedFor.get(identity)).find((item) => item && item !== requirement)
        if (other) errors.push(`One artifact is cited for two items: ${other}; ${requirement}.`)
        for (const identity of identities) usedFor.set(identity, requirement)
        if (identities.some((identity) => /access-review\/\d{4}-Q\d\.(?:json|md)$/.test(identity))) {
          errors.push(`A review packet is not evidence for itself: ${requirement}.`)
        }
      }
    }
  }

  const findings = isRecord(review.findings) ? review.findings : {}
  const controls = isRecord(review.controls) ? review.controls : {}
  for (const name of REQUIRED_FINDINGS) {
    if (!Number.isInteger(findings[name]) || Number(findings[name]) < 0) {
      errors.push(`findings.${name} must be a count.`)
    }
  }
  for (const name of REQUIRED_CONTROLS) {
    if (typeof controls[name] !== 'boolean') errors.push(`controls.${name} must be true or false.`)
  }
  if (!Array.isArray(review.exceptions)) {
    errors.push('exceptions must be a list (empty when there are none).')
  }
  const open =
    (Array.isArray(review.exceptions) && review.exceptions.length > 0) ||
    REQUIRED_CONTROLS.some((name) => controls[name] === false)
  if (open && (!nonEmptyString(review.remediationOwner) || !isValidDate(review.remediationTarget))) {
    errors.push('An exception or a failed control needs a remediationOwner and a remediationTarget date.')
  }

  return errors
}

function main(): void {
  const quarter = currentQuarterLabel()
  const jsonPath = path.join(ACCESS_REVIEW_DIR, `${quarter}.json`)

  process.stdout.write(`\n── Access Review Validation ────────────────────────\n`)
  process.stdout.write(`  Current quarter: ${quarter}\n`)

  if (!fs.existsSync(jsonPath)) {
    process.stderr.write(
      `\n  FAIL: No access review packet found for ${quarter}.\n` +
        `  Required file: reports/compliance/access-review/${quarter}.json\n` +
        `  Prepare a packet with: pnpm exec tsx scripts/ue/access-review-generate.ts\n\n`,
    )
    process.exitCode = 1
    return
  }

  let review: unknown
  try {
    review = JSON.parse(fs.readFileSync(jsonPath, 'utf-8')) as unknown
  } catch (error) {
    process.stderr.write(
      `\n  FAIL: Cannot parse ${quarter}.json: ${
        error instanceof Error ? error.message : String(error)
      }\n\n`,
    )
    process.exitCode = 1
    return
  }

  const errors = validateAccessReview(review, quarter)
  if (errors.length > 0) {
    process.stderr.write('\n  FAIL: Access review is not fully approved.\n')
    for (const error of errors) process.stderr.write(`    - ${error}\n`)
    process.stderr.write('\n  Pending packets do not satisfy this gate.\n\n')
    process.exitCode = 1
    return
  }

  const approvedReview = review as AccessReviewJson
  process.stdout.write(`\n  PASS: Approved access review for ${quarter}.\n`)
  process.stdout.write(`    Prepared by: ${approvedReview.preparedBy}\n`)
  process.stdout.write(`    Reviewer:    ${approvedReview.reviewer}\n`)
  process.stdout.write(`    Review date: ${approvedReview.reviewDate}\n`)
  process.stdout.write(`    Approved by: ${approvedReview.approvedBy}\n`)
  process.stdout.write(`    Approved at: ${approvedReview.approvedAt}\n`)
  process.stdout.write(`    Next due:    ${approvedReview.nextReviewDue ?? '(unset)'}\n\n`)
}

if (require.main === module) main()
