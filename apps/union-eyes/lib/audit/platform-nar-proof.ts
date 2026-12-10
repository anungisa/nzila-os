/** The platform NAR connection is deliberately separate from the case tenant transaction.
 * Predecessor selection, sealing, immutable storage and the ledger insert all run inside one platform transaction that
 * holds the organization's chain lock (CR-13). The lock key is shared with the database trigger
 * (migrations/platform/20261210_nar_chain_linearity.sql), so two settlements in the same organization can never choose
 * the same predecessor, and any writer that bypasses this adapter is refused by the database instead of forking the chain.
 * Storage/signature errors propagate unchanged. Canonical case audit atomicity remains with canonical-nar-proof.ts.
 */
import type { DecisionProofAdapter } from '@nzila/decision-core'
import { createNarProofAdapter, getNarSigningSecret, type NarRecord } from '@nzila/nar'
import { platformDb } from '@nzila/db/platform'
import { auditRecords } from '@nzila/db/schema'
import { sql } from 'drizzle-orm'

type PlatformTx = Parameters<Parameters<typeof platformDb.transaction>[0]>[0]

export const narChainLockKey = (organizationId: string) => `nzila:nar-chain:${organizationId}`

/** The organization's chain tip: the newest record no other record names as its predecessor. */
async function chainHead(tx: PlatformTx, organizationId: string): Promise<string | undefined> {
  const rows = (await tx.execute(sql`
    SELECT a.nar_hash AS hash FROM audit_records a
     WHERE a.organization_id = ${organizationId}
       AND NOT EXISTS (SELECT 1 FROM audit_records b WHERE b.organization_id = a.organization_id AND b.previous_hash = a.nar_hash)
     ORDER BY a.created_at DESC, a.id DESC LIMIT 1`)) as unknown as { hash: string }[] | { rows: { hash: string }[] }
  const list = Array.isArray(rows) ? rows : rows.rows
  return list[0]?.hash
}

function ledgerValues(record: NarRecord) {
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

export function createPlatformNarProofAdapter(): DecisionProofAdapter {
  return {
    createProof: (decision, context) => platformDb.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${narChainLockKey(decision.organizationId)}, 0))`)
      return createNarProofAdapter({
        keyId: process.env.NAR_SIGNING_KEY_ID,
        getPreviousHash: (organizationId) => chainHead(tx, organizationId),
        persistRecord: async (record) => {
          await tx.insert(auditRecords).values(ledgerValues(record))
          return { auditRecordId: record.id }
        },
        getSigningSecret: getNarSigningSecret,
      }).createProof(decision, context)
    }),
  }
}
