import { sql } from 'drizzle-orm'
import { check, foreignKey, index, integer, jsonb, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core'
import { organizations } from '../schema-organizations'
import { claims } from './claims-schema'

export const decisionProofObligations = pgTable('ue_decision_proof_obligations', {
  decisionId: uuid('decision_id').primaryKey(),
  organizationId: uuid('organization_id').notNull(),
  claimId: uuid('claim_id').notNull(),
  operation: text('operation').notNull(),
  actorId: text('actor_id').notNull(),
  envelope: jsonb('envelope').notNull(),
  envelopeSha256: text('envelope_sha256').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  status: text('status').notNull().default('pending'),
  attempts: integer('attempts').notNull().default(0),
  leaseId: uuid('lease_id'),
  leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  auditRecordId: uuid('audit_record_id'),
  failureCode: text('failure_code'),
}, (t) => [
  foreignKey({ name: 'ue_decision_proof_obligations_organization_id_fkey', columns: [t.organizationId], foreignColumns: [organizations.id] }),
  foreignKey({ name: 'ue_decision_proof_obligations_claim_id_fkey', columns: [t.claimId], foreignColumns: [claims.claimId] }),
  unique('ue_decision_proof_obligation_case_operation_key').on(t.organizationId, t.claimId, t.operation),
  index('ue_decision_proof_obligations_pending_idx').on(t.nextAttemptAt, t.createdAt, t.decisionId).where(sql`status = 'pending'`),
  index('ue_decision_proof_obligations_processing_idx').on(t.leaseExpiresAt, t.decisionId).where(sql`status = 'processing'`),
  check('ue_decision_proof_obligations_operation_check', sql`operation IN ('intake', 'escalation')`),
  check('ue_decision_proof_obligations_actor_id_check', sql`btrim(actor_id) <> ''`),
  check('ue_decision_proof_obligations_envelope_check', sql`jsonb_typeof(envelope) = 'object'`),
  check('ue_decision_proof_obligations_envelope_sha256_check', sql`envelope_sha256 ~ '^[a-f0-9]{64}$'`),
  check('ue_decision_proof_obligations_status_check', sql`status IN ('pending', 'processing', 'settled', 'quarantined')`),
  check('ue_decision_proof_obligations_attempts_check', sql`attempts BETWEEN 0 AND 12`),
  check('ue_decision_proof_obligations_failure_code_check', sql`failure_code ~ '^[A-Z0-9_]{1,96}$'`),
  check('ue_decision_proof_obligation_shape', sql`(
    (status = 'pending' AND lease_id IS NULL AND lease_expires_at IS NULL AND finished_at IS NULL AND audit_record_id IS NULL
      AND ((attempts = 0 AND failure_code IS NULL) OR (attempts BETWEEN 1 AND 11 AND failure_code IS NOT NULL)))
    OR (status = 'processing' AND attempts > 0 AND lease_id IS NOT NULL AND lease_expires_at IS NOT NULL
      AND finished_at IS NULL AND audit_record_id IS NULL AND failure_code IS NULL)
    OR (status = 'settled' AND attempts > 0 AND lease_id IS NULL AND lease_expires_at IS NULL
      AND finished_at IS NOT NULL AND audit_record_id IS NOT NULL AND failure_code IS NULL)
    OR (status = 'quarantined' AND attempts > 0 AND lease_id IS NULL AND lease_expires_at IS NULL
      AND finished_at IS NOT NULL AND audit_record_id IS NULL AND failure_code IS NOT NULL)
  ) IS TRUE`),
])
