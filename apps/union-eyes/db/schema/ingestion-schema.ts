/**
 * Ingestion Schema
 *
 * Drizzle schema definitions for the ingestion hardening tables:
 * - ingestion_batches: tracks each import run
 * - ingestion_records: per-record status within a batch
 * - grievance_timeline_events: deduplicated timeline with content hashing
 *
 * @see Migration 0089_ingestion_hardening.sql
 */

import {
  pgTable,
  uuid,
  varchar,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  index,
  uniqueIndex,
  real,
  bigint,
  check,
  foreignKey,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from '../schema-organizations';
import { grievances } from './grievance-schema';

// ─── Ingestion Batches ────────────────────────────────────────────────────────

export const ingestionBatches = pgTable('ingestion_batches', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id')
    .notNull()
    .references(() => organizations.id),
  sourceSystem: varchar('source_system', { length: 100 }).notNull(),
  status: varchar('status', { length: 20 }).notNull().default('pending'),
  totalRecords: integer('total_records').notNull().default(0),
  processed: integer('processed').notNull().default(0),
  succeeded: integer('succeeded').notNull().default(0),
  failed: integer('failed').notNull().default(0),
  skipped: integer('skipped').notNull().default(0),
  errorSummary: jsonb('error_summary').default([]),
  startedAt: timestamp('started_at', { withTimezone: true }),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  createdBy: varchar('created_by', { length: 255 }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  metadata: jsonb('metadata').default({}),
}, (table) => [
  index('idx_ingestion_batches_org').on(table.organizationId),
  index('idx_ingestion_batches_status').on(table.status),
]);

// ─── Ingestion Records ───────────────────────────────────────────────────────

export const ingestionRecords = pgTable('ingestion_records', {
  id: uuid('id').primaryKey().defaultRandom(),
  batchId: uuid('batch_id')
    .notNull()
    .references(() => ingestionBatches.id, { onDelete: 'cascade' }),
  recordIndex: integer('record_index').notNull(),
  recordType: varchar('record_type', { length: 50 }).notNull(),
  externalId: varchar('external_id', { length: 255 }),
  status: varchar('status', { length: 20 }).notNull().default('pending'),
  resolvedId: uuid('entity_id'),
  errorMessage: text('error_message'),
  errorDetails: jsonb('error_details'),
  fingerprint: varchar('fingerprint', { length: 64 }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  processedAt: timestamp('processed_at', { withTimezone: true }),
}, (table) => [
  index('idx_ingestion_records_batch').on(table.batchId),
  index('idx_ingestion_records_status').on(table.status),
  index('idx_ingestion_records_ext_id').on(table.externalId),
]);

// ─── Grievance Timeline Events ───────────────────────────────────────────────

export const grievanceTimelineEvents = pgTable('grievance_timeline_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  grievanceId: uuid('grievance_id')
    .notNull()
    .references(() => grievances.id, { onDelete: 'cascade' }),
  organizationId: uuid('organization_id')
    .notNull()
    .references(() => organizations.id),
  eventType: varchar('event_type', { length: 100 }).notNull(),
  eventDate: timestamp('event_date', { withTimezone: true }).notNull(),
  actor: varchar('actor', { length: 255 }),
  description: text('description'),
  contentHash: varchar('content_hash', { length: 64 }).notNull(),
  sourceSystem: varchar('source_system', { length: 100 }),
  importBatchId: uuid('import_batch_id'),
  sequenceNumber: integer('sequence_number').notNull().default(0),
  metadata: jsonb('metadata').default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('idx_timeline_events_dedup').on(
    table.grievanceId,
    table.eventDate,
    table.eventType,
    table.contentHash,
  ),
  index('idx_timeline_events_grievance').on(table.grievanceId),
  index('idx_timeline_events_org').on(table.organizationId),
  index('idx_timeline_events_date').on(table.eventDate),
]);

// ─── Duplicate Groups ────────────────────────────────────────────────────────

export const duplicateGroups = pgTable('duplicate_groups', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id')
    .notNull()
    .references(() => organizations.id),
  groupType: varchar('group_type', { length: 30 }).notNull(), // 'case' | 'document' | 'timeline_event'
  status: varchar('status', { length: 20 }).notNull().default('pending'), // pending | confirmed | dismissed | merged
  autoScore: real('auto_score'),
  matchReasons: jsonb('match_reasons').notNull().default([]),
  reviewedBy: varchar('reviewed_by', { length: 255 }),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  metadata: jsonb('metadata').default({}),
}, (table) => [
  index('idx_duplicate_groups_org').on(table.organizationId),
  index('idx_duplicate_groups_status').on(table.status),
  index('idx_duplicate_groups_type').on(table.groupType),
]);

