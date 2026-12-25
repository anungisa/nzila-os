/**
 * Self-service intake client contract (CR-15). Every successful answer carries two independent facts:
 *  - filing.state: `committed` (this request created the case) or `recovered` (an earlier request already had);
 *  - evidence.state: `verified` (decision proof sealed), `pending` (the settlement worker will seal it) or
 *    `reconciliation_required` (an operator must reconcile it), or `not_tracked` (a filing recovered from before decision
 *    proofs were tracked; nothing is claimed about it).
 * The HTTP status follows the evidence: 201 new + verified, 200 recovered + verified, 202 whenever evidence is not yet
 * verified. A non-verified evidence state never asks the member to file again: the case is committed either way.
 */
import { NextResponse } from 'next/server';
import type { DecisionRecord } from '@nzila/decision-core';
import { proofSettlementStatus, type PlatformDecisionSettlement } from '@/lib/audit/platform-decision-obligation';

export type IntakeFilingState = 'committed' | 'recovered';

export function intakeResponse(input: {
  claimId: string;
  claimNumber: string | null;
  filing: IntakeFilingState;
  decision: DecisionRecord | null;
  /** null when no platform obligation applies; then `sealedInFiling` says whether the filing transaction sealed the proof. */
  settlement: PlatformDecisionSettlement | null;
  canonicalProof?: Pick<ReturnType<typeof proofSettlementStatus>, 'state' | 'decisionId'> | null;
  sealedInFiling: boolean;
}) {
  const proof = input.settlement ? proofSettlementStatus(input.settlement) : null;
  const evidenceState = (proof ?? input.canonicalProof)?.state ?? (input.sealedInFiling ? 'verified' : 'not_tracked');
  const replayed = input.filing === 'recovered';
  const status = evidenceState === 'pending' || evidenceState === 'reconciliation_required' ? 202 : replayed ? 200 : 201;
  return NextResponse.json(
    {
      success: true,
      claimId: input.claimId,
      claimNumber: input.claimNumber,
      status: replayed ? 'duplicate' : 'submitted',
      replayed,
      filing: { state: input.filing },
      evidence: {
        state: evidenceState,
        decisionId: (proof ?? input.canonicalProof)?.decisionId ?? input.decision?.id ?? null,
        statusUrl: `/api/cases/${input.claimId}/decision-proof`,
        resubmissionRequired: false,
      },
      decision: input.decision,
      ...(proof ? { proofSettlement: proof } : {}),
      message: replayed ? 'This case was already filed; the original filing is returned.'
        : status !== 202 ? 'Case submitted successfully.'
          : 'Case submitted successfully. Evidence verification is still in progress; you do not need to file again.',
    },
    { status },
  );
}
