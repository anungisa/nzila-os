import {pgTable,uuid,text,timestamp,unique,check} from 'drizzle-orm/pg-core'
import {sql} from 'drizzle-orm'
import {organizations} from '../schema-organizations'
import {governanceInstrumentVersions} from './governance-instrument-versions-schema'
export const retentionPrimaryDispositions=pgTable('ue_retention_primary_dispositions',{
 id:uuid('id').primaryKey().defaultRandom(),organizationId:uuid('organization_id').notNull().references(()=>organizations.id),
 planVersionId:uuid('plan_version_id').notNull().references(()=>governanceInstrumentVersions.id),planSha256:text('plan_sha256').notNull(),
 operationId:uuid('operation_id').notNull(),relationName:text('relation_name').notNull(),resourceId:uuid('resource_id').notNull(),dataClass:text('data_class').notNull(),
 beforeSha256:text('before_sha256').notNull(),afterSha256:text('after_sha256').notNull(),outcome:text('outcome').notNull(),changedColumns:text('changed_columns').array().notNull(),actorId:text('actor_id').notNull(),
 sourceRetentionAnchor:timestamp('source_retention_anchor',{withTimezone:true}),
 createdAt:timestamp('created_at',{withTimezone:true}).notNull().default(sql`transaction_timestamp()`),
},t=>[unique('ue_retention_primary_operation').on(t.organizationId,t.operationId,t.relationName,t.resourceId),
 check('ue_retention_primary_plan_hash',sql`${t.planSha256}~'^[a-f0-9]{64}$'`),check('ue_retention_primary_before_hash',sql`${t.beforeSha256}~'^[a-f0-9]{64}$'`),check('ue_retention_primary_after_hash',sql`${t.afterSha256}~'^[a-f0-9]{64}$'`),
 check('ue_retention_primary_relation',sql`${t.relationName} IN('organization_members','claims','grievances','documents','messages','knowledge_base')`),
 check('ue_retention_primary_outcome',sql`${t.outcome} IN('redacted','already_redacted','retained_protected','held','not_due','active')`),
])