// ─── Duplicate Group Members ─────────────────────────────────────────────────

export const duplicateGroupMembers = pgTable('duplicate_group_members', {
  id: uuid('id').primaryKey().defaultRandom(),
  groupId: uuid('group_id')
    .notNull()
    .references(() => duplicateGroups.id, { onDelete: 'cascade' }),
  recordType: varchar('record_type', { length: 30 }).notNull(), // 'grievance' | 'document' | 'timeline_event'
  recordId: uuid('record_id').notNull(),
  similarityScore: real('similarity_score'),
  isAnchor: boolean('is_anchor').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('idx_dup_members_group').on(table.groupId),
  index('idx_dup_members_record').on(table.recordType, table.recordId),
  uniqueIndex('idx_dup_members_unique').on(table.groupId, table.recordType, table.recordId),
]);

// ─── Data Quality Warnings ──────────────────────────────────────────────────

export const dataQualityWarnings = pgTable('data_quality_warnings', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id')
    .notNull()
    .references(() => organizations.id),
  recordType: varchar('record_type', { length: 30 }).notNull(),
  recordId: uuid('record_id').notNull(),
  batchId: uuid('batch_id').references(() => ingestionBatches.id),
  severity: varchar('severity', { length: 10 }).notNull().default('warning'), // info | warning | error
  category: varchar('category', { length: 50 }).notNull(),
  fieldName: varchar('field_name', { length: 100 }),
  message: text('message').notNull(),
  resolved: boolean('resolved').notNull().default(false),
  resolvedBy: varchar('resolved_by', { length: 255 }),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index('idx_quality_warnings_org').on(table.organizationId),
  index('idx_quality_warnings_record').on(table.recordType, table.recordId),
  index('idx_quality_warnings_batch').on(table.batchId),
  index('idx_quality_warnings_resolved').on(table.resolved),
]);

// ─── Import provenance (platform 0091, RLS scoped 0064) ───────────────────────
// The migration is authoritative and also installs the guards that make these rows immutable once written or sealed.
// Reached only through lib/ingestion (batch-ingest.ts, source-manifest.ts, document-evidence.ts, post-import-verification.ts).

export const ueIngestionSourceManifests = pgTable('ue_ingestion_source_manifests', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  sourceSystem: varchar('source_system', { length: 100 }).notNull(),
  manifestDigest: varchar('manifest_digest', { length: 64 }).notNull(),
  expectedCaseIds: jsonb('expected_case_ids').notNull(),
  expectedCaseCount: integer('expected_case_count').notNull(),
  expectedDocumentCount: integer('expected_document_count').notNull(),
  declaredBy: text('declared_by').notNull(),
  declaredAt: timestamp('declared_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('ue_ingestion_source_manifests_org_id_idx').on(table.organizationId, table.id),
  uniqueIndex('ue_ingestion_source_manifests_digest_idx').on(table.organizationId, table.sourceSystem, table.manifestDigest),
  check('ue_ingestion_source_manifests_digest_check', sql`${table.manifestDigest} ~ '^[0-9a-f]{64}$'`),
  check('ue_ingestion_source_manifests_ids_check', sql`jsonb_typeof(${table.expectedCaseIds}) = 'array'`),
  check('ue_ingestion_source_manifests_count_check', sql`${table.expectedCaseCount} >= 0 AND ${table.expectedDocumentCount} >= 0 AND ${table.expectedCaseCount} = jsonb_array_length(${table.expectedCaseIds})`),
]);

