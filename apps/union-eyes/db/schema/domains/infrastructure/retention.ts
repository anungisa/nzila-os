/**
 * Governed retention, legal holds and privacy notification (platform 0128; UEQ-AFP-10). Reached only through lib/retention and
 * lib/operations/privacy-notices; the storage guards decide every transition.
 */
import { check, foreignKey, index, integer, pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from '../../../schema-organizations';
import { ueOperationalIncidents } from './operational-controls';

export const ueLegalHolds = pgTable('ue_legal_holds', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  dataClasses: text('data_classes').array().notNull(),
  resourceIds: uuid('resource_ids').array(),
  reason: varchar('reason', { length: 2000 }).notNull(),
  legalAuthority: varchar('legal_authority', { length: 500 }).notNull(),
  placedBy: text('placed_by').notNull(),
  placedAt: timestamp('placed_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  releasedBy: text('released_by'),
  releasedAt: timestamp('released_at', { withTimezone: true }),
  releaseReason: varchar('release_reason', { length: 2000 }),
}, (table) => [
  index('ue_legal_holds_live_idx').on(table.organizationId).where(sql`released_at IS NULL`),
  check('ue_legal_holds_classes_check', sql`cardinality(${table.dataClasses}) BETWEEN 1 AND 20 AND array_position(${table.dataClasses}, NULL) IS NULL`),
  check('ue_legal_holds_reason_check', sql`length(btrim(${table.reason})) >= 10 AND length(btrim(${table.legalAuthority})) >= 3`),
  check('ue_legal_holds_release_check', sql`(${table.releasedAt} IS NULL) = (${table.releasedBy} IS NULL) AND (${table.releasedAt} IS NULL) = (${table.releaseReason} IS NULL)
    AND (${table.releaseReason} IS NULL OR length(btrim(${table.releaseReason})) >= 10)`),
  foreignKey({ name: 'ue_legal_holds_organization_id_fkey', columns: [table.organizationId], foreignColumns: [organizations.id] }),
]);

export const ueRetentionDispositions = pgTable('ue_retention_dispositions', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  dataClass: varchar('data_class', { length: 60 }).notNull(),
  policySource: varchar('policy_source', { length: 40 }).notNull(),
  retainDays: integer('retain_days').notNull(),
  eligible: integer('eligible').notNull(),
  disposed: integer('disposed').notNull(),
  held: integer('held').notNull(),
  runBy: text('run_by').notNull(),
  runAt: timestamp('run_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
}, (table) => [
  index('ue_retention_dispositions_org_idx').on(table.organizationId, table.runAt),
  check('ue_retention_dispositions_counts_check', sql`${table.retainDays} >= 1 AND ${table.eligible} >= 0 AND ${table.disposed} >= 0 AND ${table.held} >= 0 AND ${table.disposed} <= ${table.eligible}`),
  foreignKey({ name: 'ue_retention_dispositions_organization_id_fkey', columns: [table.organizationId], foreignColumns: [organizations.id] }),
]);

export const uePrivacyIncidentNotices = pgTable('ue_privacy_incident_notices', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  incidentId: uuid('incident_id').notNull(),
  // Immutable notice provenance. Null historical rows do not satisfy a newly adopted assessment.
  assessmentVersionId: uuid('assessment_version_id'),
  recipientKind: varchar('recipient_kind', { length: 30 }).notNull(),
  recipientScope: varchar('recipient_scope', { length: 500 }).notNull(),
  contentDigest: varchar('content_digest', { length: 64 }).notNull(),
  preparedBy: text('prepared_by').notNull(),
  preparedAt: timestamp('prepared_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  approvedBy: text('approved_by'),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  deliveredBy: text('delivered_by'),
  deliveredAt: timestamp('delivered_at', { withTimezone: true }),
  deliveryMethod: varchar('delivery_method', { length: 100 }),
  deliveryEvidence: varchar('delivery_evidence', { length: 2000 }),
  failedAt: timestamp('failed_at', { withTimezone: true }),
  failureReason: varchar('failure_reason', { length: 2000 }),
  acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
  acknowledgmentEvidence: varchar('acknowledgment_evidence', { length: 2000 }),
}, (table) => [
  index('ue_privacy_incident_notices_incident_idx').on(table.organizationId, table.incidentId),
  check('ue_privacy_incident_notices_kind_check', sql`${table.recipientKind} IN ('supervisory_authority', 'affected_individuals', 'other_organization')`),
  check('ue_privacy_incident_notices_scope_check', sql`length(btrim(${table.recipientScope})) >= 3 AND ${table.contentDigest} ~ '^[0-9a-f]{64}$'`),
  check('ue_privacy_incident_notices_state_check', sql`(${table.approvedAt} IS NULL) = (${table.approvedBy} IS NULL)
    AND (${table.deliveredAt} IS NULL) = (${table.deliveredBy} IS NULL) AND (${table.deliveredAt} IS NULL) = (${table.deliveryMethod} IS NULL) AND (${table.deliveredAt} IS NULL) = (${table.deliveryEvidence} IS NULL)
    AND (${table.failedAt} IS NULL) = (${table.failureReason} IS NULL)
    AND (${table.deliveredAt} IS NULL OR ${table.approvedAt} IS NOT NULL) AND (${table.deliveredAt} IS NULL OR ${table.failedAt} IS NULL)
    AND (${table.acknowledgedAt} IS NULL) = (${table.acknowledgmentEvidence} IS NULL) AND (${table.acknowledgedAt} IS NULL OR ${table.deliveredAt} IS NOT NULL)
    AND (${table.approvedBy} IS NULL OR ${table.approvedBy} <> ${table.preparedBy})
    AND (${table.deliveryEvidence} IS NULL OR length(btrim(${table.deliveryEvidence})) >= 10)
    AND (${table.failureReason} IS NULL OR length(btrim(${table.failureReason})) >= 10)`),
  foreignKey({ name: 'ue_privacy_incident_notices_organization_id_fkey', columns: [table.organizationId], foreignColumns: [organizations.id] }),
  foreignKey({ name: 'ue_privacy_incident_notices_incident_id_fkey', columns: [table.incidentId], foreignColumns: [ueOperationalIncidents.id] }),
]);

export type UeLegalHold = typeof ueLegalHolds.$inferSelect;
export type UeRetentionDisposition = typeof ueRetentionDispositions.$inferSelect;
export type UePrivacyIncidentNotice = typeof uePrivacyIncidentNotices.$inferSelect;
