/**
 * Governed import reconciliation, resumption and reversal (MIG-04, MIG-11, MIG-12; platform 0124).
 *
 *   decide   a reviewer who did not run the import decides an item once (replay, keep the platform's values, or reject), with
 *            a reason and an operation id: the same operation again returns the same receipt; a different one is refused.
 *            The storage guard enforces the reviewer, the single decision and the retained source.
 *   replay   the items decided for replay are imported again from their retained source, under the reviewer's mapping, as
 *            a `replay` batch naming the batch it continues; each item is resolved once by it. Nothing is replayed twice.
 *   resume   an interrupted batch is continued by a `resume` batch over the same source records (the digest must match),
 *            importing only the records that did not succeed and were not held for review.
 *   reverse  a sealed batch is reversed once, by a different administrator: a case it created is withdrawn (the transition is
 *            recorded and audited) and its imported documents retired; a case it updated is restored to the values it had
 *            before; a case the platform changed since, or a later import touched, is left as it is and reported.
 * The retained source of an item is encrypted (lib/encryption); it is decrypted only for the administrator who opens that item and
 * for the replay that imports it, each decryption audited, and the decrypted record must match the fingerprint it was held with.
 *   retention  once an item is resolved and IMPORT_SOURCE_RETENTION_DAYS have passed, an administrator may expire its source
 *            (platform 0126): the ciphertext becomes a marker; fingerprint, reason, decision and receipt remain.
 */
import { createHash } from 'crypto';
import { sql } from 'drizzle-orm';
import { db } from '@/db/db';
import { sqlIn } from '@/lib/db/sql-in';
import { encryptionService } from '@/lib/encryption';
import { persistAtomicAudit } from '@/lib/audit/atomic-audit';
import { ingestionBatches } from '@/db/schema/ingestion-schema';
import { ingestGrievanceBatch, batchOutcomeDigest, recordStatusTransition, settledRecordIndexesSql, caseAuthorityRefusal, type IngestionOptions, type IngestionResult, type PriorDocument } from './batch-ingest';
import { canonicalImportJson, computeRecordFingerprint, importMappingDigest, IMPORT_PRIVACY_LABELS, type ImportValueMapping, type IngestionGrievanceRecord } from './validation-pipeline';
import type { ReconciliationReason } from './historical-accounting';
import { legalHoldSql, lockRetentionDecision, retentionDaysSql } from '@/lib/retention/sql';

export type ReconciliationDecision = 'replay' | 'keep_platform' | 'reject';

export class ReconciliationError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'ReconciliationError';
  }
}

export interface ReconciliationItemSummary {
  id: string;
  batchId: string;
  recordIndex: number;
  externalCaseId: string;
  reasonCode: ReconciliationReason;
  detail: Record<string, unknown>;
  state: 'open' | 'decided' | 'resolved';
  decision: ReconciliationDecision | null;
  decidedBy: string | null;
  decidedAt: string | null;
  receiptDigest: string | null;
  replayBatchId: string | null;
  createdAt: string;
}

type ItemRow = {
  id: string; batch_id: string; record_index: number; external_case_id: string; reason_code: ReconciliationReason;
  detail: Record<string, unknown>; state: ReconciliationItemSummary['state']; decision: ReconciliationDecision | null;
  decided_by: string | null; decided_at: string | null; receipt_digest: string | null; replay_batch_id: string | null; created_at: string;
  operation_id: string | null; record_fingerprint: string;
};

const ITEM_COLUMNS = sql`id::text AS id, batch_id::text AS batch_id, record_index, external_case_id, reason_code, detail, state, decision,
  decided_by, decided_at::text AS decided_at, receipt_digest, replay_batch_id::text AS replay_batch_id, created_at::text AS created_at,
  operation_id::text AS operation_id, record_fingerprint`;

function summary(row: ItemRow): ReconciliationItemSummary {
  return {
    id: row.id, batchId: row.batch_id, recordIndex: row.record_index, externalCaseId: row.external_case_id, reasonCode: row.reason_code,
    detail: row.detail, state: row.state, decision: row.decision, decidedBy: row.decided_by, decidedAt: row.decided_at,
    receiptDigest: row.receipt_digest, replayBatchId: row.replay_batch_id, createdAt: row.created_at,
  };
}