export const ueIngestionBatchManifests = pgTable('ue_ingestion_batch_manifests', {
  batchId: uuid('batch_id').primaryKey(),
  organizationId: uuid('organization_id').notNull(),
  sourceSystem: varchar('source_system', { length: 100 }).notNull(),
  sourceManifestId: uuid('source_manifest_id'),
  predecessorBatchId: uuid('predecessor_batch_id'),
  recordCount: integer('record_count').notNull(),
  recordDigest: varchar('record_digest', { length: 64 }).notNull(),
  mappingDigest: varchar('mapping_digest', { length: 64 }).notNull(),
  succeeded: integer('succeeded'),
  failed: integer('failed'),
  skipped: integer('skipped'),
  outcome: varchar('outcome', { length: 20 }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  sealedAt: timestamp('sealed_at', { withTimezone: true }),
  // Platform 0124: the chain's kinds and the sealed per-record outcome digest.
  kind: varchar('kind', { length: 20 }).notNull().default('import'),
  subjectBatchId: uuid('subject_batch_id'),
  outcomeDigest: varchar('outcome_digest', { length: 64 }),
}, (table) => [
  uniqueIndex('ue_ingestion_batch_manifests_org_batch_idx').on(table.organizationId, table.batchId),
  uniqueIndex('ue_ingestion_batch_manifests_successor_idx').on(table.predecessorBatchId).where(sql`predecessor_batch_id IS NOT NULL`),
  uniqueIndex('ue_ingestion_batch_manifests_root_idx').on(table.organizationId, table.sourceSystem).where(sql`predecessor_batch_id IS NULL`),
  check('ue_ingestion_batch_manifests_digest_check', sql`${table.recordDigest} ~ '^[0-9a-f]{64}$' AND ${table.mappingDigest} ~ '^[0-9a-f]{64}$'`),
  check('ue_ingestion_batch_manifests_not_self_check', sql`${table.predecessorBatchId} IS NULL OR ${table.predecessorBatchId} <> ${table.batchId}`),
  check('ue_ingestion_batch_manifests_outcome_check', sql`${table.outcome} IS NULL OR ${table.outcome} IN ('completed', 'partial', 'failed')`),
  check('ue_ingestion_batch_manifests_sealed_check', sql`(${table.sealedAt} IS NULL AND ${table.outcome} IS NULL AND ${table.succeeded} IS NULL AND ${table.failed} IS NULL AND ${table.skipped} IS NULL)
    OR (${table.sealedAt} IS NOT NULL AND ${table.outcome} IS NOT NULL AND ${table.succeeded} >= 0 AND ${table.failed} >= 0 AND ${table.skipped} >= 0
        AND ${table.succeeded} + ${table.failed} + ${table.skipped} = ${table.recordCount})`),
  foreignKey({ name: 'ue_ingestion_batch_manifests_batch_fk', columns: [table.batchId], foreignColumns: [ingestionBatches.id] }),
  foreignKey({ name: 'ue_ingestion_batch_manifests_predecessor_fk', columns: [table.predecessorBatchId], foreignColumns: [table.batchId] }),
  foreignKey({ name: 'ue_ingestion_batch_manifests_source_fk', columns: [table.sourceManifestId], foreignColumns: [ueIngestionSourceManifests.id] }),
  uniqueIndex('ue_ingestion_batch_manifests_reversal_idx').on(table.subjectBatchId).where(sql`kind = 'reversal'`),
  check('ue_ingestion_batch_manifests_kind_check', sql`${table.kind} IN ('import', 'resume', 'replay', 'reversal') AND (${table.kind} = 'import') = (${table.subjectBatchId} IS NULL)
  AND (${table.subjectBatchId} IS NULL OR ${table.subjectBatchId} <> ${table.batchId})`),
  check('ue_ingestion_batch_manifests_outcome_digest_check', sql`${table.outcomeDigest} IS NULL OR (${table.outcomeDigest} ~ '^[0-9a-f]{64}$' AND ${table.sealedAt} IS NOT NULL)`),
  foreignKey({ name: 'ue_ingestion_batch_manifests_subject_fk', columns: [table.subjectBatchId], foreignColumns: [table.batchId] }),
]);

export const ueIngestionRecordProvenance = pgTable('ue_ingestion_record_provenance', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  batchId: uuid('batch_id').notNull(),
  grievanceId: uuid('grievance_id').notNull(),
  externalCaseId: varchar('external_case_id', { length: 255 }).notNull(),
  recordFingerprint: varchar('record_fingerprint', { length: 64 }).notNull(),
  sourceStatusRaw: varchar('source_status_raw', { length: 255 }).notNull(),
  sourcePriorityRaw: varchar('source_priority_raw', { length: 255 }),
  sourceStepRaw: varchar('source_step_raw', { length: 255 }),
  mappedStatus: varchar('mapped_status', { length: 20 }).notNull(),
  mappedPriority: varchar('mapped_priority', { length: 20 }).notNull(),
  mappedStep: varchar('mapped_step', { length: 20 }),
  observedAt: timestamp('observed_at', { withTimezone: true }).notNull(),
  /** The case's values before this import changed them (platform 0124); null when the import created the case. */
  priorState: jsonb('prior_state').$type<Record<string, unknown>>(),
}, (table) => [
  uniqueIndex('ue_ingestion_record_provenance_batch_case_idx').on(table.batchId, table.externalCaseId),
  index('ue_ingestion_record_provenance_case_idx').on(table.organizationId, table.grievanceId),
  check('ue_ingestion_record_provenance_fingerprint_check', sql`${table.recordFingerprint} ~ '^[0-9a-f]{64}$'`),
  check('ue_ingestion_record_provenance_prior_check', sql`${table.priorState} IS NULL OR jsonb_typeof(${table.priorState}) = 'object'`),
  foreignKey({ name: 'ue_ingestion_record_provenance_batch_fk', columns: [table.organizationId, table.batchId], foreignColumns: [ueIngestionBatchManifests.organizationId, ueIngestionBatchManifests.batchId] }),
]);

