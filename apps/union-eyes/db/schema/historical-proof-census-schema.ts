import { sql } from 'drizzle-orm'
import { bigint, check, integer, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core'

// Worker observations intentionally have no cascading business-data FK: evidence survives source removal.
export const historicalProofCensusState = pgTable('ue_historical_proof_census_state', {
  id: text('id').primaryKey(),
  cycle: integer('cycle').notNull().default(0),
  afterClaimId: uuid('after_claim_id'),
  afterOperation: text('after_operation'),
  leaseId: uuid('lease_id'),
  leaseExpiresAt: timestamp('lease_expires_at', { withTimezone: true }),
  completedPages: bigint('completed_pages', { mode: 'bigint' }).notNull().default(sql`0`),
  lastPageCount: integer('last_page_count').notNull().default(0),
  unresolvedObservations: bigint('unresolved_observations', { mode: 'bigint' }).notNull().default(sql`0`),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
}, () => [
  check('ue_historical_proof_census_state_id_check', sql`id = 'historical-v1'`),
  check('ue_historical_proof_census_state_cycle_check', sql`cycle >= 0`),
  check('ue_historical_proof_census_state_after_operation_check', sql`after_operation IN ('intake', 'escalation')`),
  check('ue_historical_proof_census_state_completed_pages_check', sql`completed_pages >= 0`),
  check('ue_historical_proof_census_state_last_page_count_check', sql`last_page_count BETWEEN 0 AND 200`),
  check('ue_historical_proof_census_state_unresolved_observations_check', sql`unresolved_observations >= 0`),
  check('ue_historical_proof_census_state_check', sql`(after_claim_id IS NULL) = (after_operation IS NULL)`),
  check('ue_historical_proof_census_state_check1', sql`(lease_id IS NULL) = (lease_expires_at IS NULL)`),
])

export const historicalProofObservations = pgTable('ue_historical_proof_observations', {
  id: uuid('id').primaryKey(),
  leaseId: uuid('lease_id').notNull(),
  cycle: integer('cycle').notNull(),
  claimId: uuid('claim_id').notNull(),
  operation: text('operation').notNull(),
  organizationId: uuid('organization_id'),
  inputSha256: text('input_sha256').notNull(),
  outcome: text('outcome').notNull(),
  reason: text('reason').notNull(),
  decisionId: uuid('decision_id'),
  auditRecordId: uuid('audit_record_id'),
  observedAt: timestamp('observed_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
}, (t) => [
  unique('ue_hist_observation_lease_source_key').on(t.leaseId, t.claimId, t.operation),
  check('ue_historical_proof_observations_cycle_check', sql`cycle >= 0`),
  check('ue_historical_proof_observations_operation_check', sql`operation IN ('intake', 'escalation')`),
  check('ue_historical_proof_observations_input_sha256_check', sql`input_sha256 ~ '^[a-f0-9]{64}$'`),
  check('ue_historical_proof_observations_outcome_check', sql`outcome IN ('verified_existing_settlement', 'missing_original_authorization',
    'ledger_record_conflict', 'invalid_envelope', 'verification_material_unavailable',
    'provider_verification_unresolved', 'ledger_verification_unresolved', 'verification_execution_unavailable', 'source_changed')`),
  check('ue_historical_proof_observations_reason_check', sql`reason ~ '^[A-Z0-9_]{1,96}$'`),
  check('ue_historical_proof_observations_check', sql`(outcome = 'verified_existing_settlement') = (audit_record_id IS NOT NULL)`),
  check('ue_historical_proof_observations_check1', sql`outcome <> 'verified_existing_settlement' OR decision_id IS NOT NULL`),
])
