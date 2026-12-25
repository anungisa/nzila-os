import { check, foreignKey, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'
import { organizations } from '../schema-organizations'
import { ueOperationalIncidents } from './domains/infrastructure/operational-controls'
import { uePrivacyIncidentNotices } from './domains/infrastructure/retention'
export const privacyNoticeDeliveries = pgTable('ue_privacy_notice_deliveries', {
 noticeId:uuid('notice_id').primaryKey(),organizationId:uuid('organization_id').notNull(),incidentId:uuid('incident_id').notNull(),
 assessmentVersionId:uuid('assessment_version_id').notNull(),planVersionId:uuid('plan_version_id').notNull(),planSha256:text('plan_sha256').notNull(),
 providerId:text('provider_id').notNull(),recipientId:text('recipient_id').notNull(),contentDigest:text('content_digest').notNull(),payloadCiphertext:text('payload_ciphertext').notNull(),queuedBy:text('queued_by').notNull(),
 payloadExpiredAt:timestamp('payload_expired_at',{withTimezone:true}),payloadExpiredBy:text('payload_expired_by'),
 status:text('status').notNull().default('pending'),attempts:integer('attempts').notNull().default(0),attemptBudget:integer('attempt_budget').notNull(),leaseId:uuid('lease_id'),leaseExpiresAt:timestamp('lease_expires_at',{withTimezone:true}),providerReceipt:jsonb('provider_receipt'),failureCode:text('failure_code'),
 createdAt:timestamp('created_at',{withTimezone:true}).notNull().default(sql`clock_timestamp()`),updatedAt:timestamp('updated_at',{withTimezone:true}).notNull().default(sql`clock_timestamp()`),
},t=>[
 foreignKey({name:'ue_privacy_notice_deliveries_notice_id_fkey',columns:[t.noticeId],foreignColumns:[uePrivacyIncidentNotices.id]}),
 foreignKey({name:'ue_privacy_notice_deliveries_organization_id_fkey',columns:[t.organizationId],foreignColumns:[organizations.id]}),
 foreignKey({name:'ue_privacy_notice_deliveries_incident_id_fkey',columns:[t.incidentId],foreignColumns:[ueOperationalIncidents.id]}),
 check('ue_privacy_delivery_plan_digest',sql`${t.planSha256}~'^[a-f0-9]{64}$'`),check('ue_privacy_delivery_content_digest',sql`${t.contentDigest}~'^[a-f0-9]{64}$'`),check('ue_privacy_delivery_ciphertext',sql`length(${t.payloadCiphertext}) BETWEEN 20 AND 100000`),
 check('ue_privacy_delivery_state',sql`${t.status} IN('pending','processing','verified','failed','revoked')`),check('ue_privacy_delivery_budget',sql`${t.attemptBudget} BETWEEN 1 AND 12`),check('ue_privacy_delivery_attempts',sql`${t.attempts} BETWEEN 0 AND ${t.attemptBudget}`),
 check('ue_privacy_delivery_payload_expiry',sql`(${t.payloadExpiredAt} IS NULL)=(${t.payloadExpiredBy} IS NULL) AND (${t.payloadExpiredAt} IS NULL OR (${t.status}='verified' AND ${t.payloadCiphertext}='expired:privacy-notice-v1'))`),
 check('ue_privacy_delivery_lease',sql`(${t.status}='processing')=(${t.leaseId} IS NOT NULL AND ${t.leaseExpiresAt} IS NOT NULL) AND (${t.leaseId} IS NULL)=(${t.leaseExpiresAt} IS NULL)`),check('ue_privacy_delivery_receipt',sql`(${t.status}='verified')=(${t.providerReceipt} IS NOT NULL)`),
])
