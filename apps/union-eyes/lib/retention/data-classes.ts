/**
 * The data-class inventory retention is decided over (AFP-10). Each class names where its records live, who owns them, and
 * which disposition the product can actually carry out today. A class whose disposition is `none` is retained in full: a legal
 * hold can still name it (so a later disposal, such as a tenant exit, is refused while it holds), but no retention run touches it.
 *
 * Disposition kinds, kept distinct:
 *   expire   the protected content is replaced by a fixed marker in primary storage; its digest, receipt and the record of who
 *            expired it remain. Not physical deletion and not cryptographic erasure: database backups, point-in-time recovery
 *            media and any export already taken keep the earlier bytes until they age out under the backup retention.
 *   none     no disposition is implemented; the class is kept.
 * No class is cryptographically erased today: the platform PII encryption keys are not per-record, so replacing ciphertext does
 * not make the copies in backups unreadable.
 */
export type DispositionKind = 'expire' | 'none'

export interface DataClass {
  id: string
  description: string
  owner: 'organization'
  /** Primary storage, then every other place a copy is known to exist. */
  locations: readonly string[]
  disposition: DispositionKind
  /** The product floor, in days after `trigger`: no adopted policy may shorten it (the storage guard enforces the same floor). */
  floorDays: number | null
  trigger: string | null
}

const BACKUP_COPIES = 'database backups and point-in-time recovery (Azure Database for PostgreSQL), until they age out'

export const DATA_CLASSES: readonly DataClass[] = [
  {
    id: 'import_held_source', description: 'Source record of a held historical import item (encrypted)', owner: 'organization',
    locations: ['public.ue_ingestion_reconciliation_items.source_ciphertext', BACKUP_COPIES], disposition: 'expire', floorDays: 180, trigger: 'item resolved',
  },
  {
    id: 'inbound_payload', description: 'Original payload of a signed inbound integration delivery', owner: 'organization',
    locations: ['public.ue_integration_inbound_deliveries.payload', BACKUP_COPIES], disposition: 'expire', floorDays: 180, trigger: 'delivery executed',
  },
  {
    id: 'member_record', description: 'Member, membership and lifecycle records', owner: 'organization',
    locations: ['public.organization_members', 'public.ue_member_lifecycle_events', 'user_management.organization_users', BACKUP_COPIES], disposition: 'none', floorDays: null, trigger: null,
  },
  {
    id: 'case_file', description: 'Grievances, claims, their events, deadlines and decisions', owner: 'organization',
    locations: ['public.grievances', 'public.claims', 'public.grievance_events', 'public.claim_deadlines', 'public.grievance_deadlines', BACKUP_COPIES], disposition: 'none', floorDays: null, trigger: null,
  },
  {
    id: 'document', description: 'Documents, their versions and stored bytes', owner: 'organization',
    locations: ['public.documents', 'public.document_versions', 'Azure Blob Storage (document containers)', 'search indexes of document text', BACKUP_COPIES], disposition: 'none', floorDays: null, trigger: null,
  },
  {
    id: 'communication', description: 'Messages, notifications and their delivery records', owner: 'organization',
    locations: ['public.message_threads', 'public.messages', 'public.in_app_notifications', 'public.notification_queue', 'public.notification_delivery_log', 'mail provider logs', BACKUP_COPIES], disposition: 'none', floorDays: null, trigger: null,
  },
  {
    id: 'audit_log', description: 'The audit chain', owner: 'organization',
    locations: ['public.audit_logs', BACKUP_COPIES], disposition: 'none', floorDays: null, trigger: null,
  },
  {
    id: 'financial_record', description: 'Dues, remittances and financial ledgers', owner: 'organization',
    locations: ['finance tables (dues, remittances, ledgers)', BACKUP_COPIES], disposition: 'none', floorDays: null, trigger: null,
  },
]

export const DISPOSABLE_CLASSES = DATA_CLASSES.filter((c) => c.disposition !== 'none').map((c) => c.id)
export const DATA_CLASS_IDS = DATA_CLASSES.map((c) => c.id)
