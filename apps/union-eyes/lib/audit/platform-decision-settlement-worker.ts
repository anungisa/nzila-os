/**
 * Autonomous settlement of committed platform decision envelopes (CR-12 / workstream A4).
 *
 * A filing or escalation commits its decision envelope with the business mutation. The request settles it at once; when
 * that fails (ledger or storage unavailable) the envelope stays committed and this worker seals it later, so a member never
 * has to file again to repair an internal evidence obligation.
 *
 * - Discovery is bounded by the window and pages through it by keyset; the batch bounds settlement attempts per run. It
 *   reads only claims carrying an envelope, under the system role.
 * - One run at a time: a run that cannot take the worker lock reports itself skipped. Settlement is idempotent anyway
 *   (unique decision id, serialized organization chain), so the lock only avoids duplicated work.
 * - Envelopes already in the ledger are skipped; their binding is verified whenever they are read or settled.
 * - Pending (transport) failures are retried on the next run; the scheduler cadence is the backoff. A
 *   reconciliation_required envelope (tampered, legacy, conflicting ledger record) fails the run visibly until an operator
 *   reconciles it, and is never re-derived from current policy.
 * This is recoverable, idempotent settlement, not cross-system atomicity or exactly-once delivery.
 */
import { and, gte, inArray, sql } from 'drizzle-orm'
import { platformDb } from '@nzila/db/platform'
import { auditRecords } from '@nzila/db/schema'
import { claims } from '@/db/schema/claims-schema'
import { withSystemContext } from '@/lib/db/with-rls-context'
import { readPlatformDecisionEnvelope, settlePlatformDecisionProof, type PlatformDecisionSettlement } from './platform-decision-obligation'

export const SETTLEMENT_WINDOW_DAYS = Number(process.env.UE_DECISION_PROOF_SETTLEMENT_WINDOW_DAYS ?? 30)
export const SETTLEMENT_BATCH = Number(process.env.UE_DECISION_PROOF_SETTLEMENT_BATCH ?? 200)
const DISCOVERY_PAGE = 500
const ENVELOPE_KEYS = ['decision_proof', 'escalationDecisionProof'] as const

export type SettlementRunReport = {
  skipped: boolean
  candidates: number
  alreadySettled: number
  /** Unsettled envelopes beyond this run's batch; the next run reaches them. */
  deferred: number
  recorded: number
  pending: Array<{ decisionId: string; claimId: string }>
  reconciliation: Array<{ decisionId: string | null; claimId: string; reason: string }>
}

type Candidate = { claimId: string; key: (typeof ENVELOPE_KEYS)[number]; committed: unknown; decisionId: string | null }

export async function runDecisionProofSettlement(now = new Date()): Promise<SettlementRunReport> {
  const report: SettlementRunReport = { skipped: false, candidates: 0, alreadySettled: 0, deferred: 0, recorded: 0, pending: [], reconciliation: [] }
  await withSystemContext(async (tx) => {
    const [lock] = await tx.execute<{ locked: boolean }>(
      sql`SELECT pg_try_advisory_xact_lock(hashtextextended('ue:decision-proof-settlement-worker',0)) AS locked`)
    if (!lock?.locked) { report.skipped = true; return }

    const since = new Date(now.getTime() - SETTLEMENT_WINDOW_DAYS * 86_400_000)
    // Keyset pages over the whole window: settled envelopes are skipped cheaply, so a backlog of settled claims can never
    // hide a newer pending one. The batch bounds settlement attempts per run, not rows read.
    let cursor: { createdAt: Date; claimId: string } | null = null
    let attempts = 0
    while (attempts < SETTLEMENT_BATCH) {
      const page: Array<{ claimId: string; metadata: unknown; createdAt: Date | null }> = await tx
        .select({ claimId: claims.claimId, metadata: claims.metadata, createdAt: claims.createdAt }).from(claims)
        .where(and(gte(claims.createdAt, since),
          sql`(${claims.metadata} ? 'decision_proof' OR ${claims.metadata} ? 'escalationDecisionProof')`,
          cursor ? sql`(${claims.createdAt}, ${claims.claimId}) > (${cursor.createdAt}, ${cursor.claimId})` : undefined))
        .orderBy(claims.createdAt, claims.claimId).limit(DISCOVERY_PAGE)
      if (page.length === 0) break
      // gte(since) excludes null timestamps, so the last row always carries one.
      cursor = { createdAt: page[page.length - 1].createdAt ?? since, claimId: page[page.length - 1].claimId }

      const candidates: Candidate[] = page.flatMap((row) => ENVELOPE_KEYS.flatMap((key) => {
        const committed = (row.metadata as Record<string, unknown> | null)?.[key]
        if (committed === undefined) return []
        const read = readPlatformDecisionEnvelope(committed)
        const decisionId = read.kind === 'envelope' ? read.envelope.decisionId
          : read.kind === 'legacy' ? read.obligation.decisionId : read.kind === 'tampered' ? read.decisionId : null
        return [{ claimId: row.claimId, key, committed, decisionId }]
      }))
      report.candidates += candidates.length

      const ids = candidates.map((c) => c.decisionId).filter((id): id is string => Boolean(id))
      const settled = new Set(ids.length === 0 ? [] : (await platformDb.select({ id: auditRecords.decisionRecordId })
        .from(auditRecords).where(inArray(auditRecords.decisionRecordId, ids))).map((r) => r.id))

      for (const candidate of candidates) {
        if (candidate.decisionId && settled.has(candidate.decisionId)) { report.alreadySettled += 1; continue }
        if (attempts >= SETTLEMENT_BATCH) { report.deferred += 1; continue }
        attempts += 1
        const result: PlatformDecisionSettlement | null = await settlePlatformDecisionProof(candidate.committed)
        if (!result) continue
        if (result.status === 'recorded' || result.status === 'already_recorded') report.recorded += 1
        else if (result.status === 'pending') report.pending.push({ decisionId: result.decisionId, claimId: candidate.claimId })
        else report.reconciliation.push({ decisionId: result.decisionId, claimId: candidate.claimId, reason: result.reason })
      }
      if (page.length < DISCOVERY_PAGE) break
    }
  })
  return report
}
