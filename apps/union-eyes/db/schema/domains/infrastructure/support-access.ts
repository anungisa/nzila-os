import { check, foreignKey, index, integer, smallint, pgTable, text, timestamp, unique, uuid, varchar } from 'drizzle-orm/pg-core';
import { ueOperationalIncidents } from './operational-controls';
import { sql } from 'drizzle-orm';

/**
 * Support (break-glass) access to one organization, platform migration 0100, row security scoped 0073.
 *
 * An administrator of the organization asks for a named platform staff member (the grantee); a second administrator,
 * neither the requester nor the grantee, decides; an approved grant lasts a bounded number of minutes and ends by itself
 * at expires_at, or earlier when revoked. A row is never deleted: the
 * request, the decision, the expiry and the revocation stay on record, each step with its own audit record.
 */
export const ueSupportAccessGrants = pgTable('ue_support_access_grants', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  granteeUserId: text('grantee_user_id').notNull(),
  requestedBy: text('requested_by').notNull(),
  reason: varchar('reason', { length: 1000 }).notNull(),
  scope: varchar('scope', { length: 20 }).notNull().default('read'),
  purpose: varchar('purpose', { length: 40 }).notNull().default('legacy_unspecified'),
  // Server-only0115 provenance. Retained requests/approvals stay NULL and are never promoted implicitly.
  authorityProtocolVersion: smallint('authority_protocol_version'),
  durationMinutes: integer('duration_minutes').notNull(),
  status: varchar('status', { length: 20 }).notNull().default('requested'),
  decidedBy: text('decided_by'),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  decisionNote: varchar('decision_note', { length: 1000 }),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  revokedBy: text('revoked_by'),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  orgIdx: index('ue_support_access_grants_org_idx').on(table.organizationId, table.status),
  granteeIdx: index('ue_support_access_grants_grantee_idx').on(table.organizationId, table.granteeUserId, table.status),
  statusCheck: check('ue_support_access_grants_status_check', sql`${table.status} IN ('requested', 'approved', 'denied', 'revoked')`),
  protocolCheck: check('ue_support_access_authority_protocol', sql`${table.authorityProtocolVersion} IS NULL OR ${table.authorityProtocolVersion}=1`),
  purposeCheck: check('ue_support_access_purpose', sql`${table.purpose} IN ('legacy_unspecified','operational_diagnostics')`),
  scopeCheck: check('ue_support_access_grants_scope_check', sql`${table.scope} IN ('read')`),
  durationCheck: check('ue_support_access_grants_duration_check', sql`${table.durationMinutes} BETWEEN 1 AND 240`),
  granteeNotRequester: check('ue_support_access_grants_grantee_not_requester', sql`${table.granteeUserId} <> ${table.requestedBy}`),
  approverDistinct: check('ue_support_access_grants_approver_distinct', sql`${table.decidedBy} IS NULL OR (${table.decidedBy} <> ${table.requestedBy} AND ${table.decidedBy} <> ${table.granteeUserId})`),
  decisionRecorded: check('ue_support_access_grants_decision_recorded', sql`${table.status} = 'requested' OR (${table.decidedBy} IS NOT NULL AND ${table.decidedAt} IS NOT NULL)`),
  approvalExpires: check('ue_support_access_grants_approval_expires', sql`${table.status} NOT IN ('approved', 'revoked') OR ${table.expiresAt} IS NOT NULL`),
}));

export type UeSupportAccessGrant = typeof ueSupportAccessGrants.$inferSelect;

/**
 * Emergency break-glass declarations (OPS-02, platform 0125, row security scoped 0088). Each marks one ordinary support grant,
 * still pending, of the operational-diagnostics purpose and at most 60 minutes, with the organization's live high or critical
 * operational incident and a justification. Its post-event review is due seven days later, made once after the access has ended
 * by an administrator who neither requested, received nor approved it. The storage guard enforces all of it; rows are retained.
 */
export const ueSupportEmergencyAccess = pgTable('ue_support_emergency_access', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  grantId: uuid('grant_id').notNull(),
  incidentId: uuid('incident_id').notNull(),
  justification: varchar('justification', { length: 2000 }).notNull(),
  declaredBy: text('declared_by').notNull(),
  declaredAt: timestamp('declared_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  reviewDueAt: timestamp('review_due_at', { withTimezone: true }).notNull(),
  reviewedBy: text('reviewed_by'),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  reviewOutcome: varchar('review_outcome', { length: 20 }),
  reviewNote: varchar('review_note', { length: 2000 }),
}, (table) => [
  unique('ue_support_emergency_access_grant_key').on(table.grantId),
  index('ue_support_emergency_access_review_idx').on(table.organizationId, table.reviewDueAt).where(sql`reviewed_at IS NULL`),
  check('ue_support_emergency_access_justification_check', sql`length(btrim(${table.justification})) >= 20`),
  check('ue_support_emergency_access_review_check', sql`(${table.reviewedBy} IS NULL AND ${table.reviewedAt} IS NULL AND ${table.reviewOutcome} IS NULL AND ${table.reviewNote} IS NULL)
    OR (${table.reviewedBy} IS NOT NULL AND ${table.reviewedAt} IS NOT NULL AND ${table.reviewOutcome} IN ('appropriate', 'inappropriate', 'inconclusive')
      AND length(btrim(${table.reviewNote})) >= 10)`),
  check('ue_support_emergency_access_due_check', sql`${table.reviewDueAt} > ${table.declaredAt}`),
  foreignKey({ name: 'ue_support_emergency_access_grant_fk', columns: [table.grantId], foreignColumns: [ueSupportAccessGrants.id] }),
  foreignKey({ name: 'ue_support_emergency_access_incident_fk', columns: [table.incidentId], foreignColumns: [ueOperationalIncidents.id] }),
]);

export type UeSupportEmergencyAccess = typeof ueSupportEmergencyAccess.$inferSelect;
