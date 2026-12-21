/** The platform NAR connection is deliberately separate from the case tenant transaction.
 * The legacy path holds the chain lock across storage and insertion. The separately enabled V2 path commits immutable
 * prepared custody before provider I/O, reserves the partition across crashes, and atomically settles the final receipt.
 * The lock key is shared with the database trigger
 * (migrations/platform/20261210_nar_chain_linearity.sql), which prevents competing appends to the same predecessor.
 * This adapter also refuses to extend ambiguous history or an unauthenticated tip (CR-20).
 * Storage/signature errors propagate unchanged. Canonical case audit atomicity remains with canonical-nar-proof.ts.
 */
import { databaseResultRows } from '@/lib/db/result-rows'
import type { DecisionProofAdapter } from '@nzila/decision-core'
import { createNarProofAdapter, getNarSigningSecret, type NarRecord } from '@nzila/nar'
import { platformDb } from '@nzila/db/platform'
import { auditRecords } from '@nzila/db/schema'
import { and, eq, sql } from 'drizzle-orm'
import type { DecisionProofSigningLease } from './decision-proof-signing-admission'
import { authenticatePlatformNarRow } from './platform-nar-record'

type PlatformTx = Parameters<Parameters<typeof platformDb.transaction>[0]>[0]

export const narChainLockKey = (organizationId: string) => `nzila:nar-chain:${organizationId}`

type NarChainIssue = 'empty_hash' | 'duplicate_hash' | 'missing_predecessor' | 'fork'
  | 'invalid_genesis_count' | 'invalid_tip_count' | 'disconnected' | 'tip_changed' | 'tip_unverified' | 'tip_key_unavailable'

export class NarChainReconciliationRequiredError extends Error {
  readonly code = 'NAR_CHAIN_RECONCILIATION_REQUIRED' as const

  constructor(readonly issue: NarChainIssue) {
    super(`Platform NAR chain requires reconciliation (${issue})`)
    this.name = 'NarChainReconciliationRequiredError'
  }
}

/** Accept only an empty partition or a single genesis-to-tip path covering every row. */
export async function chainHead(tx: PlatformTx, organizationId: string): Promise<string | undefined> {
  // After the local degree checks, walking forward from genesis cannot enter a cycle.
  // The count still has to cover the partition: a detached cycle has neither a genesis nor a tip.
  const rows = databaseResultRows<{ empty: boolean; hash: string | null; issue: NarChainIssue | null }>(
    await tx.execute(sql`
      WITH RECURSIVE org_records AS NOT MATERIALIZED (
        SELECT nar_hash, previous_hash FROM audit_records WHERE organization_id = ${organizationId}
      ), shape AS (
        SELECT count(*) AS records, count(*) FILTER (WHERE previous_hash IS NULL) AS roots,
          bool_or(nar_hash = '') AS empty_hash,
          count(*) <> count(DISTINCT nar_hash) AS duplicate_hash,
          count(previous_hash) <> count(DISTINCT previous_hash) AS fork
        FROM org_records
      ), tips AS (
        SELECT count(*) AS count, CASE WHEN count(*) = 1 THEN max(a.nar_hash) END AS hash FROM org_records a
        WHERE NOT EXISTS (SELECT 1 FROM org_records b WHERE b.previous_hash = a.nar_hash)
      ), checked AS (
        SELECT shape.records, tips.hash, CASE
          WHEN shape.records = 0 THEN NULL
          WHEN shape.empty_hash THEN 'empty_hash'
          WHEN shape.duplicate_hash THEN 'duplicate_hash'
          WHEN EXISTS (
            SELECT 1 FROM org_records a WHERE a.previous_hash IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM org_records b WHERE b.nar_hash = a.previous_hash)
          ) THEN 'missing_predecessor'
          WHEN shape.fork THEN 'fork'
          WHEN shape.roots <> 1 THEN 'invalid_genesis_count'
          WHEN tips.count <> 1 THEN 'invalid_tip_count'
        END AS issue
        FROM shape CROSS JOIN tips
      ), walk(hash) AS (
        SELECT a.nar_hash FROM org_records a CROSS JOIN checked
        WHERE checked.issue IS NULL AND a.previous_hash IS NULL
        UNION ALL
        SELECT a.nar_hash FROM walk JOIN org_records a ON a.previous_hash = walk.hash
      )
      SELECT records = 0 AS empty, hash, CASE
        WHEN issue IS NOT NULL THEN issue
        WHEN (SELECT count(*) FROM walk) <> records THEN 'disconnected'
      END AS issue FROM checked`),
  )
  const [row] = rows
  if (rows.length !== 1 || !row || typeof row.empty !== 'boolean')
    throw new Error('Platform NAR chain geometry result unavailable')
  if (typeof row.issue === 'string') throw new NarChainReconciliationRequiredError(row.issue)
  if (row.issue === null) {
    if (row.empty && row.hash === null) return undefined
    if (!row.empty && typeof row.hash === 'string' && row.hash) {
      const candidates = await tx.select().from(auditRecords).where(and(
        eq(auditRecords.organizationId, organizationId), eq(auditRecords.narHash, row.hash),
      )).limit(2)
      const [tip] = candidates
      if (candidates.length !== 1 || !tip || tip.organizationId !== organizationId || tip.narHash !== row.hash) {
        throw new NarChainReconciliationRequiredError('tip_changed')
      }
      const result = await authenticatePlatformNarRow(tip)
      if (result.mismatches.length || !result.keyStatus || result.keyStatus === 'unavailable') {
        throw new NarChainReconciliationRequiredError(result.keyStatus === 'unavailable' ? 'tip_key_unavailable' : 'tip_unverified')
      }
      return row.hash
    }
  }
  throw new Error('Platform NAR chain geometry result unavailable')
}

