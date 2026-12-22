/** Preserved native producer evidence is parsed and compared with the actual
 * current database. These checks confer neither restored-host nor provider
 * qualification: the owned host separately proves any dump/restore lineage.
 */
import assert from 'node:assert/strict'
import { z } from 'zod'
import { VIEWPORT_PROFILES, type ViewportProfile } from './viewport-profile'
const digest = z.string().regex(/^[a-f0-9]{64}$/), candidate = z.string().regex(/^[a-f0-9]{40}$/)
export const RETAINED_PRODUCER_SOURCE_PATHS = [
  'apps/union-eyes/scripts/runtime/retained-proof-producers.ts',
  'apps/union-eyes/e2e/proof-recovery-enabled/materialize-producers.mts',
  'apps/union-eyes/e2e/proof-recovery-enabled/producer-lineage-contract.ts',
  'apps/union-eyes/e2e/proof-recovery-enabled/producer-lineage-host.ts',
  'apps/union-eyes/lib/cases/case-authorization.ts',
  'apps/union-eyes/lib/audit/platform-decision-obligation.ts',
  'apps/union-eyes/lib/audit/decision-proof-registry.ts',
  'apps/union-eyes/lib/audit/decision-proof-registry-runtime.ts',
  'apps/union-eyes/lib/audit/decision-proof-signing-admission.ts',
  'apps/union-eyes/lib/audit/platform-nar-proof.ts',
  'packages/nar/src/storage/azure-blob.ts',
  'packages/nar/src/adapter.ts',
  'apps/union-eyes/db/auth/decision-proof-obligation-guards.ts',
  'apps/union-eyes/db/auth/decision-proof-obligation-storage.ts',
] as const
const slotSchema = z.enum(['en', 'fr', 'revoked', 'foreign'])
const receiptShape = z.strictObject({
  schema: z.literal('ue.genuine-native-original-producer.v1'), candidate,
  databaseFingerprint: digest, containerId: digest,
  sourcePins: z.array(z.strictObject({ path: z.string(), sha256: digest })),
  producerAuditId: z.uuid(), producerAuditSha256: digest, claimSha256: digest,
  auditCurrent: z.boolean(), claimCurrent: z.boolean(), organizationId: z.uuid(), claimId: z.uuid(),
  operation: z.literal('intake'), actorId: z.string().min(1), decisionId: z.uuid(), envelope: z.unknown(), digest,
  replayed: z.boolean(), producerInvocation: z.literal('actual_native_source_with_canonical_session'),
  httpSubmissionClaimed: z.literal(false), workerAttemptsClaimed: z.literal(false),
  intent: z.strictObject({ claimId: z.uuid(), identity: z.string(), viewportProfile: z.enum(VIEWPORT_PROFILES), slot: slotSchema, candidate }),
  registrarReadBackAfterCommit: z.literal(true), providerQualified: z.literal(false),
})
export interface OriginalProducerReadback {
  decisionId: unknown; organizationId: unknown; claimId: unknown; operation: unknown; actorId: unknown
  envelope: unknown; digest: unknown; status: unknown; attempts: unknown; failure_code: unknown
  generations: unknown; claims: unknown; outcomes: unknown; producerAuditId: unknown
  producerAuditSha256: unknown; claimSha256: unknown; events: unknown
}
export function assertGenuineProducerLineage(value: unknown, expected: {
  candidate: string; viewportProfile: ViewportProfile; slot: z.infer<typeof slotSchema>
  sourceHash: (relative: string) => string; row: OriginalProducerReadback
}) {
  const receipt = receiptShape.parse(value), row = expected.row
  assert.equal(receipt.candidate, expected.candidate, 'EXACT_PRODUCER_CANDIDATE_REQUIRED')
  assert.equal(receipt.intent.candidate, expected.candidate)
  assert.equal(receipt.intent.viewportProfile, expected.viewportProfile)
  assert.equal(receipt.intent.slot, expected.slot)
  assert.equal(receipt.intent.claimId, receipt.claimId)
  assert.equal(receipt.intent.identity, `owned-retained-proof:${expected.viewportProfile}:${expected.slot}:${receipt.claimId}`)
  assert.deepEqual(receipt.sourcePins.map(pin => pin.path).sort(), [...RETAINED_PRODUCER_SOURCE_PATHS].sort(), 'EXACT_PRODUCER_SOURCE_COHORT_REQUIRED')
  for (const pin of receipt.sourcePins) assert.equal(pin.sha256, expected.sourceHash(pin.path), 'CURRENT_PRODUCER_SOURCE_REQUIRED')
  for (const field of ['decisionId', 'organizationId', 'claimId', 'operation', 'actorId', 'digest', 'producerAuditId', 'producerAuditSha256', 'claimSha256'] as const)
    assert.equal(row[field], receipt[field], `EXACT_ORIGINAL_PRODUCER_${field}_REQUIRED`)
  assert.deepEqual(row.envelope, receipt.envelope, 'EXACT_ORIGINAL_AUTHORIZED_ENVELOPE_REQUIRED')
  assert.equal(row.status, 'quarantined'); assert.equal(row.failure_code, 'PROVIDER_OBJECT_UNAVAILABLE_RETRY_EXHAUSTED')
  for (const field of ['attempts', 'claims', 'outcomes'] as const) assert.equal(row[field], 12, 'ACTUAL_TWELVE_ORIGINAL_ATTEMPTS_REQUIRED')
  assert.equal(row.generations, 0, 'NO_PRIOR_RECOVERY_GENERATION_PERMITTED')
  assertGenuineOriginalEvents(row.events, receipt)
  return receipt
}