export const ueImportedDocumentEvidence = pgTable('ue_imported_document_evidence', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  documentId: uuid('document_id').notNull(),
  batchId: uuid('batch_id').notNull(),
  sourceDeclaredDigest: varchar('source_declared_digest', { length: 64 }),
  verificationState: varchar('verification_state', { length: 20 }).notNull().default('reference_only'),
  verifiedDigest: varchar('verified_digest', { length: 64 }),
  byteSize: bigint('byte_size', { mode: 'number' }),
  scanState: varchar('scan_state', { length: 20 }).notNull().default('not_scanned'),
  verifiedBy: text('verified_by'),
  verifiedAt: timestamp('verified_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('ue_imported_document_evidence_document_idx').on(table.documentId),
  index('ue_imported_document_evidence_org_idx').on(table.organizationId, table.verificationState),
  check('ue_imported_document_evidence_state_check', sql`${table.verificationState} IN ('reference_only', 'digest_verified', 'digest_mismatch')`),
  check('ue_imported_document_evidence_scan_check', sql`${table.scanState} IN ('not_scanned', 'clean', 'infected')`),
  check('ue_imported_document_evidence_digest_check', sql`(${table.sourceDeclaredDigest} IS NULL OR ${table.sourceDeclaredDigest} ~ '^[0-9a-f]{64}$')
    AND (${table.verifiedDigest} IS NULL OR ${table.verifiedDigest} ~ '^[0-9a-f]{64}$')`),
  check('ue_imported_document_evidence_verified_check', sql`(${table.verificationState} = 'reference_only' AND ${table.verifiedDigest} IS NULL AND ${table.verifiedAt} IS NULL AND ${table.byteSize} IS NULL)
    OR (${table.verificationState} = 'digest_verified' AND ${table.sourceDeclaredDigest} IS NOT NULL AND ${table.verifiedDigest} = ${table.sourceDeclaredDigest}
        AND ${table.byteSize} >= 0 AND ${table.verifiedAt} IS NOT NULL AND ${table.verifiedBy} IS NOT NULL)
    OR (${table.verificationState} = 'digest_mismatch' AND ${table.sourceDeclaredDigest} IS NOT NULL AND ${table.verifiedDigest} IS NOT NULL
        AND ${table.verifiedDigest} <> ${table.sourceDeclaredDigest} AND ${table.verifiedAt} IS NOT NULL AND ${table.verifiedBy} IS NOT NULL)`),
  foreignKey({ name: 'ue_imported_document_evidence_batch_fk', columns: [table.organizationId, table.batchId], foreignColumns: [ueIngestionBatchManifests.organizationId, ueIngestionBatchManifests.batchId] }),
]);

// ─── Imported person identity (platform 0098, RLS scoped 0071) ───────────────

