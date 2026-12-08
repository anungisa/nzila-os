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
 * collapsed into one. Version 1 hashes already stored stay as they are; they simply no longer match new submissions.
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