/** The organization's reconciliation queue, without the retained source. */
export async function listReconciliationItems(organizationId: string, filter: { state?: ReconciliationItemSummary['state']; batchId?: string } = {}): Promise<ReconciliationItemSummary[]> {
  const rows = (await db.execute(sql`
    SELECT ${ITEM_COLUMNS} FROM ue_ingestion_reconciliation_items
    WHERE organization_id = ${organizationId}::uuid
      ${filter.state ? sql`AND state = ${filter.state}` : sql``}
      ${filter.batchId ? sql`AND batch_id = ${filter.batchId}::uuid` : sql``}
    ORDER BY created_at, record_index
    LIMIT 500
  `)) as unknown as ItemRow[];
  return rows.map(summary);
}

/**
 * Decrypts a retained source and proves it is the record that was held (its fingerprint). Every caller records the read in an
 * atomic audit row in its own transaction (source_viewed, replayed), so the service's best-effort access log is not relied on.
 */
async function decryptHeldRecord(row: { id: string; source_ciphertext: string; record_fingerprint: string }): Promise<IngestionGrievanceRecord> {
  let record: IngestionGrievanceRecord;
  try {
    record = JSON.parse(await encryptionService.decryptFromString(row.source_ciphertext)) as IngestionGrievanceRecord;
  } catch {
    throw new ReconciliationError('RECONCILIATION_SOURCE_UNREADABLE');
  }
  if (computeRecordFingerprint(record) !== row.record_fingerprint) throw new ReconciliationError('RECONCILIATION_SOURCE_INTEGRITY');
  return record;
}

/**
 * One item with its retained source record, decrypted for the reviewer. The read is audited in the same transaction. An item whose
 * source expired under the retention rule is returned without it (nothing is decrypted, so there is no read to audit).
 */
export async function openReconciliationItemForReview(input: { organizationId: string; itemId: string; viewedBy: string }): Promise<ReconciliationItemSummary & { sourcePayload: Record<string, unknown> | null; sourceExpiredAt: string | null }> {
  const [row] = (await db.execute(sql`
    SELECT ${ITEM_COLUMNS}, source_ciphertext, source_expired_at::text AS source_expired_at FROM ue_ingestion_reconciliation_items
    WHERE organization_id = ${input.organizationId}::uuid AND id = ${input.itemId}::uuid
  `)) as unknown as Array<ItemRow & { source_ciphertext: string; source_expired_at: string | null }>;
  if (!row) throw new ReconciliationError('RECONCILIATION_ITEM_NOT_FOUND');
  if (row.source_expired_at) return { ...summary(row), sourcePayload: null, sourceExpiredAt: row.source_expired_at };
  const sourcePayload = await decryptHeldRecord(row);
  await persistAtomicAudit(db, {
    organizationId: input.organizationId, userId: input.viewedBy, action: 'ingestion.reconciliation.source_viewed',
    resourceType: 'ue_ingestion_reconciliation_items', resourceId: row.id, details: { batchId: row.batch_id, reasonCode: row.reason_code },
  });
  return { ...summary(row), sourcePayload: sourcePayload as unknown as Record<string, unknown>, sourceExpiredAt: null };
}

/** The product floor: days a resolved item keeps its source before it may be expired. An adopted retention policy may lengthen it and a
 * legal hold suspends it (platform 0128); the storage guard enforces the same. */
export const IMPORT_SOURCE_RETENTION_DAYS = 180;
const EXPIRED_SOURCE = 'expired:retention-v1';

/**
 * Applies the retention rule to one batch: every resolved item resolved at least IMPORT_SOURCE_RETENTION_DAYS ago has its source
 * expired by the acting administrator. Open and replay-pending items are never touched; nothing is deleted. Audited once, in
 * the same transaction, when anything expired.
 */
export async function expireRetainedImportSources(input: { organizationId: string; batchId: string; actorId: string }): Promise<{ expired: number; retentionDays: number }> {
  await lockRetentionDecision(db, input.organizationId);
  const [result] = await db.execute<{ expired: number; retentionDays: number }>(sql`
    WITH policy AS MATERIALIZED (
      SELECT ${retentionDaysSql(sql`${input.organizationId}::uuid`, 'import_held_source', IMPORT_SOURCE_RETENTION_DAYS)} AS days
    ), disposition AS (
      UPDATE ue_ingestion_reconciliation_items
      SET source_ciphertext = ${EXPIRED_SOURCE}, source_expired_at = statement_timestamp(), source_expired_by = ${input.actorId}
      FROM policy
      WHERE organization_id = ${input.organizationId}::uuid AND batch_id = ${input.batchId}::uuid
        AND state = 'resolved' AND source_expired_at IS NULL
        AND resolved_at <= statement_timestamp() - make_interval(days => policy.days)
        AND NOT ${legalHoldSql(sql`${input.organizationId}::uuid`, 'import_held_source', sql`batch_id`)}
      RETURNING id
    ) SELECT count(*)::int AS expired, (SELECT days FROM policy) AS "retentionDays" FROM disposition
  `);
  if (!result) throw new Error('UE_RETENTION_IMPORT_COUNTS_UNAVAILABLE');
  if (result.expired > 0)
    await persistAtomicAudit(db, {
      organizationId: input.organizationId, userId: input.actorId, action: 'ingestion.reconciliation.source_expired',
      resourceType: 'ingestion_batch', resourceId: input.batchId,
      details: { batchId: input.batchId, ...result },
    });
  return result;
}

