/**
 * Emergency break-glass access (OPS-02; platform 0125, row security scoped 0088).
 *
 * An emergency follows the ordinary support grant lifecycle (support-access-service.ts): one administrator requests read access
 * for a named platform staff member, a distinct administrator approves it, the database clock ends it and any administrator may
 * revoke it at once. Declaring it an emergency adds, in the same tenant transaction as the request:
 *   - the organization's own live operational incident of high or critical severity, and a justification;
 *   - a window of at most 60 minutes;
 *   - refusal while an earlier emergency of the organization is overdue for review, or three are unreviewed;
 *   - a mandatory post-event review, due in seven days, made once after the access ended by an administrator who neither
 *     requested, received nor approved it.
 * The storage guard enforces each rule; this service states them so the caller gets a reason. After the declaration commits, the
 * organization's on-call endpoint is paged (identifiers and severity only) and the outcome is audited. An emergency grant serves
 * only the least-privilege support projections a grant already serves; it never opens case content.
 */
import { and, desc, eq, sql } from 'drizzle-orm';
import { withRLSContext } from '@/lib/db/with-rls-context';
import { persistAtomicAudit } from '@/lib/audit/atomic-audit';
import { requireOperationalAdministrator } from '@/lib/operations/control-authority';
import { dispatchOnCallAlert, type OnCallDispatch } from '@/lib/operations/on-call-alert';
import { ueSupportAccessGrants, ueSupportEmergencyAccess, type UeSupportAccessGrant, type UeSupportEmergencyAccess } from '@/db/schema/domains/infrastructure/support-access';
import { requireSupportGrantProgramme } from './support-grant-programme';
import { SupportAccessError } from './support-access-service';

export const MAX_EMERGENCY_ACCESS_MINUTES = 60;
export const EMERGENCY_REVIEW_OUTCOMES = ['appropriate', 'inappropriate', 'inconclusive'] as const;
export type EmergencyReviewOutcome = typeof EMERGENCY_REVIEW_OUTCOMES[number];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The storage guard's refusals, carried to the caller as a reason rather than a database error. */
export class EmergencyAccessError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'EmergencyAccessError';
  }
}

const GUARD_REFUSALS = [
  'UE_SUPPORT_EMERGENCY_PENDING_REQUEST_REQUIRED', 'UE_SUPPORT_EMERGENCY_LIVE_INCIDENT_REQUIRED', 'UE_SUPPORT_EMERGENCY_REVIEW_OVERDUE',
  'UE_SUPPORT_EMERGENCY_UNREVIEWED_LIMIT', 'UE_SUPPORT_EMERGENCY_REVIEWED_ONCE', 'UE_SUPPORT_EMERGENCY_INDEPENDENT_REVIEWER_REQUIRED',
  'UE_SUPPORT_EMERGENCY_ACCESS_STILL_LIVE', 'UE_SUPPORT_EMERGENCY_GRANT_REQUIRED',
] as const;

function guardRefusal(error: unknown): EmergencyAccessError | null {
  const text = error instanceof Error ? `${error.message} ${error.cause instanceof Error ? error.cause.message : ''}` : String(error);
  const code = GUARD_REFUSALS.find((candidate) => text.includes(candidate));
  return code ? new EmergencyAccessError(code) : null;
}

export interface EmergencyAccessRequest {
  organizationId: string;
  requestedBy: string;
  granteeUserId: string;
  incidentId: string;
  justification: string;
  durationMinutes: number;
}

