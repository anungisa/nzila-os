/** Exact current declarations for prospective B0142 companion tables.
 * Foreign keys reference the actual existing 0129 source declaration.
 */
import { ueTenantExitProgrammes } from './domains/infrastructure/tenant-exit-programmes'
import { sql } from 'drizzle-orm'
import { pgTable,uuid,text,jsonb,timestamp,unique,check } from 'drizzle-orm/pg-core'
export const exitLifecycleEvents=pgTable('ue_tenant_exit_lifecycle_events',{
 id:uuid('id').primaryKey(),organizationId:uuid('organization_id').notNull(),programmeId:uuid('programme_id').notNull().references(()=>ueTenantExitProgrammes.id),operationId:uuid('operation_id').notNull(),
 eventType:text('event_type').notNull(),actorUserId:text('actor_user_id').notNull(),payload:jsonb('payload').notNull(),createdAt:timestamp('created_at',{withTimezone:true}).notNull().default(sql`clock_timestamp()`),
},table=>[
 unique('ue_exit_lifecycle_operation_event_uq').on(table.organizationId,table.programmeId,table.operationId,table.eventType),
 check('ue_tenant_exit_lifecycle_events_event_type_check',sql`${table.eventType} IN('capture_checkpoint','transfer_upload_checkpoint','transfer_prepared','transfer_verified','transfer_refused','termination_started','termination_verified','custody_accepted','closure_verified')`),
 check('ue_tenant_exit_lifecycle_events_payload_check',sql`jsonb_typeof(${table.payload})='object' AND octet_length(${table.payload}::text)<=1048576`),
])
export const exitSourceFreezes=pgTable('ue_tenant_exit_source_freezes',{
 organizationId:uuid('organization_id').primaryKey(),programmeId:uuid('programme_id').notNull().references(()=>ueTenantExitProgrammes.id),classificationId:uuid('classification_id').notNull(),classificationSha256:text('classification_sha256').notNull(),
 relations:text('relations').array().notNull(),createdAt:timestamp('created_at',{withTimezone:true}).notNull().default(sql`clock_timestamp()`),
})
export const exitClosureCapabilities=pgTable('ue_tenant_exit_closure_capabilities',{
 id:uuid('id').primaryKey(),organizationId:uuid('organization_id').notNull(),programmeId:uuid('programme_id').notNull().references(()=>ueTenantExitProgrammes.id),operationId:uuid('operation_id').notNull(),actorUserId:text('actor_user_id').notNull(),
 nonceSha256:text('nonce_sha256').notNull(),mintXid:text('mint_xid').notNull(),expiresAt:timestamp('expires_at',{withTimezone:true}).notNull(),closureVersionId:uuid('closure_version_id').notNull(),closureSha256:text('closure_sha256').notNull(),
 outcome:jsonb('outcome'),consumedAt:timestamp('consumed_at',{withTimezone:true}),
},table=>[unique('ue_exit_closure_operation_uq').on(table.organizationId,table.programmeId,table.operationId)])
export const EXIT_LIFECYCLE_DECLARATIONS=[exitLifecycleEvents,exitSourceFreezes,exitClosureCapabilities] as const
export const EXIT_LIFECYCLE_FOREIGN_KEYS=EXIT_LIFECYCLE_DECLARATIONS.map(table=>({table,columns:['programme_id'],referencedTable:'ue_tenant_exit_programmes',referencedColumns:['id']}))