const REPLAYABLE: ReadonlySet<ReconciliationReason> = new Set([
  'PERSON_UNRESOLVED', 'PERSON_AMBIGUOUS', 'PERSON_CONFLICT', 'NOT_A_REPRESENTATIVE', 'REPRESENTATIVE_UNGOVERNED',
  'UNSUPPORTED_FIELD', 'CONFIDENTIALITY_UNMAPPED', 'REIMPORT_CONFLICT',
]);

/** The mapping a reviewer may give with a replay decision: only what resolves the reasons the item was held for. */
function validateDecisionMapping(row: ItemRow, mapping: ImportValueMapping | undefined): ImportValueMapping | null {
  if (!mapping || Object.keys(mapping).length === 0) return null;
  const holds = ((row.detail as { holds?: Array<{ reason: ReconciliationReason; detail: Record<string, unknown> }> }).holds ?? []);
  const reasons = new Set(holds.map((h) => h.reason));
  const allowed: ImportValueMapping = {};
  for (const [key, value] of Object.entries(mapping)) {
    if (key === 'documentaryFields' && reasons.has('UNSUPPORTED_FIELD')) {
      const held = new Set(holds.filter((h) => h.reason === 'UNSUPPORTED_FIELD').flatMap((h) => (h.detail.fields as string[]) ?? []));
      if (!Array.isArray(value) || value.some((field) => typeof field !== 'string' || !held.has(field))) throw new ReconciliationError('RECONCILIATION_MAPPING_FIELD_NOT_HELD');
      allowed.documentaryFields = [...value as string[]].sort();
    } else if (key === 'confidentiality' && reasons.has('CONFIDENTIALITY_UNMAPPED')) {
      const held = new Set(holds.filter((h) => h.reason === 'CONFIDENTIALITY_UNMAPPED').flatMap((h) => (h.detail.labels as string[]) ?? []));
      const entries = Object.entries((value ?? {}) as Record<string, string>);
      if (!entries.length || entries.some(([label, mapped]) => !held.has(label) || !(IMPORT_PRIVACY_LABELS as readonly string[]).includes(mapped))) {
        throw new ReconciliationError('RECONCILIATION_MAPPING_LABEL_INVALID');
      }
      allowed.confidentiality = Object.fromEntries(entries) as ImportValueMapping['confidentiality'];
    } else if (key === 'representativeHistoricalOnly' && value === true && (reasons.has('NOT_A_REPRESENTATIVE') || reasons.has('REPRESENTATIVE_UNGOVERNED'))) {
      allowed.representativeHistoricalOnly = true;
    } else {
      throw new ReconciliationError('RECONCILIATION_MAPPING_NOT_PERMITTED');
    }
  }
  return allowed;
}

/**
 * Decides one item. The decision is the reviewer's, never the importer's (the storage guard refuses the importer), and it is
 * made once: the same operation id returns the recorded receipt; any other decision of a decided item is refused.
 */
