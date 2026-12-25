import { sql } from 'drizzle-orm'
import { check, foreignKey, index, integer, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core'
import { decisionProofObligations } from './decision-proof-obligations-schema'

/** Authorization intents are immutable and acquire no execution authority by being inserted. */
export const decisionProofRecoveryRequests = pgTable('ue_decision_proof_recovery_requests', {
  id: uuid('id').primaryKey(),
  organizationId: uuid('organization_id').notNull(),
  decisionId: uuid('decision_id').notNull(),
  claimId: uuid('claim_id').notNull(),
  envelopeSha256: text('envelope_sha256').notNull(),
  baseGeneration: integer('base_generation').notNull(),
  terminalRecoveryId: uuid('terminal_recovery_id'),
  failureCode: text('failure_code').notNull(),
  failureClass: text('failure_class').notNull(),
  recoveryMode: text('recovery_mode').notNull(),
  purpose: text('purpose').notNull(),
  evidenceReference: text('evidence_reference').notNull(),
  actorId: text('actor_id').notNull(),
  authorityMandateId: uuid('authority_mandate_id').notNull(),
  policyVersionId: uuid('policy_version_id').notNull(),
  policySha256: text('policy_sha256').notNull(),
  approvalRequestId: uuid('approval_request_id').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
}, (t) => [
  foreignKey({ name: 'ue_proof_recovery_original_fk', columns: [t.decisionId], foreignColumns: [decisionProofObligations.decisionId] }),
  unique('ue_proof_recovery_request_approval_key').on(t.approvalRequestId),
  check('ue_proof_recovery_request_generation', sql`base_generation BETWEEN 0 AND 2`),
  check('ue_proof_recovery_request_digest', sql`envelope_sha256 ~ '^[a-f0-9]{64}$' AND policy_sha256 ~ '^[a-f0-9]{64}$'`),
  check('ue_proof_recovery_request_mode', sql`recovery_mode IN ('resettle','verify_existing')`),
  check('ue_proof_recovery_request_failure', sql`failure_code ~ '^[A-Z0-9_]{1,96}$' AND failure_class IN ('transient_provider','signing_key_unavailable','transient_ledger','unknown_exhausted')`),
  check('ue_proof_recovery_request_purpose', sql`purpose IN ('provider_restored','signing_material_restored','ledger_restored','existing_receipt_reconciliation')`),
  check('ue_proof_recovery_request_reference', sql`length(evidence_reference) BETWEEN 3 AND 500 AND evidence_reference ~ '^[A-Za-z0-9][A-Za-z0-9._:/#=-]*$'`),
  check('ue_proof_recovery_request_actor', sql`length(actor_id) BETWEEN 1 AND 255 AND actor_id=btrim(actor_id) AND actor_id !~ '[[:cntrl:]]'`),
  check('ue_proof_recovery_request_term', sql`isfinite(created_at) AND isfinite(expires_at) AND expires_at>created_at AND expires_at<=created_at+interval '24 hours'`),
  check('ue_proof_recovery_request_predecessor', sql`(base_generation=0) = (terminal_recovery_id IS NULL)`),
])

/** Each admitted generation has its own finite lease budget; the original terminal row is never reset. */
export const decisionProofRecoveryAttempts = pgTable('ue_decision_proof_recovery_attempts', {
  id: uuid('id').primaryKey(),
  organizationId: uuid('organization_id').notNull(),
  decisionId: uuid('decision_id').notNull(),
  claimId: uuid('claim_id').notNull(),
  envelopeSha256: text('envelope_sha256').notNull(),
  generation: integer('generation').notNull(),
  attemptBudget: integer('attempt_budget').notNull(),
  recoveryMode: text('recovery_mode').notNull(),
  status: text('status').notNull().default('pending'),
  attempts: integer('attempts').notNull().default(0),
  leaseId: uuid('lease_id'),
  leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
  nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  auditRecordId: uuid('audit_record_id'),
  failureCode: text('failure_code'),
}, (t) => [
  foreignKey({ name: 'ue_proof_recovery_attempt_request_fk', columns: [t.id], foreignColumns: [decisionProofRecoveryRequests.id] }),
  foreignKey({ name: 'ue_proof_recovery_attempt_original_fk', columns: [t.decisionId], foreignColumns: [decisionProofObligations.decisionId] }),
  unique('ue_proof_recovery_decision_generation_key').on(t.decisionId, t.generation),
  index('ue_proof_recovery_due_idx').on(t.status, t.nextAttemptAt, t.leaseExpiresAt),
  check('ue_proof_recovery_attempt_generation', sql`generation BETWEEN 1 AND 3 AND attempt_budget BETWEEN 1 AND 12 AND attempts BETWEEN 0 AND attempt_budget`),
  check('ue_proof_recovery_attempt_digest', sql`envelope_sha256 ~ '^[a-f0-9]{64}$'`),
  check('ue_proof_recovery_attempt_mode', sql`recovery_mode IN ('resettle','verify_existing')`),
  check('ue_proof_recovery_attempt_failure', sql`failure_code ~ '^[A-Z0-9_]{1,96}$'`),
  check('ue_proof_recovery_attempt_shape', sql`(
    (status='pending' AND lease_id IS NULL AND lease_expires_at IS NULL AND finished_at IS NULL AND audit_record_id IS NULL
      AND ((attempts=0 AND failure_code IS NULL) OR (attempts>0 AND attempts<attempt_budget AND failure_code IS NOT NULL)))
    OR (status='processing' AND attempts>0 AND lease_id IS NOT NULL AND lease_expires_at IS NOT NULL AND finished_at IS NULL AND audit_record_id IS NULL AND failure_code IS NULL)
    OR (status='settled' AND attempts>0 AND lease_id IS NULL AND lease_expires_at IS NULL AND finished_at IS NOT NULL AND audit_record_id IS NOT NULL AND failure_code IS NULL)
    OR (status='quarantined' AND lease_id IS NULL AND lease_expires_at IS NULL AND finished_at IS NOT NULL AND audit_record_id IS NULL AND failure_code IS NOT NULL)
  ) IS TRUE`),
])

/** Append-only lifecycle facts, without protected envelope, provider identity/credentials or error text. */
export const decisionProofAttemptEvents = pgTable('ue_decision_proof_attempt_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  decisionId: uuid('decision_id').notNull(),
  claimId: uuid('claim_id').notNull(),
  recoveryId: uuid('recovery_id'),
  generation: integer('generation').notNull(),
  event: text('event').notNull(),
  status: text('status').notNull(),
  attempts: integer('attempts').notNull(),
  leaseId: uuid('lease_id'),
  failureCode: text('failure_code'),
  auditRecordId: uuid('audit_record_id'),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
}, (t) => [
  foreignKey({ name: 'ue_proof_attempt_event_original_fk', columns: [t.decisionId], foreignColumns: [decisionProofObligations.decisionId] }),
  foreignKey({ name: 'ue_proof_attempt_event_recovery_fk', columns: [t.recoveryId], foreignColumns: [decisionProofRecoveryAttempts.id] }),
  index('ue_proof_attempt_event_history_idx').on(t.decisionId, t.generation, t.recordedAt, t.id),
  check('ue_proof_attempt_event_generation', sql`generation BETWEEN 0 AND 3 AND attempts BETWEEN 0 AND 12`),
  check('ue_proof_attempt_event_type', sql`event IN ('original_snapshot','claimed','pending','settled','quarantined','recovery_admitted')`),
  check('ue_proof_attempt_event_failure', sql`failure_code ~ '^[A-Z0-9_]{1,96}$'`),
])
