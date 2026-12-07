/**
 * Governed tenant exit programmes and their sealed export parts (platform 0129; UEQ-OPS-07). Reached only through
 * lib/tenant-exit/programme.ts; the storage guards decide every step.
 */
import { check, customType, foreignKey, index, integer, jsonb, pgTable, text, timestamp, unique, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from '../../../schema-organizations';
import { ueAuthorityApprovalRequests } from '../ml/authority-kernel';

const bytes = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

export const ueTenantExitProgrammes = pgTable('ue_tenant_exit_programmes', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  operationId: uuid('operation_id').notNull(),
  reason: varchar('reason', { length: 2000 }).notNull(),
  effectiveAt: timestamp('effective_at', { withTimezone: true }).notNull(),
  proposedBy: text('proposed_by').notNull(),
  approvalRequestId: uuid('approval_request_id').notNull(),
  phase: varchar('phase', { length: 20 }).notNull().default('proposed'),
  authorizedBy: text('authorized_by'),
  authorizedAt: timestamp('authorized_at', { withTimezone: true }),
  exportedBy: text('exported_by'),
  exportedAt: timestamp('exported_at', { withTimezone: true }),
  manifest: jsonb('manifest'),
  manifestSha256: varchar('manifest_sha256', { length: 64 }),
  contentSha256: varchar('content_sha256', { length: 64 }),
  exportParts: integer('export_parts'),
  deliveredBy: text('delivered_by'),
  deliveredAt: timestamp('delivered_at', { withTimezone: true }),
  recipient: varchar('recipient', { length: 500 }),
  receiptSha256: varchar('receipt_sha256', { length: 64 }),
  revokedBy: text('revoked_by'),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  revocation: jsonb('revocation'),
  dispositionState: varchar('disposition_state', { length: 20 }),
  heldBy: uuid('held_by').array(),
  cancelledBy: text('cancelled_by'),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  cancelReason: varchar('cancel_reason', { length: 2000 }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
}, (table) => [
  unique('ue_tenant_exit_programmes_operation_uq').on(table.organizationId, table.operationId),
  uniqueIndex('ue_tenant_exit_programmes_live_uq').on(table.organizationId).where(sql`phase NOT IN ('access_revoked', 'cancelled')`),
  check('ue_tenant_exit_programmes_phase_check', sql`${table.phase} IN ('proposed', 'authorized', 'exported', 'delivered', 'access_revoked', 'cancelled')`),
  check('ue_tenant_exit_programmes_reason_check', sql`length(btrim(${table.reason})) >= 10 AND isfinite(${table.effectiveAt})`),
  check('ue_tenant_exit_programmes_state_check', sql`(${table.authorizedAt} IS NULL) = (${table.authorizedBy} IS NULL)
    AND (${table.exportedAt} IS NULL) = (${table.exportedBy} IS NULL) AND (${table.exportedAt} IS NULL) = (${table.manifest} IS NULL)
    AND (${table.exportedAt} IS NULL) = (${table.manifestSha256} IS NULL) AND (${table.exportedAt} IS NULL) = (${table.contentSha256} IS NULL) AND (${table.exportedAt} IS NULL) = (${table.exportParts} IS NULL)
    AND (${table.deliveredAt} IS NULL) = (${table.deliveredBy} IS NULL) AND (${table.deliveredAt} IS NULL) = (${table.recipient} IS NULL) AND (${table.deliveredAt} IS NULL) = (${table.receiptSha256} IS NULL)
    AND (${table.revokedAt} IS NULL) = (${table.revokedBy} IS NULL) AND (${table.revokedAt} IS NULL) = (${table.revocation} IS NULL) AND (${table.revokedAt} IS NULL) = (${table.dispositionState} IS NULL)
    AND (${table.cancelledAt} IS NULL) = (${table.cancelledBy} IS NULL) AND (${table.cancelledAt} IS NULL) = (${table.cancelReason} IS NULL)
    AND (${table.phase} = 'cancelled') = (${table.cancelledAt} IS NOT NULL)
    AND (${table.phase} NOT IN ('authorized', 'exported', 'delivered', 'access_revoked') OR ${table.authorizedAt} IS NOT NULL)
    AND (${table.phase} NOT IN ('exported', 'delivered', 'access_revoked') OR ${table.exportedAt} IS NOT NULL)
    AND (${table.phase} NOT IN ('delivered', 'access_revoked') OR ${table.deliveredAt} IS NOT NULL)
    AND (${table.phase} = 'access_revoked') = (${table.revokedAt} IS NOT NULL)
    AND (${table.dispositionState} IS NULL OR ${table.dispositionState} IN ('authorized', 'held'))
    AND ((${table.dispositionState} = 'held') = (${table.heldBy} IS NOT NULL AND cardinality(${table.heldBy}) > 0))
    AND (${table.manifestSha256} IS NULL OR (${table.manifestSha256} ~ '^[0-9a-f]{64}$' AND ${table.contentSha256} ~ '^[0-9a-f]{64}$' AND ${table.exportParts} >= 1))
    AND (${table.receiptSha256} IS NULL OR ${table.receiptSha256} = ${table.contentSha256})
    AND (${table.cancelReason} IS NULL OR length(btrim(${table.cancelReason})) >= 10)`),
  foreignKey({ name: 'ue_tenant_exit_programmes_organization_id_fkey', columns: [table.organizationId], foreignColumns: [organizations.id] }),
  foreignKey({ name: 'ue_tenant_exit_programmes_approval_request_id_fkey', columns: [table.approvalRequestId], foreignColumns: [ueAuthorityApprovalRequests.id] }),
]);

export const ueTenantExitExportParts = pgTable('ue_tenant_exit_export_parts', {
  id: uuid('id').primaryKey().defaultRandom(),
  organizationId: uuid('organization_id').notNull(),
  programmeId: uuid('programme_id').notNull(),
  sequence: integer('sequence').notNull(),
  relation: varchar('relation', { length: 200 }).notNull(),
  rowCount: integer('row_count').notNull(),
  plaintextSha256: varchar('plaintext_sha256', { length: 64 }).notNull(),
  plaintextBytes: integer('plaintext_bytes').notNull(),
  nonce: varchar('nonce', { length: 24 }).notNull(),
  tag: varchar('tag', { length: 32 }).notNull(),
  ciphertext: bytes('ciphertext').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
}, (table) => [
  unique('ue_tenant_exit_export_parts_sequence_uq').on(table.programmeId, table.sequence),
  index('ue_tenant_exit_export_parts_org_idx').on(table.organizationId, table.programmeId),
  check('ue_tenant_exit_export_parts_shape_check', sql`${table.sequence} >= 1 AND ${table.rowCount} >= 0 AND length(btrim(${table.relation})) >= 3
    AND ${table.plaintextSha256} ~ '^[0-9a-f]{64}$' AND ${table.nonce} ~ '^[0-9a-f]{24}$' AND ${table.tag} ~ '^[0-9a-f]{32}$'
    AND ${table.plaintextBytes} BETWEEN 1 AND 1048576 AND octet_length(${table.ciphertext}) = ${table.plaintextBytes}`),
  foreignKey({ name: 'ue_tenant_exit_export_parts_organization_id_fkey', columns: [table.organizationId], foreignColumns: [organizations.id] }),
  foreignKey({ name: 'ue_tenant_exit_export_parts_programme_id_fkey', columns: [table.programmeId], foreignColumns: [ueTenantExitProgrammes.id] }),
]);

export type UeTenantExitProgramme = typeof ueTenantExitProgrammes.$inferSelect;
export type UeTenantExitExportPart = typeof ueTenantExitExportParts.$inferSelect;
