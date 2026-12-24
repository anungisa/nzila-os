/**
 * Case Intake API — POST /api/cases/intake
 * 
 * Server-side validated case creation with CUPE vocabulary enforcement
 * and audit trail logging.
 *
 * PR-020: Intake Hardening + Validation + Audit Completion
 */

import { recordIntakeProcedureReviewIn } from '@/lib/procedural-rules/grievance-procedure';
import { NextResponse } from 'next/server';
import { authorizePlatformDecision, inspectPlatformDecisionProof, platformDecisionCaseConflict, PlatformDecisionNotAuthorized, settledDecision, type PlatformDecisionEnvelope } from '@/lib/audit/platform-decision-obligation';
import { decisionProofRegistryEnabled } from '@/lib/audit/decision-proof-registry-mode';
import { enqueueDecisionProof } from '@/lib/audit/decision-proof-registry';
import { decisionProofRegistryPresentIn, inspectRegisteredCaseProofs } from '@/lib/audit/decision-proof-registry-runtime';
import { inspectCanonicalCaseProof, readCanonicalCaseProofsIn } from '@/lib/audit/canonical-case-proof-status';
import { drizzleExecutor } from '@/lib/authority/store/route-adapter';
import { INTAKE_EXPECTED_ORG_HEADER } from '@/lib/client/case-intake-response';
import { intakeResponse } from '@/lib/cases/intake-response';
import { auth } from '@nzila/platform-auth/entra/server';
import { validateIntakeRequest } from '@nzila/cupe-vocabulary';
import { getCaseTypeById } from '@nzila/cupe-vocabulary';
import { withRLSContext } from '@/lib/db/with-rls-context';
import { createClaim } from '@/db/queries/claims-queries';
import { requireCaseFilingCapacity, caseAuthorizationResponse } from '@/lib/cases/case-authorization';
import { persistAtomicAudit } from '@/lib/audit/atomic-audit';
import { logger } from '@/lib/logger';
import { requireEntitlement } from '@/services/platform-economics/entitlement-guard';
import { buildUnionEvidencePack } from '@/lib/evidence';
import { eventBus, AppEvents } from '@/lib/events';
import '@/lib/events/pilot-event-listeners';
import { claims } from '@/db/schema/claims-schema';
import { eq, and } from 'drizzle-orm';
import { getOrganizationIdForUser } from '@/lib/organization-utils';
import { incidentInstant } from '@/lib/cases/incident-instant';
import { enforceDecision, evaluateDecision, type DecisionPolicyEvaluation, type DecisionProofAdapter } from '@nzila/decision-core';
import { intakeIdempotencyHash, intakeRequestIdentityHash, legacyIntakeIdempotencyHash, legacyIntakeMatches, lockClaimIdempotency, parseIntakeIdempotencyKey } from '@/lib/cases/claim-idempotency';
import { randomUUID } from 'node:crypto';
import { currentStateContextEnabled } from '@/lib/auth/canonical-bootstrap';
import { canonicalNarProofAdapter, createCanonicalNarProofAdapter } from '@/lib/audit/canonical-nar-proof';
import { getCanonicalOrganizationContext } from '@/lib/auth/canonical-context';
import { ensureOwnDirectoryProfile } from '@/lib/members/own-directory-profile';

export const dynamic = 'force-dynamic';


/** Rolls the filing transaction back when the verified-authority policy evaluation refuses the intake. */
class IntakeDecisionRefused extends Error {
  constructor(readonly evaluation: DecisionPolicyEvaluation) { super('UE_INTAKE_DECISION_REFUSED'); }
}

/**
 * One canonical organization binding for the whole intake. The filing transaction takes the member's per-principal case-mail
 * authority lock; any step inside it that opened a fresh binding (the canonical evidence pack resolves the actor) would insert a
 * session row behind that same lock and wait on its own transaction. Establishing the binding first means every nested step
 * reuses it. When no binding can be established the handler runs exactly as before and returns its own refusal.
 */
export async function POST(request: Request) {
  if (!currentStateContextEnabled()) return handleIntake(request);
  const { withCanonicalApiContext } = await import('@/lib/auth/canonical-context');
  let established = false;
  try {
    return await withCanonicalApiContext(() => {
      established = true;
      return handleIntake(request);
    });
  } catch (error) {
    // handleIntake never throws (it answers every failure itself), so this is the binding refusing to establish.
    if (established) throw error;
    return handleIntake(request);
  }
}

