import {pgTable,uuid,text,bigint,timestamp,jsonb,uniqueIndex} from 'drizzle-orm/pg-core'
import {organizations} from './organizations-schema'
import {documentIntakes,documents,documentVersions} from './documents-schema'
/** Only positively observed new-upload identities. No automatic historical backfill. */
export const documentCopyCustody=pgTable('ue_document_copy_custody',{
 id:uuid('id').primaryKey().defaultRandom(),organizationId:uuid('organization_id').notNull().references(()=>organizations.id),
 intakeId:uuid('intake_id').notNull().references(()=>documentIntakes.id),principalUserId:text('principal_user_id').notNull(),
 receipt:jsonb('receipt').notNull(),contentHash:text('content_hash').notNull(),sizeBytes:bigint('size_bytes',{mode:'number'}).notNull(),
 createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
},t=>[uniqueIndex('ue_document_copy_custody_intake_uq').on(t.intakeId)])
export const documentCopyBindings=pgTable('ue_document_copy_bindings',{
 custodyId:uuid('custody_id').primaryKey().references(()=>documentCopyCustody.id),organizationId:uuid('organization_id').notNull().references(()=>organizations.id),
 documentId:uuid('document_id').notNull().references(()=>documents.id),versionId:uuid('version_id').notNull().references(()=>documentVersions.id),
 intakeId:uuid('intake_id').notNull().references(()=>documentIntakes.id),principalUserId:text('principal_user_id').notNull(),
 createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
},t=>[uniqueIndex('ue_document_copy_binding_version_uq').on(t.versionId),uniqueIndex('ue_document_copy_binding_intake_uq').on(t.intakeId)])
