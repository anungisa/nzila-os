import { currentStateContextEnabled } from '@/lib/auth/canonical-bootstrap';
import { createCanonicalNarProofAdapter } from '@/lib/audit/canonical-nar-proof';
import { currentBinding, transferPrimaryProcedureIn } from '@/lib/procedural-rules/grievance-procedure';
import { FACT_KINDS, ProcedureBindingInputSchema, type FactKind } from '@/lib/procedural-rules/definition-schema';
import { prepareGrievanceWorkflowIn } from '@/lib/procedural-rules/case-workflow';
import { CASE_HANDLER_ROLES } from '@/lib/cases/case-role-access';
/**
 * POST /api/cases/[caseId]/escalate
 *
 * Escalate a claim to a formal grievance — creates a linked grievance record
 * and marks the claim as resolved/escalated.
 */

import { NextResponse } from 'next/server';
import { createHash } from 'node:crypto';
import { authorizePlatformDecision, inspectPlatformDecisionProof, platformDecisionCaseConflict, PlatformDecisionNotAuthorized, settledDecision, proofSettlementStatus, type PlatformDecisionSettlement } from '@/lib/audit/platform-decision-obligation';
import { z } from 'zod';
import { withApi } from '@/lib/api/framework';
import { claims } from '@/db/schema';
import { grievances } from '@/db/schema/domains/claims/grievances';
import { grievanceEvents } from '@/db/schema/domains/claims/grievance-lifecycle';
import { eq, and, sql } from 'drizzle-orm';
import { persistAtomicAudit } from '@/lib/audit/atomic-audit';
import { withRLSContext } from '@/lib/db/with-rls-context';
import { completePrimaryFormalizationIn } from '@/lib/cases/formalization';
import { enforceDecision } from '@nzila/decision-core';
import { canonicalStringify } from '@nzila/nar';
import { drizzleExecutor,kernelDeps } from '@/lib/authority/store/route-adapter';
import { ensureCaseAuthorityScope,bindCaseGrievanceMirror } from '@/lib/authority/store/case-scope';
import { caseReferenceScope, getCaseActor, findReadableCase } from '@/lib/cases/case-authorization';
import { ESCALATION_RECEIPT_VERSION, readCanonicalEscalationReceiptIn, verifyCanonicalEscalationReceipt } from '@/lib/cases/escalation-receipt';
import { decisionProofRegistryEnabled } from '@/lib/audit/decision-proof-registry-mode';
import { enqueueDecisionProof } from '@/lib/audit/decision-proof-registry';
import { decisionProofRegistryPresentIn, inspectRegisteredCaseProofs } from '@/lib/audit/decision-proof-registry-runtime';

export const dynamic = 'force-dynamic';

/** Map claim types to grievance types */
const claimTypeToGrievanceType: Record<string, string> = {
  grievance_discipline: 'discipline',
  grievance_pay: 'individual',
  grievance_schedule: 'individual',
  grievance_benefits: 'individual',
  grievance_leave: 'individual',
  workplace_safety: 'safety',
  discrimination_age: 'discrimination',
  discrimination_gender: 'discrimination',
  discrimination_race: 'discrimination',
  discrimination_disability: 'discrimination',
  discrimination_other: 'discrimination',
  harassment_sexual: 'harassment',
  harassment_workplace: 'harassment',
  harassment_verbal: 'harassment',
  harassment_physical: 'harassment',
  wage_dispute: 'contract',
  contract_dispute: 'contract',
  retaliation: 'discipline',
  wrongful_termination: 'termination',
  other: 'other',
};

class EscalationRefused extends Error {}

const escalateSchema = z.object({
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
  notes: z.string().max(2000).optional(),
  cbaArticle: z.string().max(100).optional(),
  agreementId: z.string().uuid().optional(),
  prepareForFiling: z.boolean().optional().default(false),
  procedureBinding: ProcedureBindingInputSchema.optional(),
  procedureFacts: z.array(z.object({ kind: z.enum(FACT_KINDS as [FactKind, ...FactKind[]]), payload: z.record(z.string(), z.unknown()) }).strict()).max(200).optional(),
});