export async function decideReconciliationItem(input: {
  organizationId: string;
  itemId: string;
  decision: ReconciliationDecision;
  reason: string;
  mapping?: ImportValueMapping;
  operationId: string;
  decidedBy: string;
}): Promise<{ itemId: string; state: ReconciliationItemSummary['state']; receiptDigest: string; replayed: boolean }> {
  const [row] = (await db.execute(sql`
    SELECT ${ITEM_COLUMNS} FROM ue_ingestion_reconciliation_items
    WHERE organization_id = ${input.organizationId}::uuid AND id = ${input.itemId}::uuid
    FOR UPDATE
  `)) as unknown as ItemRow[];
  if (!row) throw new ReconciliationError('RECONCILIATION_ITEM_NOT_FOUND');
  if (row.state !== 'open') {
    if (row.operation_id === input.operationId && row.decision === input.decision && row.decided_by === input.decidedBy) {
      return { itemId: row.id, state: row.state, receiptDigest: row.receipt_digest!, replayed: true };
    }
    throw new ReconciliationError('RECONCILIATION_ALREADY_DECIDED');
  }
  if (input.decision === 'keep_platform' && row.reason_code !== 'REIMPORT_CONFLICT') throw new ReconciliationError('RECONCILIATION_DECISION_NOT_PERMITTED');
  if (input.decision === 'replay' && !REPLAYABLE.has(row.reason_code)) throw new ReconciliationError('RECONCILIATION_REPLAY_WOULD_RECUR');
  const reason = input.reason.trim();
  if (reason.length < 3 || reason.length > 2000) throw new ReconciliationError('RECONCILIATION_REASON_REQUIRED');
  // A choice the reviewer did not make arrives as an absent value, not as a choice.
  const chosen = Object.fromEntries(Object.entries(input.mapping ?? {}).filter(([, value]) => value !== undefined)) as ImportValueMapping;
  const mapping = input.decision === 'replay' ? validateDecisionMapping(row, chosen) : null;
  if (input.decision !== 'replay' && Object.keys(chosen).length) throw new ReconciliationError('RECONCILIATION_MAPPING_NOT_PERMITTED');

  // The decision instant is the database's: the storage guard refuses a decision dated after its own clock, and an application clock may run ahead.
  const [{ at: decidedAt }] = (await db.execute(sql`SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at`)) as unknown as Array<{ at: string }>;
  const state = input.decision === 'replay' ? 'decided' : 'resolved';
  const receiptDigest = createHash('sha256').update(canonicalImportJson({
    item: row.id, batch: row.batch_id, fingerprint: row.record_fingerprint, decision: input.decision, mapping, reason,
    decidedBy: input.decidedBy, decidedAt, operationId: input.operationId,
  })).digest('hex');
  await db.execute(sql`
    UPDATE ue_ingestion_reconciliation_items
    SET state = ${state}, decision = ${input.decision}, decision_mapping = ${mapping ? JSON.stringify(mapping) : null}::jsonb,
        decision_reason = ${reason}, decided_by = ${input.decidedBy}, decided_at = ${decidedAt}::timestamptz,
        operation_id = ${input.operationId}::uuid, receipt_digest = ${receiptDigest},
        resolved_at = ${state === 'resolved' ? decidedAt : null}::timestamptz
    WHERE organization_id = ${input.organizationId}::uuid AND id = ${row.id}::uuid AND state = 'open'
  `);
  await persistAtomicAudit(db, {
    organizationId: input.organizationId, userId: input.decidedBy, action: 'ingestion.reconciliation.decided',
    resourceType: 'ue_ingestion_reconciliation_items', resourceId: row.id,
    details: { batchId: row.batch_id, reasonCode: row.reason_code, decision: input.decision, operationId: input.operationId, receiptDigest, mapping },
  });
  return { itemId: row.id, state, receiptDigest, replayed: false };
}

function mergeMappings(base: ImportValueMapping | undefined, extra: ImportValueMapping[]): ImportValueMapping {
  const merged: ImportValueMapping = { ...(base ?? {}) };
  for (const mapping of extra) {
    if (mapping.documentaryFields) merged.documentaryFields = [...new Set([...(merged.documentaryFields ?? []), ...mapping.documentaryFields])].sort();
    if (mapping.confidentiality) {
      for (const [label, mapped] of Object.entries(mapping.confidentiality)) {
        if (merged.confidentiality?.[label] && merged.confidentiality[label] !== mapped) throw new ReconciliationError('RECONCILIATION_MAPPING_CONFLICT');
        merged.confidentiality = { ...(merged.confidentiality ?? {}), [label]: mapped };
      }
    }
    if (mapping.representativeHistoricalOnly) merged.representativeHistoricalOnly = true;
  }
  return merged;
}

/**
 * Replays the items of one batch decided for replay, from their retained source, as a `replay` batch continuing it.
 * Items are locked first: a concurrent or repeated replay finds nothing left to replay.
 */
