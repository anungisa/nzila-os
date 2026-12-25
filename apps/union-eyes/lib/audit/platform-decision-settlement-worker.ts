/**
 * Read-only reconciliation of historical platform decision metadata (CR-23).
 *
 * Historical envelopes have unkeyed digests, which cannot establish original authorization. This lane may verify an
 * existing ledger and immutable provider object, but must never create a new signature or enroll historical metadata.
 * New transaction-bound obligations are settled separately through the durable decision-proof registry.
 *
 * Discovery retains the legacy window, keyset paging and batch bounds; durable age-independent historical progression
 * remains a separate obligation. The advisory lock prevents overlapping discovery runs. Missing authorization,
 * unavailable verification material and conflicting evidence are reported distinctly for operator reconciliation.
 */
import { and, gte, sql } from 'drizzle-orm'
import { claims } from '@/db/schema/claims-schema'
import { withSystemContext } from '@/lib/db/with-rls-context'
import { inspectPlatformDecisionProof, readPlatformDecisionEnvelope } from './platform-decision-obligation'
import { unregisteredDecisionProofMetadata } from './decision-proof-registry'

function parseBoundedInteger(name: string, value: string | undefined, fallback: number, maximum: number) {
  if (value === undefined) return fallback
  if (!/^[1-9]\d*$/.test(value) || Number(value) > maximum) {
    throw new Error(`${name} must be an integer from 1 to ${maximum}`)
  }
  return Number(value)
}

const DISCOVERY_PAGE = 500
const ENVELOPE_KEYS = ['decision_proof', 'escalationDecisionProof'] as const
const EXPECTED_DECISION = {
  decision_proof: 'union.grievance.intake.submitted',
  escalationDecisionProof: 'union.case.escalated',
} as const

export type SettlementRunReport = {
  skipped: boolean
  candidates: number
  alreadySettled: number
  /** Unverified envelopes beyond this run's batch; durable progression is not established by this count. */
  deferred: number
  recorded: number
  pending: Array<{ decisionId: string; claimId: string }>
  reconciliation: Array<{ decisionId: string | null; claimId: string; reason: string }>
}

export async function runDecisionProofSettlement(now = new Date(), excludeRegistered = false): Promise<SettlementRunReport> {
  const windowDays = parseBoundedInteger('UE_DECISION_PROOF_SETTLEMENT_WINDOW_DAYS', process.env.UE_DECISION_PROOF_SETTLEMENT_WINDOW_DAYS, 30, 3650)
  const batch = parseBoundedInteger('UE_DECISION_PROOF_SETTLEMENT_BATCH', process.env.UE_DECISION_PROOF_SETTLEMENT_BATCH, 200, 5000)
  const report: SettlementRunReport = { skipped: false, candidates: 0, alreadySettled: 0, deferred: 0, recorded: 0, pending: [], reconciliation: [] }
  await withSystemContext(async (tx) => {
    const [lock] = await tx.execute<{ locked: boolean }>(
      sql`SELECT pg_try_advisory_xact_lock(hashtextextended('ue:decision-proof-settlement-worker',0)) AS locked`)
    if (!lock?.locked) { report.skipped = true; return }

    const since = new Date(now.getTime() - windowDays * 86_400_000)
    const unregistered = excludeRegistered ? unregisteredDecisionProofMetadata() : claims.metadata
    let cursor: { createdAt: Date; claimId: string } | null = null
    let attempts = 0
    while (attempts < batch) {
      const page: Array<{ claimId: string; organizationId: string | null; metadata: unknown; createdAt: Date | null }> = await tx
        .select({ claimId: claims.claimId, organizationId: claims.organizationId, metadata: unregistered, createdAt: claims.createdAt }).from(claims)
        .where(and(gte(claims.createdAt, since),
          sql`(${unregistered} ? 'decision_proof' OR ${unregistered} ? 'escalationDecisionProof')`,
          cursor ? sql`(${claims.createdAt}, ${claims.claimId}) > (${cursor.createdAt}, ${cursor.claimId})` : undefined))
        .orderBy(claims.createdAt, claims.claimId).limit(DISCOVERY_PAGE)
      if (page.length === 0) break
      // gte(since) excludes null timestamps, so the last row always carries one.
      cursor = { createdAt: page[page.length - 1].createdAt ?? since, claimId: page[page.length - 1].claimId }

      const candidates = page.flatMap((row) => ENVELOPE_KEYS.flatMap((key) => {
        const committed = (row.metadata as Record<string, unknown> | null)?.[key]
        if (committed === undefined) return []
        const read = readPlatformDecisionEnvelope(committed)
        const decisionId = read.kind === 'envelope' ? read.envelope.decisionId
          : read.kind === 'legacy' ? read.obligation.decisionId : read.kind === 'tampered' ? read.decisionId : null
        return [{ claimId: row.claimId, organizationId: row.organizationId, key, committed, decisionId, read }]
      }))
      report.candidates += candidates.length

      for (const candidate of candidates) {
        if (attempts >= batch) { report.deferred += 1; continue }
        const read = candidate.read
        if (read.kind === 'none' || (read.kind === 'envelope' && (
          read.envelope.decision.organizationId !== candidate.organizationId ||
          read.envelope.decision.resourceId !== candidate.claimId ||
          read.envelope.decisionType !== EXPECTED_DECISION[candidate.key]
        ))) {
          attempts += 1
          report.reconciliation.push({ claimId: candidate.claimId, decisionId: candidate.decisionId, reason: 'OBLIGATION_BINDING_INVALID' })
          continue
        }
        const inspection = await inspectPlatformDecisionProof(candidate.committed, { requireProviderObject: true })
        if (inspection?.status === 'already_recorded' && inspection.decisionId === candidate.decisionId) {
          report.alreadySettled += 1
          continue
        }
        attempts += 1
        const reason = !inspection ? 'OBLIGATION_MISSING'
          : inspection.decisionId !== candidate.decisionId ? 'OBLIGATION_VERIFICATION_ID_MISMATCH'
            : inspection.status === 'pending' ? 'UNAUTHENTICATED_METADATA_WITHOUT_LEDGER_RECORD'
              : inspection.status === 'reconciliation_required' ? inspection.reason : 'PROOF_INSPECTION_RESULT_INVALID'
        report.reconciliation.push({ claimId: candidate.claimId, decisionId: candidate.decisionId, reason })
      }
      if (page.length < DISCOVERY_PAGE) break
    }
  })
  return report
}
