import { sql } from 'drizzle-orm'
import { databaseResultRows } from '@/lib/db/result-rows'
import type { DecisionProofAdapter } from '@nzila/decision-core'
import { createNarRecord, getNarSigningSecret, verifyNarRecord, type NarRecord } from '@nzila/nar'
import { withRLSContext, type RLSTx } from '@/lib/db/with-rls-context'
import { appendCanonicalAuditLog } from './canonical-audit-chain'

/** Signed decision proofs in the canonical tenant audit chain. This makes no Azure WORM claim. */
export const canonicalNarProofAdapter: DecisionProofAdapter = {
  async createProof(decision, context) {
    return withRLSContext({ organizationId: decision.organizationId }, (tx) =>
      createCanonicalNarProofAdapter(tx).createProof(decision, context))
  },
}

/**
 * The NAR predecessor and readback are read under the caller's RLS. That is complete only where the caller sees every
 * `nar.decision.proof` row of the decision's organization partition: `union_eyes_runtime` bound to that organization
 * (ue_v2_select) or `union_eyes_system`. Rows of a resource type hidden by a restrictive policy
 * (ue_authority_review_audit_visibility) could be omitted from the chain, so such decisions are refused outright.
 * Any other caller fails closed rather than chaining from a partial view; no wider audit access is granted.
 */
const NAR_COMPLETE_VISIBILITY_ROLES = new Set(['union_eyes_runtime', 'union_eyes_system'])
const NAR_RESTRICTED_RESOURCE_TYPES = new Set(['ue_authority_reviews'])

async function requireCompleteNarPartitionVisibility(tx: RLSTx, organizationId: string, resourceType: string) {
  if (NAR_RESTRICTED_RESOURCE_TYPES.has(resourceType)) throw new Error('UE_NAR_RESTRICTED_RESOURCE_TYPE')
  const [binding] = databaseResultRows<{ role: string | null; org: string | null }>(await tx.execute(sql`SELECT
    nullif(current_setting('role', true), 'none') AS role, nullif(current_setting('app.current_org_id', true), '') AS org`))
  if (!binding?.role || !NAR_COMPLETE_VISIBILITY_ROLES.has(binding.role)) throw new Error('UE_NAR_CHAIN_VISIBILITY_UNVERIFIED')
  if (binding.role === 'union_eyes_runtime' && binding.org !== organizationId)
    throw new Error('UE_NAR_ORGANIZATION_BINDING_MISMATCH')
}

/** Use the caller's bound transaction so the business write and proof commit together. */
export function createCanonicalNarProofAdapter(tx: RLSTx): DecisionProofAdapter {
  return {
    async createProof(decision, context) {
      await requireCompleteNarPartitionVisibility(tx, decision.organizationId, decision.resourceType)
      // Share the audit writer's lock, holding it through head read, signing and append.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(
        hashtextextended(${`audit_logs:${decision.organizationId}`}, 0))`)
      const previous = databaseResultRows<{ record: NarRecord | null }>(await tx.execute(sql`SELECT details->'narRecord' AS record
        FROM public.audit_logs WHERE organization_id=${decision.organizationId}::uuid
        AND action='nar.decision.proof' ORDER BY created_at DESC, id DESC LIMIT 1`
      ))
      const head = previous[0]?.record
      if (previous.length && (!head || head.organizationId !== decision.organizationId ||
          typeof head.seal?.keyId !== 'string' || typeof head.seal?.hash !== 'string' ||
          typeof head.seal?.signature !== 'string' || !(await verifyNarRecord(head)).valid))
        throw new Error('UE_NAR_INVALID_CANONICAL_HEAD')
      const secret = await getNarSigningSecret()
      const record = await createNarRecord({
        decision, decisionType: context.decisionType, actionType: context.actionType,
        previousHash: head?.seal.hash, isGenesis: !head,
        keyId: process.env.NAR_SIGNING_KEY_ID, secret,
      })
      const { contentHash } = await appendCanonicalAuditLog(tx, {
        organizationId: decision.organizationId, action: 'nar.decision.proof',
        resourceType: decision.resourceType, resourceId: decision.resourceId,
        userId: decision.actor.id,
        details: { narRecord: record, proofStorage: 'canonical_append_only_audit_log' },
      })
      const [stored] = databaseResultRows<{ id: string; record: NarRecord }>(await tx.execute(sql`SELECT id, details->'narRecord' AS record
        FROM public.audit_logs WHERE organization_id=${decision.organizationId}::uuid
        AND content_hash=${contentHash} AND action='nar.decision.proof'`
      ))
      if (!stored || stored.record.id !== record.id || stored.record.seal.hash !== record.seal.hash ||
        !(await verifyNarRecord(stored.record, secret)).valid)
        throw new Error('UE_NAR_CANONICAL_READBACK_FAILED')
      return { auditRecordId: stored.id, hash: stored.record.seal.hash,
        signature: stored.record.seal.signature, previousHash: stored.record.seal.previousHash,
        verified: true }
    },
  }
}