export function ledgerValues(record: NarRecord) {
  return {
    id: record.id,
    decisionRecordId: record.decisionRecordId,
    organizationId: record.organizationId,
    decisionType: record.decisionType,
    actionType: record.actionType,
    actorId: record.actorId,
    actorType: record.actorType,
    resourceType: record.resourceType,
    resourceId: record.resourceId,
    policyId: record.policyId,
    policyVersion: record.policyVersion,
    inputHash: record.inputHash,
    outcomeHash: record.outcomeHash,
    payload: record.payload,
    narHash: record.seal.hash,
    narSignature: record.seal.signature,
    previousHash: record.seal.previousHash,
    keyId: record.seal.keyId,
    storageType: record.storage?.type,
    storageUri: record.storage?.uri,
    immutable: record.storage?.immutable,
    retentionUntil: record.storage?.retentionUntil ? new Date(record.storage.retentionUntil) : null,
    createdAt: new Date(record.createdAt),
  }
}

export function createPlatformNarProofAdapter(lease?: DecisionProofSigningLease): DecisionProofAdapter {
  return {
    // Read committed gives a writer waiting on the lock a fresh snapshot after the earlier holder commits.
    createProof: async (inputDecision, inputContext) => {
      const decision = structuredClone(inputDecision)
      const context = structuredClone(inputContext)
      const { assertDecisionProofSigningAdmission } = await import('./decision-proof-signing-admission')
      const admit = () => assertDecisionProofSigningAdmission(lease, decision, context)
      await admit()
      const { preparedNarSettlementEnabled } = await import('./decision-proof-registry-mode')
      if (preparedNarSettlementEnabled()) {
        const { createPreparedPlatformNarAdapter } = await import('./nar-prepared-runtime')
        return createPreparedPlatformNarAdapter(lease).createProof(decision, context)
      }
      return platformDb.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${narChainLockKey(decision.organizationId)}, 0))`)
        return createNarProofAdapter({
          keyId: process.env.NAR_SIGNING_KEY_ID,
          beforePersistImmutableStorage: admit,
          getPreviousHash: (organizationId) => chainHead(tx, organizationId),
          persistRecord: async (record) => {
            await admit()
            await tx.insert(auditRecords).values(ledgerValues(record))
            return { auditRecordId: record.id }
          },
          getSigningSecret: async () => { await admit(); return getNarSigningSecret() },
        }).createProof(decision, context)
      }, { isolationLevel: 'read committed' })
    },
  }
}