export async function replayReconciliationItems(input: {
  organizationId: string;
  subjectBatchId: string;
  sourceSystem: string;
  replayedBy: string;
  valueMapping?: ImportValueMapping;
}): Promise<IngestionResult & { resolvedItems: string[] }> {
  const items = (await db.execute(sql`
    SELECT id::text AS id, record_index, reason_code, external_case_id, decision_mapping, source_ciphertext, record_fingerprint
    FROM ue_ingestion_reconciliation_items
    WHERE organization_id = ${input.organizationId}::uuid AND batch_id = ${input.subjectBatchId}::uuid AND state = 'decided' AND decision = 'replay'
    ORDER BY record_index
    FOR UPDATE
  `)) as unknown as Array<{ id: string; record_index: number; reason_code: ReconciliationReason; external_case_id: string; decision_mapping: ImportValueMapping | null; source_ciphertext: string; record_fingerprint: string }>;
  if (!items.length) throw new ReconciliationError('RECONCILIATION_NOTHING_TO_REPLAY');
  const mapping = mergeMappings(input.valueMapping, items.map((item) => item.decision_mapping ?? {}));
  const overwrite = items.filter((item) => item.reason_code === 'REIMPORT_CONFLICT').map((item) => item.external_case_id);
  if (overwrite.length) mapping.overwriteConflicts = [...new Set(overwrite)].sort();

  const sources: IngestionGrievanceRecord[] = [];
  for (const item of items) sources.push(await decryptHeldRecord(item));
  const result = await ingestGrievanceBatch(sources, {
    organizationId: input.organizationId,
    sourceSystem: input.sourceSystem,
    createdBy: input.replayedBy,
    continueOnError: true,
    valueMapping: mapping,
    kind: 'replay',
    subjectBatchId: input.subjectBatchId,
    recordIndexes: items.map((item) => item.record_index),
  });
  if (!result.batchId) throw new ReconciliationError('RECONCILIATION_REPLAY_REFUSED');
  await db.execute(sql`
    UPDATE ue_ingestion_reconciliation_items
    SET state = 'resolved', replay_batch_id = ${result.batchId}::uuid, resolved_at = now()
    WHERE organization_id = ${input.organizationId}::uuid AND ${sqlIn(sql`id::text`, items.map((item) => item.id))} AND state = 'decided'
  `);
  await persistAtomicAudit(db, {
    organizationId: input.organizationId, userId: input.replayedBy, action: 'ingestion.reconciliation.replayed',
    resourceType: 'ingestion_batch', resourceId: result.batchId,
    details: { subjectBatchId: input.subjectBatchId, items: items.map((item) => item.id), mappingDigest: importMappingDigest(mapping), status: result.status },
  });
  return { ...result, resolvedItems: items.map((item) => item.id) };
}

type SubjectManifest = { kind: string; sealed: boolean; source_system: string; record_digest: string; created_by: string | null };

async function subjectManifest(organizationId: string, batchId: string): Promise<SubjectManifest> {
  const [row] = (await db.execute(sql`
    SELECT m.kind, m.sealed_at IS NOT NULL AS sealed, m.source_system, m.record_digest, b.created_by
    FROM ue_ingestion_batch_manifests m JOIN ingestion_batches b ON b.id = m.batch_id
    WHERE m.organization_id = ${organizationId}::uuid AND m.batch_id = ${batchId}::uuid
  `)) as unknown as SubjectManifest[];
  if (!row) throw new ReconciliationError('INGESTION_BATCH_NOT_FOUND');
  return row;
}

/**
 * Continues an interrupted batch over the same source records: only records that neither succeeded nor were held for review
 * are imported, keeping their original indexes. The source must be the one the batch received (its record digest).
 */
export async function resumeIngestionBatch(
  subjectBatchId: string,
  records: IngestionGrievanceRecord[],
  opts: Omit<IngestionOptions, 'kind' | 'subjectBatchId' | 'recordIndexes'>,
): Promise<IngestionResult> {
  const subject = await subjectManifest(opts.organizationId, subjectBatchId);
  if (!subject.sealed || subject.kind !== 'import') throw new ReconciliationError('INGESTION_RESUME_SUBJECT_INVALID');
  if (subject.source_system !== opts.sourceSystem) throw new ReconciliationError('INGESTION_RESUME_SOURCE_MISMATCH');
  const digest = createHash('sha256').update(JSON.stringify(records.map((record) => [record.external_case_id, computeRecordFingerprint(record)]))).digest('hex');
  if (digest !== subject.record_digest) throw new ReconciliationError('INGESTION_RESUME_RECORDS_MISMATCH');
  const settled = (await db.execute(settledRecordIndexesSql(subjectBatchId))) as unknown as Array<{ record_index: number }>;
  const done = new Set(settled.map((row) => row.record_index));
  const indexes = records.map((_, index) => index).filter((index) => !done.has(index));
  if (!indexes.length) throw new ReconciliationError('INGESTION_RESUME_NOTHING_LEFT');
  return ingestGrievanceBatch(indexes.map((index) => records[index]), { ...opts, kind: 'resume', subjectBatchId, recordIndexes: indexes });
}

