import { sql } from 'drizzle-orm'
import { check, foreignKey, integer, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core'

import { organizations } from '../schema-organizations'
import { governanceInstrumentVersions } from './governance-instrument-versions-schema'

/** The closed publication source is the sole writer. There is no runtime table API. */
export const branchReportingSnapshots = pgTable('ue_branch_reporting_snapshots', {
 organizationId: uuid('organization_id').primaryKey(),
 id: uuid('id').notNull().defaultRandom(),
 policyVersionId: uuid('policy_version_id').notNull(),
 policyContentSha256: text('policy_content_sha256').notNull(),
 publisherUserId: text('publisher_user_id').notNull(),
 publicationMonth: text('publication_month').notNull(),
 activeCount: integer('active_count').notNull(),
 resolvedCount: integer('resolved_count').notNull(),
 sourceSha256: text('source_sha256').notNull(),
 publishedAt: timestamp('published_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
}, t => [
 foreignKey({name:'ue_branch_reporting_snapshots_organization_id_fkey',columns:[t.organizationId],foreignColumns:[organizations.id]}),
 foreignKey({name:'ue_branch_reporting_snapshots_policy_version_id_fkey',columns:[t.policyVersionId],foreignColumns:[governanceInstrumentVersions.id]}),
 unique('ue_branch_reporting_snapshots_id_key').on(t.id),
 check('ue_branch_reporting_snapshots_policy_content_sha256_check', sql`${t.policyContentSha256}~'^[0-9a-f]{64}$'`),
 check('ue_branch_reporting_snapshots_publication_month_check', sql`${t.publicationMonth}~'^20[0-9]{2}-(0[1-9]|1[0-2])$'`),
 check('ue_branch_reporting_snapshots_active_count_check', sql`${t.activeCount}=0 OR ${t.activeCount}>=20`),
 check('ue_branch_reporting_snapshots_resolved_count_check', sql`${t.resolvedCount}=0 OR ${t.resolvedCount}>=20`),
 check('ue_branch_reporting_snapshots_source_sha256_check', sql`${t.sourceSha256}~'^[0-9a-f]{64}$'`),
 check('ue_branch_reporting_snapshots_published_at_check', sql`isfinite(${t.publishedAt})`),
])