export const POST = withApi(
  {
    auth: { required: true, roles: [...CASE_HANDLER_ROLES] },
    entitlement: 'grievance_case_suite',
    openapi: {
      tags: ['Cases'],
      summary: 'Escalate a claim to a formal grievance',
      description:
        'Creates a linked grievance record from an existing claim and marks the claim as resolved.',
    },
  },
  async (ctx) => {
    const caseId = ctx.params.caseId;
    if (!caseId) {
      return NextResponse.json(
        { success: false, error: 'Missing case ID' },
        { status: 400 },
      );
    }

    const body = await ctx.request.json();
    const parsed = escalateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: 'Invalid input', details: parsed.error.flatten() },
        { status: 400 },
      );
    }

    if (!ctx.organizationId) {
      return NextResponse.json(
        { success: false, error: 'Organization context required' },
        { status: 403 },
      );
    }

    const actor = await getCaseActor();
    const { priority, notes, cbaArticle, agreementId, prepareForFiling, procedureBinding, procedureFacts } = parsed.data;
    const orgId = actor.organizationId;
    const canonical = currentStateContextEnabled();
    const registry = !canonical && decisionProofRegistryEnabled();
    const escalateInTransaction = () => withRLSContext(async (tx) => {
      const [lockedClaim] = await tx.select().from(claims)
        .where(caseReferenceScope(orgId, caseId)).limit(1).for('update');
      if (!lockedClaim) return { kind: 'not_found' as const };
      const existingMeta = (lockedClaim.metadata as Record<string, unknown> | null) ?? {};
      if (['resolved', 'closed'].includes(lockedClaim.status)) {
        const internal = await findReadableCase(tx, actor, lockedClaim.claimId, false, 'case:read_internal');
        if (!internal) return { kind: 'not_found' as const };
        if (lockedClaim.resolutionOutcome !== 'escalated_to_grievance') return { kind: 'closed' as const };
        const [mirror] = await tx.select({
          id: grievances.id, grievanceNumber: grievances.grievanceNumber, status: grievances.status, type: grievances.type,
        }).from(grievances).where(and(
          eq(grievances.id, lockedClaim.claimId), eq(grievances.organizationId, orgId),
          sql`EXISTS (SELECT 1 FROM public.case_authority_scopes
            WHERE organization_id = ${orgId}::uuid AND case_id = ${lockedClaim.claimId}::uuid AND claim_id = case_id
              AND grievance_id IS NULL AND grievance_mirror_id = case_id AND mirror_recorded_at IS NOT NULL)`,
        )).limit(1);
        if (!mirror) throw new EscalationRefused('The committed continuation requires reconciliation.');
        const registryPresent = await decisionProofRegistryPresentIn(tx);
        const readback = canonical ? await readCanonicalEscalationReceiptIn(tx, { organizationId: orgId, claimId: lockedClaim.claimId }) : null;
        return { kind: 'recovered' as const, claimId: lockedClaim.claimId, grievance: mirror, envelope: existingMeta.escalationDecisionProof,
          registryPresent, readback };
      }
      const authorized = await findReadableCase(tx, actor, lockedClaim.claimId, false, 'case:transition');
      if (!authorized) return { kind: 'not_found' as const };
      const [existing]=await tx.select({id:grievances.id}).from(grievances).where(eq(grievances.id,lockedClaim.claimId)).limit(1);
      if(existing)throw new EscalationRefused('A grievance already uses this case identity. Reconcile it before escalating.');
      if (!canonical && (!registry || !await decisionProofRegistryPresentIn(tx))) {
        throw new Error('UE_DECISION_PROOF_DURABLE_ENROLLMENT_NOT_ADMITTED');
      }
      // The canonical parent stays the original claim. This empty binding grants no
      // jurisdiction or party powers and cannot overwrite an adopted scope.
      await ensureCaseAuthorityScope(drizzleExecutor(tx),kernelDeps,{organizationId:actor.organizationId,caseId:lockedClaim.claimId,actorUserId:actor.userId});
      const primaryBinding = await currentBinding(tx, { ...actor, caseKind: 'claim' }, lockedClaim.claimId);
      const [g] = await tx
        .insert(grievances)
        .values({
          id: lockedClaim.claimId,
          grievanceNumber: `GRV-${Date.now()}-${crypto.randomUUID().slice(0,8)}`,
          type: (claimTypeToGrievanceType[lockedClaim.claimType ?? 'other'] ?? 'other') as 'individual',
          title: lockedClaim.description?.substring(0, 500) ?? 'Escalated from case queue',
          description: lockedClaim.description ?? '',
          priority: (priority ?? lockedClaim.priority ?? 'medium') as 'medium',
          status: 'draft',
          cbaId: agreementId ?? procedureBinding?.agreementId ?? primaryBinding?.agreement_id ?? null,
          representedMemberUserId: lockedClaim.memberId,
          incidentDate: lockedClaim.incidentDate,
          filedDate: null,
          cbaArticle: cbaArticle ?? undefined,
          organizationId: orgId,
          createdBy: actor.userId,
          relatedGrievanceIds: undefined,
        })
        .returning();

      await bindCaseGrievanceMirror(drizzleExecutor(tx),kernelDeps,{organizationId:actor.organizationId,caseId:lockedClaim.claimId,actorUserId:actor.userId});

      // Store the link in the claim's metadata
      await tx
        .update(claims)
        .set({
          resolutionOutcome: 'escalated_to_grievance',
          updatedAt: new Date(),
          metadata: {
            ...existingMeta,
            escalatedGrievanceId: g.id,
            escalatedGrievanceNumber: g.grievanceNumber,
            escalationKernelIdentity: lockedClaim.claimId,
          },
        })
        .where(and(eq(claims.claimId, lockedClaim.claimId), eq(claims.organizationId, orgId)));

      const procedure = await transferPrimaryProcedureIn(tx, actor, lockedClaim.claimId, procedureBinding, procedureFacts ?? []);
      if (!prepareForFiling) {
        const prepared = await prepareGrievanceWorkflowIn(tx, actor, { id: g.id, status: 'draft', type: g.type, isGroupGrievance: g.isGroupGrievance }, 'filed');
        if (!prepared.allowed) throw new EscalationRefused('The formal grievance requires procedural review before filing. Prepare a draft to retain evidence for review.');
        await tx.update(grievances).set({ status: 'filed', filedDate: new Date(), updatedAt: new Date() }).where(and(eq(grievances.id,g.id),eq(grievances.organizationId,orgId)));
        g.status = 'filed';
        await tx.insert(grievanceEvents).values({ grievanceId:g.id,eventType:'status_changed',actorUserId:actor.userId,notes:'Status changed: draft → filed' });
        await persistAtomicAudit(tx,{organizationId:orgId,userId:actor.userId,action:'grievance.status_change',resourceType:'grievances',resourceId:g.id,details:{previousState:{status:'draft'},newState:{status:'filed'},purpose:'governed_primary_formal_referral'}});
      }

      // Insert lifecycle event
      await tx.insert(grievanceEvents).values({
        grievanceId: g.id,
        eventType: 'created',
        actorUserId: actor.userId,
        notes: `Escalated from case ${lockedClaim.claimNumber ?? caseId}.`,
      });

      const operation = 'POST /api/cases/[caseId]/escalate';
      const request = {
        decisionType: 'union.case.escalated',
        organizationId: orgId,
        resourceId: lockedClaim.claimId,
        actor: { id: actor.userId, type: 'user' as const, role: actor.role, authorityScope: ['case:escalate'] },
        authorityScope: ['case:escalate'],
        input: {
          caseId: lockedClaim.claimId,
          reason: 'governed_primary_formal_referral',
          authority: (authorized.authority ?? []).map(({ kind, id }) => ({ kind, id })),
          requestDigest: createHash('sha256').update(canonicalStringify(parsed.data)).digest('hex'),
          sourceStatus: lockedClaim.status,
          grievanceId: g.id,
          grievanceNumber: g.grievanceNumber,
          agreementId: g.cbaId,
          procedureBindingId: procedure?.bindingId ?? null,
          priority: g.priority,
          formalStatus: g.status,
        },
        policy: { id: 'labour.case.escalation', version: '1.0.0', domain: 'labour' },
        actionType: 'case:escalate',
      };
      const envelope = canonical ? null
        : authorizePlatformDecision(request.decisionType, lockedClaim.claimId, request, { operation });
      const canonicalDecisionId = canonical ? crypto.randomUUID() : undefined;
      if (envelope) {
        await tx.update(claims).set({
          metadata: sql`coalesce(${claims.metadata}, '{}'::jsonb) || ${JSON.stringify({ escalationDecisionProof: envelope })}::jsonb`,
        }).where(and(eq(claims.claimId, lockedClaim.claimId), eq(claims.organizationId, orgId)));
      }
      await completePrimaryFormalizationIn(tx, actor, lockedClaim.claimId);

      // The grievance, the claim's resolution and the audit record commit together.
      await persistAtomicAudit(tx, {
        organizationId: orgId,
        userId: actor.userId,
        action: 'case.escalate_to_grievance',
        resourceType: 'claims',
        resourceId: lockedClaim.claimId,
        details: {
          claimNumber: lockedClaim.claimNumber,
          grievanceId: g.id,
          grievanceNumber: g.grievanceNumber,
          kernelIdentity: lockedClaim.claimId,
          reason: notes ?? null,
          ...(envelope ? { escalationDecisionId: envelope.decisionId } : {}),
          ...(canonicalDecisionId ? {
            escalationDecisionId: canonicalDecisionId, receiptVersion: ESCALATION_RECEIPT_VERSION, formalStatus: g.status,
          } : {}),
        },
      });
      if (registry && envelope) await enqueueDecisionProof(drizzleExecutor(tx), {
        organizationId: orgId, claimId: lockedClaim.claimId, operation: 'escalation', actorId: actor.userId,
      }, envelope);

      const canonicalDecision = canonical ? await enforceDecision({
        ...request, decisionId: canonicalDecisionId, proofAdapter: createCanonicalNarProofAdapter(tx), emitAuditPayload: true,
      }) : null;
      if (canonicalDecision && (!canonicalDecision.allowed || canonicalDecision.decision.id !== canonicalDecisionId || !canonicalDecision.decision.proof?.verified)) {
        throw new EscalationRefused('The escalation decision proof was refused.');
      }
      return { kind: 'committed' as const, claimId: lockedClaim.claimId, grievance: g, canonicalDecision, envelope };
    });

    let escalationResult: Awaited<ReturnType<typeof escalateInTransaction>>;
    try {
      escalationResult = await escalateInTransaction();
    } catch (error) {
      if (error instanceof EscalationRefused) {
        return NextResponse.json({ success: false, error: error.message }, { status: 422 });
      }
      if (error instanceof PlatformDecisionNotAuthorized) {
        return NextResponse.json({ success: false, error: 'Decision validation failed', decision: error.evaluation.decision }, { status: 422 });
      }
      throw error;
    }

    if (escalationResult.kind === 'not_found') return NextResponse.json({ success: false, error: 'Claim not found' }, { status: 404 });
    if (escalationResult.kind === 'closed') return NextResponse.json({ success: false, error: 'Claim is already resolved or closed' }, { status: 400 });
    const { claimId, grievance } = escalationResult;
    const recovered = escalationResult.kind === 'recovered';
    let escalationReceipt = escalationResult.kind === 'recovered' && canonical
      ? await verifyCanonicalEscalationReceipt(escalationResult.readback) : null;
    let settlement: PlatformDecisionSettlement | null = null;
    if (escalationResult.kind === 'recovered') {
      if (escalationResult.registryPresent) {
        settlement = (await inspectRegisteredCaseProofs(orgId, claimId, 'escalation')).get('escalation') ?? null;
      }
      settlement ??= platformDecisionCaseConflict(escalationResult.envelope, {
        organizationId: orgId, claimId, decisionType: 'union.case.escalated',
      }) ?? await inspectPlatformDecisionProof(escalationResult.envelope, { requireProviderObject: true });
      if (settlement?.status === 'pending' && !escalationResult.registryPresent) {
        settlement = { status: 'reconciliation_required', decisionId: settlement.decisionId, reason: 'UNAUTHENTICATED_METADATA_WITHOUT_LEDGER_RECORD' };
      }
      if (escalationReceipt && settlement) {
        escalationReceipt = null;
        settlement = { status: 'reconciliation_required', decisionId: null, reason: 'ESCALATION_PROOF_SOURCES_CONFLICT' };
      }
      if (!canonical && !settlement) {
        settlement = { status: 'reconciliation_required', decisionId: null, reason: 'ESCALATION_ENVELOPE_MISSING' };
      }
    } else if (escalationResult.kind === 'committed' && escalationResult.envelope) {
      settlement = { status: 'pending', decisionId: escalationResult.envelope.decisionId };
    }
    const evidence = settlement ? proofSettlementStatus(settlement) : recovered && canonical
      ? escalationReceipt ? { state: 'verified', status: 'recorded', decisionId: escalationReceipt.decisionId, auditRecordId: escalationReceipt.proofAuditId }
        : { state: 'reconciliation_required', status: 'reconciliation_required', decisionId: null, resubmissionRequired: false }
      : null;
    const response = {
      claim: { claimId, status: 'resolved', resolutionOutcome: 'escalated_to_grievance' },
      grievance: {
        id: grievance.id,
        grievanceNumber: grievance.grievanceNumber,
        status: grievance.status,
        type: grievance.type,
      },
      decision: escalationResult.kind !== 'committed' ? null : escalationResult.canonicalDecision?.decision
        ?? (settlement ? settledDecision(settlement) ?? escalationResult.envelope?.decision ?? null : null),
      ...(recovered ? { replayed: true } : {}),
      ...(escalationReceipt ? { escalationReceipt } : {}),
      ...(evidence ? { decisionProof: evidence } : {}),
    };
    // The escalation committed; an unsettled proof is reported as pending, never as a failed escalation.
    return evidence && evidence.state !== 'verified' ? NextResponse.json(response, { status: 202 }) : response;
  },
);