export const ueIngestionPersonCrosswalk = pgTable('ue_ingestion_person_crosswalk', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  sourceSystem: varchar('source_system', { length: 100 }).notNull(),
  externalPersonId: varchar('external_person_id', { length: 255 }).notNull(),
  userId: varchar('user_id', { length: 255 }).notNull(),
  declaredBy: text('declared_by').notNull(),
  declaredAt: timestamp('declared_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('ue_ingestion_person_crosswalk_pair_idx').on(table.organizationId, table.sourceSystem, table.externalPersonId, table.userId),
  check('ue_ingestion_person_crosswalk_external_check', sql`length(btrim(${table.externalPersonId})) > 0`),
  check('ue_ingestion_person_crosswalk_user_check', sql`length(btrim(${table.userId})) > 0`),
]);

export const ueIngestionPersonResolutions = pgTable('ue_ingestion_person_resolutions', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  batchId: uuid('batch_id').notNull(),
  grievanceId: uuid('grievance_id').notNull(),
  externalCaseId: varchar('external_case_id', { length: 255 }).notNull(),
  personRole: varchar('person_role', { length: 20 }).notNull(),
  userId: varchar('user_id', { length: 255 }).notNull(),
  method: varchar('method', { length: 20 }).notNull(),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }).notNull().defaultNow(),
  /** A representative's present authority as the kernel showed it at import (platform 0124). The import confers none. */
  authorityBasis: varchar('authority_basis', { length: 20 }),
  /** The governed instrument of a current representative (platform 0127): a kernel-approved steward appointment or an executive-office mandate. */
  authorityKind: varchar('authority_kind', { length: 20 }),
  authorityRef: uuid('authority_ref'),
}, (table) => [
  uniqueIndex('ue_ingestion_person_resolutions_case_role_idx').on(table.batchId, table.externalCaseId, table.personRole),
  check('ue_ingestion_person_resolutions_role_check', sql`${table.personRole} IN ('member', 'representative')`),
  check('ue_ingestion_person_resolutions_method_check', sql`${table.method} IN ('directory', 'crosswalk')`),
  check('ue_ingestion_person_resolutions_authority_check', sql`(${table.personRole} = 'member' AND ${table.authorityBasis} IS NULL)
  OR (${table.personRole} = 'representative' AND (${table.authorityBasis} IS NULL OR ${table.authorityBasis} IN ('current_mandate', 'historical_only')))`),
  check('ue_ingestion_person_resolutions_authority_ref_check', sql`(${table.authorityKind} IS NULL) = (${table.authorityRef} IS NULL)
    AND (${table.authorityKind} IS NULL OR (${table.personRole} = 'representative' AND ${table.authorityBasis} = 'current_mandate'
      AND ${table.authorityKind} IN ('steward_appointment', 'office_mandate')))`),
  foreignKey({ name: 'ue_ingestion_person_resolutions_batch_fk', columns: [table.organizationId, table.batchId], foreignColumns: [ueIngestionBatchManifests.organizationId, ueIngestionBatchManifests.batchId] }),
]);

export const ueIngestionQuarantinedRecords = pgTable('ue_ingestion_quarantined_records', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  batchId: uuid('batch_id').notNull(),
  recordIndex: integer('record_index').notNull(),
  externalCaseId: varchar('external_case_id', { length: 255 }).notNull(),
  personRole: varchar('person_role', { length: 20 }).notNull(),
  reasonCode: varchar('reason_code', { length: 40 }).notNull(),
  recordFingerprint: varchar('record_fingerprint', { length: 64 }).notNull(),
  quarantinedAt: timestamp('quarantined_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('ue_ingestion_quarantined_records_record_idx').on(table.batchId, table.recordIndex, table.personRole),
  check('ue_ingestion_quarantined_records_role_check', sql`${table.personRole} IN ('member', 'representative')`),
  check('ue_ingestion_quarantined_records_reason_check', sql`${table.reasonCode} IN (
    'PERSON_UNRESOLVED', 'PERSON_AMBIGUOUS', 'PERSON_CONFLICT', 'NOT_A_REPRESENTATIVE', 'REPRESENTATIVE_UNGOVERNED')`),
  check('ue_ingestion_quarantined_records_fingerprint_check', sql`${table.recordFingerprint} ~ '^[0-9a-f]{64}$'`),
  foreignKey({ name: 'ue_ingestion_quarantined_records_batch_fk', columns: [table.organizationId, table.batchId], foreignColumns: [ueIngestionBatchManifests.organizationId, ueIngestionBatchManifests.batchId] }),
]);