export interface ReversalResult {
  batchId: string;
  subjectBatchId: string;
  withdrawn: string[];
  restored: string[];
  /** Cases the platform or a later import changed since: left as they are. */
  retained: string[];
  /** Cases whose reversal needs a status change the reversing administrator holds no case authority for: left as they are. */
  refused: Array<{ externalCaseId: string; reason: string }>;
  /** Documents the batch added, withdrawn from use. */
  documentsRetired: number;
  /** Documents the batch changed, put back as they were. */
  documentsRestored: number;
  /** Documents changed since, or carried by a case that was not reversed: left as they are. */
  documentsRetained: string[];
  /** What the batch added to a case it did not create and that is never deleted from a case's record: named, so that "restored" is not read as "as if it had never run". */
  historyKept: Array<{ externalCaseId: string; timelineEvents: number; historicalRecords: number; documentLinks: number; documentVersions: number }>;
}

type PriorState = Partial<{ status: string; priority: string | null; title: string; description: string; grievant_name: string | null; grievant_email: string | null; is_confidential: boolean }>
  & { documents?: PriorDocument[] };

/**
 * Reverses a sealed batch once, by an administrator other than the one who ran it. Only what the batch itself wrote and nobody
 * changed since is reversed; everything else is retained and reported. A status change is made only with the reversing
 * administrator's own case authority (the case-domain guard decides); a case it refuses is reported, never forced. Each case is
 * reversed in its own savepoint. A document follows its cases: once every case that carries it is reversed, one the batch added is
 * retired and one it changed is put back. Timeline events, historical records and document links and versions are append-only, so
 * those the batch added to an existing case stay; they are reported (historyKept), the verification names them, and the case shows
 * them apart as added by a reversed import (lib/cases/imported-history.ts). The reversal is
 * its own sealed batch in the chain.
 */
