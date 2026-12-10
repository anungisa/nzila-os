import { createHash } from 'crypto';
import { sql } from 'drizzle-orm';

type LockingTx = { execute: (query: ReturnType<typeof sql>) => Promise<unknown> };

function canonicalJson(value: unknown): string {
  if (value === undefined || value === null) return 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    return `{${Object.keys(value as Record<string, unknown>).sort()
      .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * Version 2 of the self-service intake identity: every material field the member submitted, in a stable key order, bound
 * to the organization. Version 1 hashed only org|member|caseType|incidentDate|title, so two materially different filings
 * collapsed into one. Version 1 hashes stay as stored; `legacyIntakeMatches` recognizes a retried version 1 filing.
 */
export function intakeIdempotencyHash(organizationId: string, submission: {
  memberId: string; caseType: string; incidentDate: string; title: string; description?: unknown;
  desiredOutcome?: unknown; location?: unknown; isAnonymous?: unknown; witnesses?: unknown; priority?: unknown;
  severity?: unknown;
}): string {
  const material = {
    caseType: submission.caseType, description: submission.description ?? null,
    desiredOutcome: submission.desiredOutcome ?? null, incidentDate: submission.incidentDate,
    isAnonymous: submission.isAnonymous ?? null, location: submission.location ?? null, memberId: submission.memberId,
    priority: submission.priority ?? null, severity: submission.severity ?? null, title: submission.title,
    witnesses: submission.witnesses ?? null,
  };
  return createHash('sha256').update(`ue.claim-intake.v2|${organizationId}|${canonicalJson(material)}`).digest('hex');
}

/**
 * Serialize every writer of one idempotency hash for the rest of the caller's transaction. Taken before the duplicate
 * lookup, a concurrent identical submission waits here and then observes the committed claim instead of racing the
 * unique index (`idx_claims_idempotency_hash`) into a server error.
 */
export async function lockClaimIdempotency(tx: LockingTx, idempotencyHash: string): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`ue:claim-idempotency:${idempotencyHash}`},0))`);
}

/**
 * Self-service intake request identity contract (CR-14):
 *  - A client that sends `Idempotency-Key` names its request. Retrying with the same key and payload recovers the
 *    original filing; the same key with a different payload is a conflict; a new key is a new filing even when its
 *    content is identical, so deliberately separate filings are never collapsed.
 *  - A keyless submission keeps content identity (version 2, every material field).
 *  - A keyless submission also recognizes a filing committed before version 2 (five-field version 1 hash) only when
 *    every stored material field equals the submission; a merely similar version 1 filing never absorbs a new one.
 */
const IDEMPOTENCY_KEY = /^[A-Za-z0-9][A-Za-z0-9_.:-]{7,127}$/;

export function parseIntakeIdempotencyKey(value: string | null): { key: string | null } | { invalid: true } {
  if (value === null || value === '') return { key: null };
  return IDEMPOTENCY_KEY.test(value) ? { key: value } : { invalid: true };
}

export function intakeRequestIdentityHash(organizationId: string, memberId: string, requestKey: string): string {
  return createHash('sha256').update(`ue.claim-intake.request.v1|${organizationId}|${memberId}|${requestKey}`).digest('hex');
}

export function legacyIntakeIdempotencyHash(organizationId: string, submission: {
  memberId: string; caseType: string; incidentDate: string; title: string;
}): string {
  return createHash('sha256')
    .update(`${organizationId}|${submission.memberId}|${submission.caseType}|${submission.incidentDate}|${submission.title}`)
    .digest('hex');
}

type StoredIntake = {
  description: string | null; location: string | null; desiredOutcome: string | null; isAnonymous: boolean | null;
  priority: string | null; witnessDetails: unknown; metadata: unknown;
};

/** True only when a version 1 filing stores exactly the material fields of this submission. */
export function legacyIntakeMatches(stored: StoredIntake, submission: {
  description?: unknown; location?: unknown; desiredOutcome?: unknown; isAnonymous?: unknown; priority?: unknown;
  witnesses?: unknown; title: string;
}, severity: string): boolean {
  const meta = (stored.metadata ?? {}) as Record<string, unknown>;
  if (meta.idempotency_version !== undefined) return false;
  return canonicalJson({
    description: stored.description ?? null, location: stored.location ?? null, desiredOutcome: stored.desiredOutcome ?? '',
    isAnonymous: Boolean(stored.isAnonymous), priority: stored.priority ?? null, witnesses: stored.witnessDetails ?? null,
    title: meta.title ?? null, severity: meta.severity ?? null,
  }) === canonicalJson({
    description: submission.description ?? null, location: submission.location ?? null,
    desiredOutcome: submission.desiredOutcome ?? '', isAnonymous: Boolean(submission.isAnonymous),
    priority: submission.priority ?? null, witnesses: submission.witnesses ?? null, title: submission.title, severity,
  });
}

export type BulkImportRow = {
  memberId: string; caseType: string; title: string; description: string; incidentDate: string; priority?: string;
  location?: string; desiredOutcome?: string; externalSourceId?: string;
};

function bulkImportMaterial(row: BulkImportRow) {
  return {
    caseType: row.caseType, description: row.description, desiredOutcome: row.desiredOutcome ?? null,
    incidentDate: row.incidentDate, location: row.location ?? null, memberId: row.memberId,
    priority: row.priority ?? null, title: row.title,
  };
}

/** SHA-256 of every material field of one imported row, stored with the claim to detect a changed replay. */
export function bulkImportPayloadHash(row: BulkImportRow): string {
  return createHash('sha256').update(`ue.claim-bulk-import.payload.v2|${canonicalJson(bulkImportMaterial(row))}`).digest('hex');
}

/**
 * Bulk-import identity. A row naming an external source keeps that source's identity (unchanged from version 1, so
 * earlier imports of the same source record still match); its material payload is checked separately. Any other row is
 * identified by every material field (version 2). Version 1 hashed only org|member|caseType|incidentDate|title, which
 * `legacyBulkImportIdempotencyHash` reproduces so a legacy claim is recognized only when its stored fields also match.
 */
export function bulkImportIdempotencyHash(organizationId: string, row: BulkImportRow): string {
  const identity = row.externalSourceId
    ? `${organizationId}|ext:${row.externalSourceId}`
    : `ue.claim-bulk-import.v2|${organizationId}|${canonicalJson(bulkImportMaterial(row))}`;
  return createHash('sha256').update(identity).digest('hex');
}

export function legacyBulkImportIdempotencyHash(organizationId: string, row: BulkImportRow): string | null {
  if (row.externalSourceId) return null;
  return createHash('sha256')
    .update(`${organizationId}|${row.memberId}|${row.caseType}|${row.incidentDate}|${row.title}`).digest('hex');
}