// ─── Historical import accounting (platform 0124, RLS scoped 0087) ──────────

export const ueIngestionHistoricalArtefacts = pgTable('ue_ingestion_historical_artefacts', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  batchId: uuid('batch_id').notNull(),
  grievanceId: uuid('grievance_id').notNull(),
  externalCaseId: varchar('external_case_id', { length: 255 }).notNull(),
  family: varchar('family', { length: 30 }).notNull(),
  classification: varchar('classification', { length: 30 }).notNull(),
  sourceValue: jsonb('source_value').$type<Record<string, unknown>>().notNull(),
  sourceDigest: varchar('source_digest', { length: 64 }).notNull(),
  sourceOccurredAt: timestamp('source_occurred_at', { withTimezone: true }),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('ue_ingestion_historical_artefacts_element_idx').on(table.organizationId, table.grievanceId, table.family, table.sourceDigest),
  index('ue_ingestion_historical_artefacts_case_idx').on(table.organizationId, table.grievanceId),
  check('ue_ingestion_historical_artefacts_family_check', sql`${table.family} IN (
    'deadline', 'decision', 'consent', 'signature', 'authority_instrument', 'confidentiality_label', 'source_field')`),
  check('ue_ingestion_historical_artefacts_classification_check', sql`${table.classification} IN ('documentary', 'governed_transformation')
    AND (${table.classification} = 'governed_transformation') = (${table.family} = 'confidentiality_label')`),
  check('ue_ingestion_historical_artefacts_dated_check', sql`${table.family} IN ('confidentiality_label', 'source_field') OR ${table.sourceOccurredAt} IS NOT NULL`),
  check('ue_ingestion_historical_artefacts_value_check', sql`jsonb_typeof(${table.sourceValue}) = 'object' AND octet_length(${table.sourceValue}::text) <= 16384`),
  check('ue_ingestion_historical_artefacts_digest_check', sql`${table.sourceDigest} ~ '^[0-9a-f]{64}$'`),
  foreignKey({ name: 'ue_ingestion_historical_artefacts_batch_fk', columns: [table.organizationId, table.batchId], foreignColumns: [ueIngestionBatchManifests.organizationId, ueIngestionBatchManifests.batchId] }),
]);