export async function reverseIngestionBatch(input: { organizationId: string; subjectBatchId: string; reason: string; reversedBy: string }): Promise<ReversalResult> {
  const reason = input.reason.trim();
  if (reason.length < 3) throw new ReconciliationError('INGESTION_REVERSAL_REASON_REQUIRED');
  const subject = await subjectManifest(input.organizationId, input.subjectBatchId);
  if (!subject.sealed || subject.kind === 'reversal') throw new ReconciliationError('INGESTION_REVERSAL_SUBJECT_INVALID');
  if (subject.created_by === input.reversedBy) throw new ReconciliationError('INGESTION_REVERSAL_REVIEWER_REQUIRED');
  const [already] = (await db.execute(sql`
    SELECT 1 FROM ue_ingestion_batch_manifests WHERE organization_id = ${input.organizationId}::uuid AND subject_batch_id = ${input.subjectBatchId}::uuid AND kind = 'reversal'
  `)) as unknown as Array<unknown>;
  if (already) throw new ReconciliationError('INGESTION_ALREADY_REVERSED');

  const provenance = (await db.execute(sql`
    SELECT grievance_id::text AS grievance_id, external_case_id, prior_state FROM ue_ingestion_record_provenance
    WHERE organization_id = ${input.organizationId}::uuid AND batch_id = ${input.subjectBatchId}::uuid
    ORDER BY external_case_id
  `)) as unknown as Array<{ grievance_id: string; external_case_id: string; prior_state: PriorState | null }>;

  const now = new Date();
  const [batch] = await db.insert(ingestionBatches).values({
    organizationId: input.organizationId, sourceSystem: subject.source_system, status: 'processing', totalRecords: provenance.length,
    startedAt: now, createdBy: input.reversedBy, metadata: { kind: 'reversal', subjectBatchId: input.subjectBatchId, reason },
  }).returning({ id: ingestionBatches.id });
  await db.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`ue-ingestion-chain:${input.organizationId}:${subject.source_system}`}::text, 0))`);
  const [head] = (await db.execute(sql`
    SELECT m.batch_id::text AS batch_id FROM ue_ingestion_batch_manifests m
    WHERE m.organization_id = ${input.organizationId}::uuid AND m.source_system = ${subject.source_system}
      AND NOT EXISTS (SELECT 1 FROM ue_ingestion_batch_manifests s WHERE s.predecessor_batch_id = m.batch_id)
  `)) as unknown as Array<{ batch_id: string }>;
  const recordDigest = createHash('sha256').update(JSON.stringify(provenance.map((row) => [row.external_case_id, row.grievance_id]))).digest('hex');
  await db.execute(sql`
    INSERT INTO ue_ingestion_batch_manifests (batch_id, organization_id, source_system, predecessor_batch_id, record_count, record_digest, mapping_digest, kind, subject_batch_id)
    VALUES (${batch.id}::uuid, ${input.organizationId}::uuid, ${subject.source_system}, ${head?.batch_id ?? null}::uuid, ${provenance.length},
      ${recordDigest}, ${importMappingDigest(undefined)}, 'reversal', ${input.subjectBatchId}::uuid)
  `);

  const result: ReversalResult = { batchId: batch.id, subjectBatchId: input.subjectBatchId, withdrawn: [], restored: [], retained: [], refused: [], documentsRetired: 0, documentsRestored: 0, documentsRetained: [], historyKept: [] };
  const reversed = new Set<string>();
  for (const [index, row] of provenance.entries()) {
    let refusal: string | null = null;
    let kept: Omit<ReversalResult['historyKept'][number], 'externalCaseId'> | null = null;
    const reverseCase = (tx: Pick<typeof db, 'execute'>) => (async (): Promise<'withdrawn' | 'restored' | 'retained'> => {
    const [current] = (await tx.execute(sql`
      SELECT status, import_batch_id::text AS import_batch_id, updated_at <= imported_at AS untouched
      FROM grievances WHERE organization_id = ${input.organizationId}::uuid AND id = ${row.grievance_id}::uuid
      FOR UPDATE
    `)) as unknown as Array<{ status: string; import_batch_id: string | null; untouched: boolean }>;
    let outcome: 'withdrawn' | 'restored' | 'retained';
    if (!current || current.import_batch_id !== input.subjectBatchId || !current.untouched) {
      outcome = 'retained';
    } else if (row.prior_state?.status === undefined) {
      if (current.status !== 'withdrawn') {
        await tx.execute(sql`UPDATE grievances SET status = 'withdrawn', updated_at = now() WHERE id = ${row.grievance_id}::uuid AND organization_id = ${input.organizationId}::uuid`);
        await recordStatusTransition(tx, input.organizationId, row.grievance_id, input.reversedBy, current.status, 'withdrawn', { reversalBatchId: batch.id, subjectBatchId: input.subjectBatchId });
      } else {
        await tx.execute(sql`UPDATE grievances SET updated_at = now() WHERE id = ${row.grievance_id}::uuid AND organization_id = ${input.organizationId}::uuid`);
      }
      outcome = 'withdrawn';
    } else {
      const prior = row.prior_state as Required<Omit<PriorState, 'documents'>>;
      await tx.execute(sql`
        UPDATE grievances SET status = ${prior.status}, priority = ${prior.priority}, title = ${prior.title}, description = ${prior.description},
          grievant_name = ${prior.grievant_name}, grievant_email = ${prior.grievant_email}, is_confidential = ${prior.is_confidential}, updated_at = now()
        WHERE id = ${row.grievance_id}::uuid AND organization_id = ${input.organizationId}::uuid
      `);
      if (prior.status !== current.status) {
        await recordStatusTransition(tx, input.organizationId, row.grievance_id, input.reversedBy, current.status, prior.status, { reversalBatchId: batch.id, subjectBatchId: input.subjectBatchId });
      }
      const carried = row.prior_state?.documents ?? [];
      const unversioned = carried.filter((doc) => !doc.versioned).map((doc) => doc.id);
      const [added] = (await tx.execute(sql`
        SELECT (SELECT count(*)::int FROM grievance_timeline_events WHERE organization_id = ${input.organizationId}::uuid AND import_batch_id = ${input.subjectBatchId}::uuid AND grievance_id = ${row.grievance_id}::uuid) AS events,
          (SELECT count(*)::int FROM ue_ingestion_historical_artefacts WHERE organization_id = ${input.organizationId}::uuid AND batch_id = ${input.subjectBatchId}::uuid AND grievance_id = ${row.grievance_id}::uuid) AS records,
          ${unversioned.length ? sql`(SELECT count(*)::int FROM document_versions WHERE organization_id = ${input.organizationId}::uuid AND ${sqlIn(sql`document_id::text`, unversioned)})` : sql`0`} AS versions
      `)) as unknown as Array<{ events: number; records: number; versions: number }>;
      const counts = { timelineEvents: added.events, historicalRecords: added.records,
        documentLinks: carried.filter((doc) => !doc.linked).length, documentVersions: added.versions };
      kept = Object.values(counts).some((count) => count > 0) ? counts : null;
      outcome = 'restored';
    }
    return outcome;
    })();
    let outcome: 'withdrawn' | 'restored' | 'retained' | 'refused';
    try {
      outcome = await db.transaction((tx) => reverseCase(tx));
    } catch (error) {
      refusal = caseAuthorityRefusal(error);
      if (!refusal) throw error;
      outcome = 'refused';
    }
    if (outcome === 'refused') result.refused.push({ externalCaseId: row.external_case_id, reason: refusal! });
    else result[outcome].push(row.external_case_id);
    if (outcome === 'withdrawn' || outcome === 'restored') reversed.add(row.grievance_id);
    if (kept) result.historyKept.push({ externalCaseId: row.external_case_id, ...(kept as Omit<ReversalResult['historyKept'][number], 'externalCaseId'>) });
    await db.execute(sql`
      INSERT INTO ingestion_records (batch_id, record_index, record_type, external_id, status, entity_id, error_message, fingerprint, processed_at)
      VALUES (${batch.id}::uuid, ${index}, 'grievance', ${row.external_case_id}, ${outcome === 'withdrawn' || outcome === 'restored' ? 'succeeded' : 'skipped'},
        ${row.grievance_id}::uuid, ${outcome === 'retained' ? 'RETAINED_CHANGED_SINCE_IMPORT' : outcome === 'refused' ? refusal : kept ? 'RESTORED_HISTORY_KEPT' : outcome.toUpperCase()}, NULL, now())
    `);
  }

  // A document the batch wrote, as it was before it. Two records of one batch may carry the same document: only the state an earlier
  // batch left is the state to go back to.
  const before = new Map<string, PriorDocument>();
  const carriers = new Map<string, string[]>();
  for (const row of provenance) for (const doc of row.prior_state?.documents ?? []) {
    carriers.set(doc.id, [...(carriers.get(doc.id) ?? []), row.grievance_id]);
    if (doc.import_batch_id !== input.subjectBatchId) before.set(doc.id, doc);
  }
  const written = (await db.execute(sql`
    SELECT d.id::text AS id, d.external_document_id, (d.deleted_at IS NULL AND d.updated_at <= d.imported_at) AS untouched,
      ARRAY(SELECT l.linked_entity_id::text FROM document_links l WHERE l.document_id = d.id AND l.linked_entity_type = 'grievance') AS cases
    FROM documents d
    WHERE d.organization_id = ${input.organizationId}::uuid AND d.import_batch_id = ${input.subjectBatchId}::uuid
    ORDER BY d.id
    FOR UPDATE OF d
  `)) as unknown as Array<{ id: string; external_document_id: string; untouched: boolean; cases: string[] }>;
  for (const doc of written) {
    const prior = before.get(doc.id);
    const cases = prior ? carriers.get(doc.id)! : doc.cases;
    if (!cases.some((id) => reversed.has(id))) continue;
    if (!doc.untouched || !cases.every((id) => reversed.has(id))) {
      result.documentsRetained.push(doc.external_document_id);
    } else if (prior) {
      await db.execute(sql`
        UPDATE documents SET name = ${prior.name}, title = ${prior.title}, file_url = ${prior.file_url}, file_type = ${prior.file_type},
          document_type = ${prior.document_type}, privacy_label = ${prior.privacy_label}, contains_legal_privilege = ${prior.contains_legal_privilege}, updated_at = now()
        WHERE id = ${doc.id}::uuid AND organization_id = ${input.organizationId}::uuid
      `);
      result.documentsRestored += 1;
    } else {
      await db.execute(sql`UPDATE documents SET deleted_at = now(), updated_at = now() WHERE id = ${doc.id}::uuid AND organization_id = ${input.organizationId}::uuid`);
      result.documentsRetired += 1;
    }
  }

  const succeeded = result.withdrawn.length + result.restored.length;
  const kept = result.retained.length + result.refused.length;
  const outcomeStatus = kept === 0 ? 'completed' : succeeded === 0 ? 'failed' : 'partial';
  await db.execute(sql`
    UPDATE ingestion_batches SET status = ${outcomeStatus}, processed = ${provenance.length}, succeeded = ${succeeded}, failed = 0,
      skipped = ${kept}, completed_at = now()
    WHERE id = ${batch.id}::uuid
  `);
  await db.execute(sql`
    UPDATE ue_ingestion_batch_manifests SET succeeded = ${succeeded}, failed = 0, skipped = ${kept}, outcome = ${outcomeStatus},
      sealed_at = now(), outcome_digest = ${await batchOutcomeDigest(batch.id)}
    WHERE batch_id = ${batch.id}::uuid
  `);
  await persistAtomicAudit(db, {
    organizationId: input.organizationId, userId: input.reversedBy, action: 'ingestion.batch.reversed', resourceType: 'ingestion_batch',
    resourceId: input.subjectBatchId,
    details: { reversalBatchId: batch.id, reason, withdrawn: result.withdrawn.length, restored: result.restored.length, retained: result.retained, refused: result.refused,
      documentsRetired: result.documentsRetired, documentsRestored: result.documentsRestored, documentsRetained: result.documentsRetained, historyKept: result.historyKept },
  });
  return result;
}
