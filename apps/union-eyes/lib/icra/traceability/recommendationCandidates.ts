/**
 * CE-02: read-only draft recommendation projection.
 *
 * This is not a publication or adoption authority. The caller supplies reviewer
 * evidence; this function does not attest its truth, identity, consent or custody.
 * No client-provided finding, recommendation text, legacy CTA or approval is accepted.
 */
import { createHash } from 'node:crypto';
import type { ScoringTrace } from '../scoring';
import { deriveFindings, type EvidenceInputs } from '../findings/findingDerivation';
import { canonicalStringify, hashCanonicalScoringPayload } from './canonicalScoringPayload';
import { buildTraceabilityRecord, type TraceabilityRecord } from './traceabilityRecord';

export const RECOMMENDATION_CANDIDATE_VERSION = '1.0.0';

/** Exact finding-rule IDs, not aliases for legacy profile/marketing CTAs. */
const ACTIONS = Object.freeze({
  'rec.starter_kit': 'Review institutional memory and documentation practices',
  'rec.governance_workshop': 'Review governance authority and documentation',
  'rec.continuity_review': 'Review institutional continuity dependencies',
} as const);

export type FindingRecommendationId = keyof typeof ACTIONS;

export interface RecommendationCandidate {
  readonly id: FindingRecommendationId;
  readonly title: string;
  readonly supportingFindingIds: readonly string[];
}

export interface RecommendationCandidateSet {
  readonly version: typeof RECOMMENDATION_CANDIDATE_VERSION;
  readonly assessmentId: string;
  readonly scoringPayloadHash: string;
  readonly status: 'draft_only';
  readonly recommendations: readonly RecommendationCandidate[];
  readonly traceability: TraceabilityRecord;
}

function isFindingRecommendationId(id: string): id is FindingRecommendationId {
  return Object.hasOwn(ACTIONS, id);
}

export function buildRecommendationCandidates(
  trace: ScoringTrace,
  evidence: EvidenceInputs,
): RecommendationCandidateSet {
  const findings = deriveFindings(trace, evidence);
  const byId = new Map<FindingRecommendationId, string[]>();

  for (const finding of findings) {
    for (const id of new Set(finding.recommendationRefs)) {
      if (!isFindingRecommendationId(id)) {
        throw new Error('OCI_UNRECOGNIZED_FINDING_RECOMMENDATION');
      }
      const supporting = byId.get(id) ?? [];
      supporting.push(finding.findingId);
      byId.set(id, supporting);
    }
  }

  const recommendations = Object.freeze(
    [...byId.entries()]
      .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([id, supporting]) => Object.freeze({
        id,
        title: ACTIONS[id],
        supportingFindingIds: Object.freeze(supporting),
      })),
  );

  // Pass the actual projected set, including an explicit empty set. This
  // verifies only this candidate projection, not any external rendered report.
  const traceability = buildTraceabilityRecord(
    trace.assessmentId,
    trace,
    findings,
    new Set(recommendations.map((recommendation) => recommendation.id)),
  );

  if (!traceability.chainIntegrity.intact ||
      traceability.chainIntegrity.everySurfacedRecommendationHasFinding !== true) {
    throw new Error('OCI_RECOMMENDATION_CANDIDATE_INTEGRITY');
  }

  return Object.freeze({
    version: RECOMMENDATION_CANDIDATE_VERSION,
    assessmentId: trace.assessmentId,
    scoringPayloadHash: hashCanonicalScoringPayload(trace),
    status: 'draft_only',
    recommendations,
    traceability,
  });
}

/** Content binding for a server-derived candidate. Not an authority or custody proof. */
export function hashRecommendationCandidateContent(candidate: RecommendationCandidateSet): string {
  return createHash('sha256')
    .update(canonicalStringify({
      domain: 'oci.recommendation-candidate-content.v1',
      candidate,
    }))
    .digest('hex');
}