const observationShape = z.strictObject({ databaseFingerprint: digest, containerId: digest,
  systemIdentifier: z.string().regex(/^[0-9]+$/), observedCatalogueSha256: digest, producerLineageSha256: digest })
export const physicalRestoreCustodyShape = z.strictObject({
  schema: z.literal('ue.retained-producer-physical-restore.v1'), candidate, sourcePlanSha256: digest,
  archiveSha256: digest, backupKind: z.literal('pg_basebackup_Xs'), completedAt: z.iso.datetime(), producerFileSha256: digest,
  source: observationShape, target: observationShape,
})
export type RetainedProducerHostObservation = z.infer<typeof observationShape>
export function assertPhysicalRestoreCustody(value: unknown, expected: {
  candidate: string; sourcePlanSha256: string; producerFileSha256: string;
  origin: { databaseFingerprint: string; containerId: string }; current: RetainedProducerHostObservation
}, now = Date.now()) {
  const custody = physicalRestoreCustodyShape.parse(value)
  for (const field of ['candidate', 'sourcePlanSha256', 'producerFileSha256'] as const) assert.equal(custody[field], expected[field])
  assert.equal(custody.source.databaseFingerprint, expected.origin.databaseFingerprint)
  assert.equal(custody.source.containerId, expected.origin.containerId)
  assert.deepEqual(custody.target, expected.current, 'ACTUAL_RESTORED_PRODUCER_HOST_REQUIRED')
  assert.notEqual(custody.source.databaseFingerprint, custody.target.databaseFingerprint)
  assert.notEqual(custody.source.containerId, custody.target.containerId)
  for (const field of ['systemIdentifier', 'observedCatalogueSha256', 'producerLineageSha256'] as const)
    assert.equal(custody.source[field], custody.target[field], 'EXACT_PHYSICAL_RESTORE_' + field)
  const completed = Date.parse(custody.completedAt)
  assert.ok(completed <= now + 60_000 && completed >= now - 24 * 3600_000, 'CURRENT_COMPLETED_RESTORE_REQUIRED')
  return custody
}

/** Full original rows, claims, originating audits and all actual generation-zero
 * history are compared before/after the real physical backup and restoration.
 * The current recovery attempts must still be empty at initial admission.
 */
export async function readRetainedProducerLineage(client: { query: (sql: string) => Promise<{ rows: Record<string, unknown>[] }> }) {
  const result = await client.query(`SELECT to_jsonb(o) AS obligation,to_jsonb(c) AS claim,to_jsonb(a) AS audit,
    coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.recorded_at,e.id) FROM ue_decision_proof_attempt_events e
      WHERE e.decision_id=o.decision_id AND e.generation=0),'[]'::jsonb) AS events,
    (SELECT count(*)::int FROM ue_decision_proof_recovery_attempts r WHERE r.decision_id=o.decision_id) AS generations,
    (SELECT count(*)::int FROM ue_decision_proof_attempt_events e WHERE e.decision_id=o.decision_id AND e.generation=0 AND e.event='claimed') AS claims,
    (SELECT count(*)::int FROM ue_decision_proof_attempt_events e WHERE e.decision_id=o.decision_id AND e.generation=0 AND e.event IN('pending','quarantined')) AS outcomes
    FROM ue_decision_proof_obligations o JOIN claims c ON c.organization_id=o.organization_id AND c.claim_id=o.claim_id
    JOIN audit_logs a ON a.organization_id=o.organization_id AND a.resource_type='claims' AND a.resource_id=o.claim_id::text
      AND a.action='claim.create' AND a.user_id::text=o.actor_id
    ORDER BY o.decision_id`)
  assert.equal(result.rows.length, 12, 'EXACT_TWELVE_RETAINED_PRODUCERS_REQUIRED')
  for (const row of result.rows) {
    const obligation = z.object({ status: z.literal('quarantined'), attempts: z.literal(12),
      failure_code: z.literal('PROVIDER_OBJECT_UNAVAILABLE_RETRY_EXHAUSTED') }).passthrough().parse(row.obligation)
    assert.ok(obligation)
    assert.equal(row.generations, 0)
    assert.equal(row.claims, 12); assert.equal(row.outcomes, 12)
    const original = z.object({ decision_id: z.uuid(), organization_id: z.uuid(), claim_id: z.uuid() }).passthrough().parse(row.obligation)
    assertGenuineOriginalEvents(row.events, { decisionId: original.decision_id, organizationId: original.organization_id, claimId: original.claim_id })
  }
  // Imported lazily so the pure contract remains usable by bounded unit tests.
  const { createHash } = await import('node:crypto')
  return createHash('sha256').update(JSON.stringify(result.rows)).digest('hex')
}