export const ueIngestionReconciliationItems = pgTable('ue_ingestion_reconciliation_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  batchId: uuid('batch_id').notNull(),
  recordIndex: integer('record_index').notNull(),
  externalCaseId: varchar('external_case_id', { length: 255 }).notNull(),
  reasonCode: varchar('reason_code', { length: 40 }).notNull(),
  detail: jsonb('detail').$type<Record<string, unknown>>().notNull(),
  /** The source record, encrypted by lib/encryption (EncryptionService.encryptToString). */
  sourceCiphertext: text('source_ciphertext').notNull(),
  recordFingerprint: varchar('record_fingerprint', { length: 64 }).notNull(),
  state: varchar('state', { length: 20 }).notNull().default('open'),
  decision: varchar('decision', { length: 20 }),
  decisionMapping: jsonb('decision_mapping').$type<Record<string, unknown>>(),
  decisionReason: text('decision_reason'),
  decidedBy: text('decided_by'),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  operationId: uuid('operation_id'),
  receiptDigest: varchar('receipt_digest', { length: 64 }),
  replayBatchId: uuid('replay_batch_id'),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  /** Retention (platform 0126): once resolved for 180 days, an administrator may expire the source; the ciphertext becomes a marker. */
  sourceExpiredAt: timestamp('source_expired_at', { withTimezone: true }),
  sourceExpiredBy: text('source_expired_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex('ue_ingestion_reconciliation_items_record_idx').on(table.batchId, table.recordIndex),
  uniqueIndex('ue_ingestion_reconciliation_items_operation_idx').on(table.organizationId, table.operationId).where(sql`operation_id IS NOT NULL`),
  index('ue_ingestion_reconciliation_items_open_idx').on(table.organizationId, table.state, table.createdAt),
  check('ue_ingestion_reconciliation_items_reason_check', sql`${table.reasonCode} IN (
    'PERSON_UNRESOLVED', 'PERSON_AMBIGUOUS', 'PERSON_CONFLICT', 'NOT_A_REPRESENTATIVE', 'REPRESENTATIVE_UNGOVERNED',
    'UNSUPPORTED_FIELD', 'UNSUPPORTED_ARTEFACT', 'ARTEFACT_UNDATED', 'CONFIDENTIALITY_UNMAPPED', 'REIMPORT_CONFLICT')`),
  check('ue_ingestion_reconciliation_items_payload_check', sql`jsonb_typeof(${table.detail}) = 'object' AND octet_length(${table.sourceCiphertext}) BETWEEN 16 AND 2097152`),
  check('ue_ingestion_reconciliation_items_fingerprint_check', sql`${table.recordFingerprint} ~ '^[0-9a-f]{64}$'`),
  check('ue_ingestion_reconciliation_items_expiry_check', sql`(${table.sourceExpiredAt} IS NULL) = (${table.sourceExpiredBy} IS NULL)
    AND (${table.sourceExpiredAt} IS NULL) = (${table.sourceCiphertext} <> 'expired:retention-v1')
    AND (${table.sourceExpiredAt} IS NULL OR ${table.state} = 'resolved')`),
  check('ue_ingestion_reconciliation_items_state_check', sql`(${table.state} = 'open' AND ${table.decision} IS NULL AND ${table.decisionMapping} IS NULL AND ${table.decisionReason} IS NULL AND ${table.decidedBy} IS NULL
      AND ${table.decidedAt} IS NULL AND ${table.operationId} IS NULL AND ${table.receiptDigest} IS NULL AND ${table.replayBatchId} IS NULL AND ${table.resolvedAt} IS NULL)
    OR (${table.state} IN ('decided', 'resolved') AND ${table.decision} IN ('replay', 'keep_platform', 'reject')
      AND length(btrim(${table.decisionReason})) >= 3 AND length(btrim(${table.decisionReason})) <= 2000 AND ${table.decidedBy} IS NOT NULL AND ${table.decidedAt} IS NOT NULL
      AND ${table.operationId} IS NOT NULL AND ${table.receiptDigest} ~ '^[0-9a-f]{64}$'
      AND (${table.decision} <> 'keep_platform' OR ${table.reasonCode} = 'REIMPORT_CONFLICT')
      AND (${table.decisionMapping} IS NULL OR jsonb_typeof(${table.decisionMapping}) = 'object')
      AND (${table.state} = 'resolved') = (${table.resolvedAt} IS NOT NULL)
      AND (${table.state} = 'decided') = (${table.decision} = 'replay' AND ${table.replayBatchId} IS NULL)
      AND (${table.replayBatchId} IS NULL OR ${table.decision} = 'replay'))`),
  foreignKey({ name: 'ue_ingestion_reconciliation_items_batch_fk', columns: [table.organizationId, table.batchId], foreignColumns: [ueIngestionBatchManifests.organizationId, ueIngestionBatchManifests.batchId] }),
  foreignKey({ name: 'ue_ingestion_reconciliation_items_replay_fk', columns: [table.organizationId, table.replayBatchId], foreignColumns: [ueIngestionBatchManifests.organizationId, ueIngestionBatchManifests.batchId] }),
]);

// ─── Type Exports ────────────────────────────────────────────────────────────

export type IngestionBatch = typeof ingestionBatches.$inferSelect;
export type NewIngestionBatch = typeof ingestionBatches.$inferInsert;
export type IngestionRecord = typeof ingestionRecords.$inferSelect;
export type NewIngestionRecord = typeof ingestionRecords.$inferInsert;
export type GrievanceTimelineEvent = typeof grievanceTimelineEvents.$inferSelect;
export type NewGrievanceTimelineEvent = typeof grievanceTimelineEvents.$inferInsert;
export type DuplicateGroup = typeof duplicateGroups.$inferSelect;
export type NewDuplicateGroup = typeof duplicateGroups.$inferInsert;
export type DuplicateGroupMember = typeof duplicateGroupMembers.$inferSelect;
export type NewDuplicateGroupMember = typeof duplicateGroupMembers.$inferInsert;
export type DataQualityWarning = typeof dataQualityWarnings.$inferSelect;
export type NewDataQualityWarning = typeof dataQualityWarnings.$inferInsert;