/** Requests an emergency support grant and declares it, in one tenant transaction, then pages on-call and audits the outcome. */
export async function requestEmergencySupportAccess(
  input: EmergencyAccessRequest,
  options: { dispatch?: typeof dispatchOnCallAlert } = {},
): Promise<{ grant: UeSupportAccessGrant; emergency: UeSupportEmergencyAccess; onCall: OnCallDispatch }> {
  const justification = input.justification.trim();
  if (!UUID.test(input.organizationId) || !UUID.test(input.incidentId)) throw new SupportAccessError('invalid_request', 'The organization and the incident must be named by their ids');
  if (!input.granteeUserId?.trim() || input.granteeUserId === input.requestedBy) throw new SupportAccessError('self_approval', 'An emergency request names a grantee other than its requester');
  if (justification.length < 20 || justification.length > 1000) throw new SupportAccessError('invalid_request', 'An emergency needs a justification of 20 to 1000 characters');
  if (!Number.isInteger(input.durationMinutes) || input.durationMinutes < 1 || input.durationMinutes > MAX_EMERGENCY_ACCESS_MINUTES) {
    throw new SupportAccessError('invalid_request', `An emergency window is 1 to ${MAX_EMERGENCY_ACCESS_MINUTES} minutes`);
  }
  let declared: { grant: UeSupportAccessGrant; emergency: UeSupportEmergencyAccess; severity: string };
  try {
    declared = await withRLSContext({ organizationId: input.organizationId, userId: input.requestedBy }, async (tx) => {
      await requireSupportGrantProgramme(tx);
      await requireOperationalAdministrator(tx, { organizationId: input.organizationId, userId: input.requestedBy });
      const [grant] = await tx.insert(ueSupportAccessGrants).values({
        organizationId: input.organizationId, granteeUserId: input.granteeUserId, requestedBy: input.requestedBy, reason: justification,
        durationMinutes: input.durationMinutes, scope: 'read', purpose: 'operational_diagnostics', status: 'requested',
      }).returning();
      await persistAtomicAudit(tx, {
        organizationId: input.organizationId, userId: input.requestedBy, action: 'support_access.requested', resourceType: 'ue_support_access_grants',
        resourceId: grant.id, details: { granteeUserId: input.granteeUserId, scope: 'read', purpose: 'operational_diagnostics', durationMinutes: input.durationMinutes, emergency: true },
      });
      const [emergency] = await tx.insert(ueSupportEmergencyAccess).values({
        organizationId: input.organizationId, grantId: grant.id, incidentId: input.incidentId, justification, declaredBy: input.requestedBy,
        // The guard sets the declaration instant and the review due date on the database clock.
        reviewDueAt: sql`clock_timestamp() + interval '7 days'`,
      }).returning();
      const [incident] = (await tx.execute(sql`SELECT severity FROM ue_operational_incidents WHERE id = ${input.incidentId}::uuid`)) as unknown as Array<{ severity: string }>;
      await persistAtomicAudit(tx, {
        organizationId: input.organizationId, userId: input.requestedBy, action: 'support_access.emergency_declared', resourceType: 'ue_support_emergency_access',
        resourceId: emergency.id, details: { grantId: grant.id, incidentId: input.incidentId, severity: incident?.severity ?? null, reviewDueAt: emergency.reviewDueAt },
      });
      return { grant, emergency, severity: incident?.severity ?? 'unknown' };
    });
  } catch (error) {
    throw guardRefusal(error) ?? error;
  }
  // Paged only after the declaration is committed; a lost page is recorded, never assumed delivered.
  const onCall = await (options.dispatch ?? dispatchOnCallAlert)({
    id: declared.emergency.id, organizationId: input.organizationId, kind: 'support_emergency', severity: declared.severity,
    createdAt: new Date(declared.emergency.declaredAt).toISOString(),
  });
  await withRLSContext({ organizationId: input.organizationId, userId: input.requestedBy }, (tx) => persistAtomicAudit(tx, {
    organizationId: input.organizationId, userId: input.requestedBy, action: 'support_access.emergency_paged', resourceType: 'ue_support_emergency_access',
    resourceId: declared.emergency.id, details: { attempted: onCall.attempted, delivered: onCall.delivered, status: onCall.status, reason: onCall.reason },
  }));
  return { grant: declared.grant, emergency: declared.emergency, onCall };
}

/** The post-event review of an emergency, made once after its access ended, by an administrator independent of it. */
export async function reviewEmergencySupportAccess(input: {
  organizationId: string;
  grantId: string;
  reviewedBy: string;
  outcome: EmergencyReviewOutcome;
  note: string;
}): Promise<UeSupportEmergencyAccess> {
  if (!UUID.test(input.grantId)) throw new SupportAccessError('not_found', 'No such emergency');
  if (!(EMERGENCY_REVIEW_OUTCOMES as readonly string[]).includes(input.outcome)) throw new SupportAccessError('invalid_request', 'Unknown review outcome');
  const note = input.note.trim();
  if (note.length < 10 || note.length > 2000) throw new SupportAccessError('invalid_request', 'A review note of 10 to 2000 characters is required');
  try {
    return await withRLSContext({ organizationId: input.organizationId, userId: input.reviewedBy }, async (tx) => {
      await requireSupportGrantProgramme(tx);
      await requireOperationalAdministrator(tx, { organizationId: input.organizationId, userId: input.reviewedBy });
      const [row] = await tx.update(ueSupportEmergencyAccess)
        .set({ reviewedBy: input.reviewedBy, reviewedAt: sql`clock_timestamp()`, reviewOutcome: input.outcome, reviewNote: note })
        .where(and(eq(ueSupportEmergencyAccess.organizationId, input.organizationId), eq(ueSupportEmergencyAccess.grantId, input.grantId)))
        .returning();
      if (!row) throw new SupportAccessError('not_found', 'No such emergency');
      await persistAtomicAudit(tx, {
        organizationId: input.organizationId, userId: input.reviewedBy, action: 'support_access.emergency_reviewed', resourceType: 'ue_support_emergency_access',
        resourceId: row.id, details: { grantId: input.grantId, outcome: input.outcome },
      });
      return row;
    });
  } catch (error) {
    throw guardRefusal(error) ?? error;
  }
}

/** The organization's emergency declarations, newest first, with whether each review is overdue on the database clock. */
export async function listEmergencySupportAccess(organizationId: string, readerId: string): Promise<Array<UeSupportEmergencyAccess & { reviewOverdue: boolean }>> {
  return withRLSContext({ organizationId, userId: readerId }, async (tx) => {
    await requireOperationalAdministrator(tx, { organizationId, userId: readerId });
    const rows = await tx.select({ row: ueSupportEmergencyAccess, reviewOverdue: sql<boolean>`${ueSupportEmergencyAccess.reviewedAt} IS NULL AND ${ueSupportEmergencyAccess.reviewDueAt} <= clock_timestamp()` })
      .from(ueSupportEmergencyAccess).where(eq(ueSupportEmergencyAccess.organizationId, organizationId))
      .orderBy(desc(ueSupportEmergencyAccess.declaredAt)).limit(200);
    return rows.map(({ row, reviewOverdue }) => ({ ...row, reviewOverdue }));
  });
}