const originalEventShape = z.object({ id: z.uuid(), organization_id: z.uuid(), decision_id: z.uuid(), claim_id: z.uuid(),
  recovery_id: z.null(), generation: z.literal(0), event: z.enum(['original_snapshot', 'claimed', 'pending', 'quarantined']),
  status: z.enum(['pending', 'processing', 'quarantined']), attempts: z.number().int(), lease_id: z.uuid().nullable(),
  failure_code: z.string().nullable(), audit_record_id: z.null(), recorded_at: z.string().refine(value => Number.isFinite(Date.parse(value))),
}).passthrough()
export function assertGenuineOriginalEvents(value: unknown, producer: { decisionId: string; organizationId: string; claimId: string }) {
  const events = z.array(originalEventShape).length(25).parse(value)
  assert.equal(new Set(events.map(event => event.id)).size, 25, 'DISTINCT_ORIGINAL_EVENTS_REQUIRED')
  for (const event of events) {
    assert.equal(event.decision_id, producer.decisionId); assert.equal(event.organization_id, producer.organizationId)
    assert.equal(event.claim_id, producer.claimId)
  }
  assert.equal(events[0].event, 'original_snapshot'); assert.equal(events[0].status, 'pending'); assert.equal(events[0].attempts, 0)
  assert.equal(events[0].lease_id, null); assert.equal(events[0].failure_code, null)
  const leases = new Set<string>()
  for (let attempt = 1; attempt <= 12; attempt++) {
    const claimed = events[attempt * 2 - 1], outcome = events[attempt * 2]
    assert.equal(claimed.event, 'claimed'); assert.equal(claimed.status, 'processing'); assert.equal(claimed.attempts, attempt)
    assert.ok(claimed.lease_id && !leases.has(claimed.lease_id)); leases.add(claimed.lease_id)
    assert.equal(claimed.failure_code, null)
    assert.equal(outcome.event, attempt === 12 ? 'quarantined' : 'pending'); assert.equal(outcome.status, outcome.event)
    assert.equal(outcome.attempts, attempt); assert.equal(outcome.lease_id, null)
    assert.equal(outcome.failure_code, attempt === 12 ? 'PROVIDER_OBJECT_UNAVAILABLE_RETRY_EXHAUSTED' : 'PROVIDER_OBJECT_UNAVAILABLE')
    const claimTime = Date.parse(claimed.recorded_at), previousTime = Date.parse(events[attempt * 2 - 2].recorded_at)
    assert.ok(Date.parse(outcome.recorded_at) >= claimTime, 'ORIGINAL_WORKER_EVENT_ORDER_REQUIRED')
    const minimumDelay = attempt === 1 ? 0 : Math.min(3600, 30 * 2 ** (attempt - 2)) * 1000
    assert.ok(claimTime - previousTime >= minimumDelay - 1, 'UNCHANGED_ORIGINAL_WORKER_BACKOFF_REQUIRED')
  }
}

export async function readOriginalProducer(client: { query: (sql: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> }, decisionId: string, producerAuditId: string) {
  const result = await client.query(`SELECT o.decision_id::text AS "decisionId",o.organization_id::text AS "organizationId",o.claim_id::text AS "claimId",
    o.operation,o.actor_id AS "actorId",o.envelope,o.envelope_sha256 AS digest,o.status,o.attempts,o.failure_code,
    a.id::text AS "producerAuditId",a.content_hash AS "producerAuditSha256",
    encode(sha256(convert_to(to_jsonb(c)::text,'UTF8')),'hex') AS "claimSha256",
    coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.recorded_at,e.id) FROM ue_decision_proof_attempt_events e WHERE e.decision_id=o.decision_id AND e.generation=0),'[]'::jsonb) AS events,
    (SELECT count(*)::int FROM ue_decision_proof_recovery_attempts r WHERE r.decision_id=o.decision_id) AS generations,
    (SELECT count(*)::int FROM ue_decision_proof_attempt_events e WHERE e.decision_id=o.decision_id AND e.generation=0 AND e.event='claimed') AS claims,
    (SELECT count(*)::int FROM ue_decision_proof_attempt_events e WHERE e.decision_id=o.decision_id AND e.generation=0 AND e.event IN('pending','quarantined')) AS outcomes
    FROM ue_decision_proof_obligations o JOIN claims c ON c.organization_id=o.organization_id AND c.claim_id=o.claim_id
    JOIN audit_logs a ON a.organization_id=o.organization_id AND a.resource_type='claims' AND a.resource_id=o.claim_id::text
      AND a.action='claim.create' AND a.user_id::text=o.actor_id AND a.id=$2::uuid WHERE o.decision_id=$1::uuid`, [decisionId, producerAuditId])
  assert.equal(result.rows.length, 1, 'ONE_ACTUAL_RETAINED_ORIGINAL_PRODUCER_REQUIRED')
  return result.rows[0] as unknown as OriginalProducerReadback
}
