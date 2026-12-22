/** Actual source producer for the owned native recovery qualification only.
 * It grants no authority, installs no history and never writes a worker state.
 * The caller supplies the existing production-issued canonical session harness.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { claims } from '../../db/schema/claims-schema'
import { requireCaseFilingCapacity } from '../../lib/cases/case-authorization'
import { persistAtomicAudit } from '../../lib/audit/atomic-audit'
import { authorizePlatformDecision, readPlatformDecisionEnvelope, type PlatformDecisionEnvelope } from '../../lib/audit/platform-decision-obligation'
import { boundEnvelope, enqueueDecisionProof } from '../../lib/audit/decision-proof-registry'
import type { GuardedWithin } from '../bootstrap-v2/runtime-guarded-case-fixtures'
import { UE_TEST_USERS } from '../../tests/fixtures/test-users'
import { UE_TEST_ORGS } from '../../tests/fixtures/test-orgs'
import { requireViewportProfile, type ViewportProfile } from '../../e2e/proof-recovery-enabled/viewport-profile'

export const RETAINED_PRODUCER_SLOTS = ['en', 'fr', 'revoked', 'foreign'] as const
export type RetainedProducerSlot = typeof RETAINED_PRODUCER_SLOTS[number]
export interface RetainedProducerIntent {
  claimId: string
  identity: string
  viewportProfile: ViewportProfile
  slot: RetainedProducerSlot
  candidate: string
}
export { RETAINED_PRODUCER_SOURCE_PATHS } from '../../e2e/proof-recovery-enabled/producer-lineage-contract'

/** Re-entry may read this exact committed producer; it cannot enroll a legacy
 * envelope, rewrite a terminal row or repeat a business mutation.
 */
export async function materializeRetainedProofProducer(within: GuardedWithin, input: RetainedProducerIntent) {
  assert.equal(process.env.QA_TEST_ENV, 'true')
  assert.equal(process.env.UE_ENVIRONMENT, 'local')
  assert.equal(process.env.UE_CANONICAL_BOOTSTRAP_V2, '1')
  requireViewportProfile(input.viewportProfile)
  assert.ok(RETAINED_PRODUCER_SLOTS.includes(input.slot))
  assert.match(input.claimId, /^[a-f0-9-]{36}$/)
  assert.match(input.candidate, /^[a-f0-9]{40}$/)
  assert.equal(input.identity, `owned-retained-proof:${input.viewportProfile}:${input.slot}:${input.claimId}`)
  const actor = { userId: UE_TEST_USERS.memberPrimary.userId, organizationId: UE_TEST_ORGS.primary.id }
  return within(actor, async (tx, exec) => {
    await requireCaseFilingCapacity(tx, actor, 'member')
    await exec.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', ['ue.qualification.producer:' + input.claimId])
    const existing = await tx.select({ claimId: claims.claimId, organizationId: claims.organizationId, memberId: claims.memberId, status: claims.status, metadata: claims.metadata }).from(claims)
      .where(eq(claims.claimId, input.claimId)).limit(1)
    let replayed = false
    let envelope: PlatformDecisionEnvelope
    if (existing.length) {
      const metadata = existing[0].metadata as Record<string, unknown> | null
      assert.equal(existing[0].organizationId, actor.organizationId); assert.equal(existing[0].memberId, actor.userId); assert.equal(existing[0].status, 'submitted')
      assert.deepEqual(metadata?.ownedRetainedProducer, input, 'OWNED_PRODUCER_IDENTITY_CONFLICT')
      const read = readPlatformDecisionEnvelope(metadata?.decision_proof)
      assert.ok(read.kind === 'envelope', 'ORIGINAL_PRODUCER_ENVELOPE_REQUIRED')
      envelope = read.envelope
      replayed = true
    } else {
      // Same production filing authority, decision evaluator, exact envelope,
      // mandatory canonical audit and registrar used by the original producer.
      // This is a native source invocation, never a claimed HTTP submission.
      const grantedScope = ['grievance:create'] as const
      envelope = authorizePlatformDecision('union.grievance.intake.submitted', input.identity, {
        organizationId: actor.organizationId, resourceId: input.claimId, actionType: 'claim:intake',
        actor: { id: actor.userId, type: 'user', authorityScope: [...grantedScope] }, authorityScope: [...grantedScope],
        input: { memberId: actor.userId, caseType: 'other', incidentDate: new Date().toISOString().slice(0, 10),
          title: 'Synthetic retained recovery producer', priority: 'medium' },
        policy: { id: 'labour.grievance.intake', version: '1.0.0', domain: 'labour' },
      }, { operation: 'POST /api/cases/intake' })
      const [row] = await tx.insert(claims).values({ id: randomUUID(), claimId: input.claimId,
        organizationId: actor.organizationId, memberId: actor.userId, claimNumber: 'RETAINED-' + input.claimId,
        claimType: 'other', status: 'submitted', priority: 'medium', description: 'Synthetic retained recovery producer only.',
        metadata: { decision_proof: envelope, ownedRetainedProducer: input } }).returning({ claimId: claims.claimId })
      assert.equal(row?.claimId, input.claimId)
      await persistAtomicAudit(tx, { organizationId: actor.organizationId, userId: actor.userId, action: 'claim.create',
        resourceType: 'claims', resourceId: input.claimId,
        details: { qualification: 'owned native original producer', producerIntent: input,
          decisionId: envelope.decisionId, envelopeDigest: envelope.envelopeDigest } })
      await enqueueDecisionProof(exec, { organizationId: actor.organizationId, claimId: input.claimId,
        operation: 'intake', actorId: actor.userId }, envelope)
    }
    const records = await exec.query<{
      producerAuditId: string; producerAuditSha256: string; claimSha256: string; auditCurrent: boolean; claimCurrent: boolean
    }>(`SELECT a.id::text AS "producerAuditId",a.content_hash AS "producerAuditSha256",
      encode(sha256(convert_to(to_jsonb(c)::text,'UTF8')),'hex') AS "claimSha256",
      public.ue_case_domain_row_current(a.xmin) AS "auditCurrent",public.ue_case_domain_row_current(c.xmin) AS "claimCurrent"
      FROM public.claims c JOIN public.audit_logs a ON a.organization_id=c.organization_id AND a.resource_type='claims'
        AND a.resource_id=c.claim_id::text AND a.user_id::text=$3 AND a.action='claim.create'
      WHERE c.organization_id=$1::uuid AND c.claim_id=$2::uuid`, [actor.organizationId, input.claimId, actor.userId])
    assert.equal(records.rows.length, 1, 'EXACT_COMMITTED_PRODUCER_AND_AUDIT_REQUIRED')
    const row = records.rows[0]
    const scope = { organizationId: actor.organizationId, claimId: input.claimId, operation: 'intake' as const, actorId: actor.userId }
    assert.ok(boundEnvelope(envelope, scope), 'ORIGINAL_PRODUCER_ENVELOPE_REQUIRED')
    assert.match(row.producerAuditSha256, /^[a-f0-9]{64}$/)
    if (!replayed) assert.ok(row.auditCurrent && row.claimCurrent, 'OWNING_PRODUCER_TRANSACTION_REQUIRED')
    // The tenant has no raw registry-envelope SELECT grant. A separate owned
    // read-only operator verifies the committed registrar row after this returns.
    return { ...row, ...scope, decisionId: envelope.decisionId, envelope, digest: envelope.envelopeDigest,
      replayed, producerInvocation: 'actual_native_source_with_canonical_session' as const,
      httpSubmissionClaimed: false as const, workerAttemptsClaimed: false as const, intent: input }
  })
}