async function handleIntake(request: Request) {
  try {
    // 1. Auth check
    const { userId, identityProvider, providerSubject } = await auth();
    if (!userId) {
      return NextResponse.json(
        { error: 'AUTH_REQUIRED', message: 'Authentication required.' },
        { status: 401 },
      );
    }
    const orgId = await getOrganizationIdForUser(userId);
    const expectedOrganization = request.headers.get(INTAKE_EXPECTED_ORG_HEADER);
    if (expectedOrganization !== null && expectedOrganization.toLowerCase() !== orgId.toLowerCase()) {
      return NextResponse.json({ error: 'INTAKE_ORGANIZATION_CHANGED',
        message: 'Your active organization changed. Reopen the form before filing.' }, { status: 409 });
    }
    await requireEntitlement(orgId, 'grievance_case_suite');

    // 2. Parse body
    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: 'INVALID_INPUT', message: 'Request body must be valid JSON.' },
        { status: 400 },
      );
    }

    // 3. Validate via CUPE vocabulary schema
    const validation = validateIntakeRequest(body);
    if (!validation.success) {
      return NextResponse.json(
        {
          error: 'VALIDATION_ERROR',
          message: 'Intake validation failed.',
          details: validation.errors,
        },
        { status: 400 },
      );
    }

    const data = validation.data!;
    const canonical = currentStateContextEnabled();
    const registry = !canonical && decisionProofRegistryEnabled();
    {
      // Self-service intake always files for the authenticated member, in every deployment mode. The client may still
      // send its verified Entra object id; a caller-supplied member id can never select another principal.
      const ownEntraObjectId = identityProvider === 'entra'
        ? providerSubject?.split(':')[1] : undefined;
      if (data.memberId !== userId && (!ownEntraObjectId || data.memberId !== ownEntraObjectId)) {
        return NextResponse.json({ error: 'MEMBER_IDENTITY_MISMATCH',
          message: 'Self-service intake must use the authenticated member.' }, { status: 403 });
      }
      data.memberId = userId;
    }
    const proofAdapter = canonicalNarProofAdapter;
    // The decision is only ever evaluated with the authority the filing transaction has verified for this actor
    // (requireCaseFilingCapacity). No proof is written before that verification: the approved proof is finalized inside
    // the filing transaction (canonical), or the filing commits a proof obligation that is settled idempotently in the
    // separate platform NAR ledger (non-canonical). A refusal is recorded as a refusal.
    const decisionRequest = (resourceId: string, grantedScope: readonly string[]) => ({
      decisionType: 'union.grievance.intake.submitted', organizationId: orgId, resourceId,
      actor: { id: userId, type: 'user' as const, authorityScope: grantedScope },
      authorityScope: grantedScope,
      input: { memberId: data.memberId, caseType: data.caseType, incidentDate: data.incidentDate,
        title: data.title, priority: data.priority },
      policy: { id: 'labour.grievance.intake', version: '1.0.0', domain: 'labour' as const },
      actionType: 'claim:intake',
    });
    const finalizeIntake = (resourceId: string, grantedScope: readonly string[], adapter: DecisionProofAdapter = proofAdapter) =>
      enforceDecision({ ...decisionRequest(resourceId, grantedScope), proofAdapter: adapter, emitAuditPayload: true });

    // 4. Auto-set severity from case type defaults if not provided
    let severity = data.severity;
    if (!severity) {
      const caseType = getCaseTypeById(data.caseType);
      severity = caseType?.defaultSeverity ?? 'moderate';
    }

    // 4b. Request identity (CR-14): a client-named request (Idempotency-Key) or, without one, the version 2 content
    // identity; a keyless submission also recovers an identical filing committed under the version 1 hash.
    const parsedKey = parseIntakeIdempotencyKey(request.headers.get('idempotency-key'));
    if ('invalid' in parsedKey) {
      return NextResponse.json({ error: 'INVALID_IDEMPOTENCY_KEY',
        message: 'Idempotency-Key must be 8-128 characters of letters, digits, ".", "_", ":" or "-".' }, { status: 400 });
    }
    const requestKey = parsedKey.key;
    const payloadHash = intakeIdempotencyHash(orgId, { ...data, severity: data.severity });
    const idempotencyHash = requestKey ? intakeRequestIdentityHash(orgId, userId, requestKey) : payloadHash;
    const legacyHash = requestKey ? null : legacyIntakeIdempotencyHash(orgId, data);
    const directoryContact = canonical
      ? await getCanonicalOrganizationContext({ expectedActorUserId: userId, organizationId: orgId }) : null;

    // 5. One transaction: verify filing capacity, serialize identical submissions, replay or create, and seal.
    const outcome = await withRLSContext(async (tx) => {
      // Filing is open to any active member of the organization; it opens a case for themselves and grants nothing else.
      await requireCaseFilingCapacity(tx, { userId, organizationId: orgId }, 'member');
      const grantedScope = ['grievance:create'] as const;
      if (directoryContact) await ensureOwnDirectoryProfile(tx, directoryContact);
      for (const hash of [idempotencyHash, legacyHash].filter((h): h is string => Boolean(h)).sort()) {
        await lockClaimIdempotency(tx, hash);
      }
      const replayColumns = { claimId: claims.claimId, claimNumber: claims.claimNumber, metadata: claims.metadata };
      const recover = async (existing: Pick<typeof claims.$inferSelect, 'claimId' | 'claimNumber' | 'metadata'>) => {
        const scope = { organizationId: orgId, claimId: existing.claimId };
        const registryPresent = await decisionProofRegistryPresentIn(tx);
        const canonicalProofs = canonical ? await readCanonicalCaseProofsIn(tx, scope) : [];
        return { kind: 'replay' as const, existing, registryPresent, canonicalProofs };
      };
      const [existing] = await tx.select(replayColumns).from(claims)
        .where(and(eq(claims.idempotencyHash, idempotencyHash), eq(claims.organizationId, orgId))).limit(1);
      // A replay returns the original filing and never re-emits its decision.
      if (existing) {
        const storedPayload = (existing.metadata as Record<string, unknown> | null)?.payload_hash;
        if (requestKey && storedPayload !== payloadHash) return { kind: 'conflict' as const };
        return recover(existing);
      }
      if (legacyHash) {
        const [legacy] = await tx.select({ ...replayColumns, description: claims.description, location: claims.location,
          desiredOutcome: claims.desiredOutcome, isAnonymous: claims.isAnonymous, priority: claims.priority,
          witnessDetails: claims.witnessDetails }).from(claims)
          .where(and(eq(claims.idempotencyHash, legacyHash), eq(claims.organizationId, orgId))).limit(1);
        if (legacy && legacyIntakeMatches(legacy, data, severity)) return recover(legacy);
      }

      if (!canonical && (!registry || !await decisionProofRegistryPresentIn(tx))) {
        throw new Error('UE_DECISION_PROOF_DURABLE_ENROLLMENT_NOT_ADMITTED');
      }

      // The claim id is chosen here so the decision is evaluated, and its envelope frozen, against the real resource.
      const claimId = randomUUID();
      let envelope: PlatformDecisionEnvelope | null = null;
      if (canonical) {
        const evaluation = evaluateDecision(decisionRequest(claimId, grantedScope));
        if (!evaluation.allowed) throw new IntakeDecisionRefused(evaluation);
      } else {
        try {
          envelope = authorizePlatformDecision('union.grievance.intake.submitted', idempotencyHash,
            decisionRequest(claimId, grantedScope), { operation: 'POST /api/cases/intake' });
        } catch (error) {
          if (error instanceof PlatformDecisionNotAuthorized) throw new IntakeDecisionRefused(error.evaluation);
          throw error;
        }
      }

      const newClaim = await createClaim(
        {
          claimId,
          organizationId: orgId,
          memberId: data.memberId,
          claimType: mapCaseTypeToClaimType(data.caseType),
          priority: data.priority as 'low' | 'medium' | 'high' | 'critical',
          description: data.description,
          incidentDate: incidentInstant(data.incidentDate),
          location: data.location,
          desiredOutcome: data.desiredOutcome ?? '',
          isAnonymous: data.isAnonymous,
          witnessDetails: data.witnesses ?? null,
          witnessesPresent: Boolean(data.witnesses),
          status: 'submitted',
          idempotencyHash,
          metadata: {
            title: data.title,
            severity,
            intake_validated: true,
            intake_version: '2.0',
            idempotency_version: requestKey ? 3 : 2,
            request_identity: requestKey ? 'client_key' : 'content',
            payload_hash: payloadHash,
            ...(envelope ? { decision_proof: envelope } : {}),
          },
        },
        tx,
      );
      await recordIntakeProcedureReviewIn(tx, { organizationId: orgId, userId, caseKind: 'claim' }, newClaim.claimId);
      const canonicalDecision = canonical
        ? await finalizeIntake(newClaim.claimId, grantedScope, createCanonicalNarProofAdapter(tx)) : null;
      if (canonicalDecision && !canonicalDecision.allowed) throw new Error('UE_INTAKE_DECISION_REJECTED');
      // The claim and this record commit together. A failed audit rolls the intake back.
      await persistAtomicAudit(tx, {
        organizationId: orgId,
        userId,
        // The database requires every new case's creation audit (ue_check_claim_journal_audit): claim.create, in this transaction.
        action: 'claim.create',
        resourceType: 'claims',
        resourceId: newClaim.claimId,
        details: {
          event: 'CASE_INTAKE_SUBMITTED',
          route: '/api/cases/intake',
          caseType: data.caseType,
          priority: data.priority,
          severity,
          title: data.title,
          isAnonymous: data.isAnonymous,
        },
      });
      if (registry && envelope) await enqueueDecisionProof(drizzleExecutor(tx), {
        organizationId: orgId, claimId: newClaim.claimId, operation: 'intake', actorId: userId,
      }, envelope);
      // Canonical sealing shares the live claim transaction; failures roll back the
      // case, decision proof and audit instead of leaving a successful orphan intake.
      if (canonical) await buildUnionEvidencePack({
        actionType: 'CASE_INTAKE_SUBMITTED', orgId, actorId: userId,
        artifacts: [{ type: 'case_intake', data: { claimId: newClaim.claimId,
          claimNumber: newClaim.claimNumber, caseType: data.caseType, severity } }],
      });
      // Bounded: whether this is the member's first case needs at most two ids, read in the filing's own snapshot.
      const memberCases = await tx.select({ claimId: claims.claimId }).from(claims)
        .where(and(eq(claims.memberId, data.memberId), eq(claims.organizationId, orgId))).limit(2);
      return { kind: 'created' as const, claim: newClaim, canonicalDecision, envelope, isFirst: memberCases.length <= 1 };
    }).catch(async (error: unknown) => {
      if (!(error instanceof IntakeDecisionRefused)) throw error;
      // A noncanonical refusal is an unfinalized evaluation, not authority to mint historical proof.
      // Canonical refusal recording keeps its existing governed adapter and does not create a case.
      const refusal = canonical ? await finalizeIntake('pending', error.evaluation.authority.granted) : error.evaluation;
      return { kind: 'refused' as const, refusal };
    });

    if (outcome.kind === 'refused') {
      return NextResponse.json(
        {
          error: 'DECISION_VALIDATION_FAILED',
          message: 'Decision validation failed before case creation.',
          decision: outcome.refusal.decision,
          ...('finalized' in outcome.refusal ? { finalized: false } : {}),
        },
        { status: 422 },
      );
    }

    if (outcome.kind === 'conflict') {
      return NextResponse.json({ error: 'IDEMPOTENCY_KEY_REUSED',
        message: 'This Idempotency-Key was already used for a different submission.' }, { status: 409 });
    }

    if (outcome.kind === 'replay') {
      const legacyEnvelope = (outcome.existing.metadata as Record<string, unknown> | null)?.decision_proof;
      const registered = outcome.registryPresent
        ? (await inspectRegisteredCaseProofs(orgId, outcome.existing.claimId, 'intake')).get('intake') : null;
      // Persisted metadata does not establish original authorization. Replays only verify existing evidence;
      // new transaction-bound obligations are settled by the registered lane or their original committing request.
      const historical = registered ? null : platformDecisionCaseConflict(legacyEnvelope, {
        organizationId: orgId, claimId: outcome.existing.claimId, decisionType: 'union.grievance.intake.submitted',
      }) ?? await inspectPlatformDecisionProof(legacyEnvelope, { requireProviderObject: true });
      const platformProof = registered ?? (historical?.status === 'pending'
        ? { status: 'reconciliation_required' as const, decisionId: historical.decisionId,
          reason: 'UNAUTHENTICATED_METADATA_WITHOUT_LEDGER_RECORD' } : historical);
      const canonicalProof = await inspectCanonicalCaseProof(outcome.canonicalProofs, 'intake', {
        organizationId: orgId, claimId: outcome.existing.claimId,
      });
      const settlement = (canonicalProof && platformProof) || (!canonicalProof && !platformProof && canonical)
        ? { status: 'reconciliation_required' as const, decisionId: null, reason: 'CANONICAL_INTAKE_PROOF_UNRESOLVED' }
        : platformProof;
      return intakeResponse({ claimId: outcome.existing.claimId, claimNumber: outcome.existing.claimNumber,
        filing: 'recovered', decision: settlement ? settledDecision(settlement) : null, settlement,
        canonicalProof: settlement ? null : canonicalProof, sealedInFiling: false });
    }

    const { claim, canonicalDecision } = outcome;
    logger.info('Case intake submitted', {
      claimId: claim.claimId,
      claimNumber: claim.claimNumber,
      caseType: data.caseType,
      priority: data.priority,
    });

    // Evidence: tamper-proof case intake trail
    if (!canonical) await buildUnionEvidencePack({
      actionType: 'CASE_INTAKE_SUBMITTED',
      orgId: orgId,
      actorId: userId,
      artifacts: [{ type: 'case_intake', data: { claimId: claim.claimId, claimNumber: claim.claimNumber, caseType: data.caseType, severity } }],
    }).catch((err) => logger.warn('Evidence pack failed', { error: String(err), actionType: 'CASE_INTAKE_SUBMITTED' }))

    // 7. Pilot observability: emit case-created event
    eventBus.emit(AppEvents.CLAIM_CREATED, {
      claimId: claim.claimId,
      organizationId: orgId,
      createdBy: userId,
      type: data.caseType,
      isFirst: outcome.isFirst,
    }, { organizationId: orgId, userId });

    // An enrolled obligation belongs to the leased worker, not this request.
    if (!canonicalDecision) {
      if (!outcome.envelope) throw new Error('UE_DECISION_PROOF_ENVELOPE_REQUIRED');
      const settlement = { status: 'pending' as const, decisionId: outcome.envelope.decisionId };
      return intakeResponse({ claimId: claim.claimId, claimNumber: claim.claimNumber, filing: 'committed',
        decision: settlement ? settledDecision(settlement) ?? outcome.envelope?.decision ?? null : null, settlement,
        sealedInFiling: false });
    }

    return intakeResponse({ claimId: claim.claimId, claimNumber: claim.claimNumber, filing: 'committed',
      decision: canonicalDecision.decision, settlement: null, sealedInFiling: true });
  } catch (error) {
    const refused = caseAuthorizationResponse(error);
    if (refused) return refused;
    // An organization without the module is refused, not reported as a server fault.
    if ((error as { code?: unknown } | null)?.code === 'ENTITLEMENT_REQUIRED') {
      return NextResponse.json({ error: 'ENTITLEMENT_REQUIRED', message: 'Module access denied' }, { status: 403 });
    }
    logger.error('Case intake failed', error as Error);
    return NextResponse.json(
      { error: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' },
      { status: 500 },
    );
  }
}

/**
 * Map CUPE vocabulary case type IDs to the database claim_type enum values.
 * The DB uses a more granular set; we map the CUPE top-level types to the
 * nearest DB enum value.
 */
function mapCaseTypeToClaimType(
  cupeType: string,
): 'grievance_discipline' | 'grievance_schedule' | 'grievance_pay' | 'workplace_safety' |
   'discrimination_age' | 'discrimination_gender' | 'discrimination_race' |
   'discrimination_disability' | 'discrimination_other' |
   'harassment_sexual' | 'harassment_workplace' | 'wage_dispute' |
   'contract_dispute' | 'retaliation' | 'wrongful_termination' | 'other' |
   'harassment_verbal' | 'harassment_physical' {
  const mapping: Record<string, string> = {
    discipline: 'grievance_discipline',
    harassment: 'harassment_workplace',
    discrimination: 'discrimination_other',
    wage_dispute: 'wage_dispute',
    benefits_denial: 'grievance_pay',
    recall_rehire: 'wrongful_termination',
    safety: 'workplace_safety',
    contracting: 'contract_dispute',
    dues: 'grievance_pay',
    other: 'other',
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (mapping[cupeType] ?? 'other') as any;
}
