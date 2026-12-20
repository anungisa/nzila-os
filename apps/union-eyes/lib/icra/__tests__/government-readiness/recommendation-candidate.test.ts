import { describe, expect, it } from 'vitest';

import { buildUniformAnswers } from '../../../integration/__fixtures__/ociFixtures';
import { scoreAssessment } from '../../scoring';
import { buildRecommendationCandidates, hashRecommendationCandidateContent } from '../../traceability/recommendationCandidates';
import type { EvidenceInputs } from '../../findings/findingDerivation';

const evidence: EvidenceInputs = {
  evidenceByTheme: {
    undocumented_succession_authority: 'DOCUMENTED',
    institutional_memory_concentration: 'DOCUMENTED',
    board_oversight_gap: 'DOCUMENTED',
    no_continuity_plan: 'DOCUMENTED',
  },
};

describe('OCI recommendation candidate boundary', () => {
  it('derives exact canonical references and supporting findings from evidence, never adoption', () => {
    const { trace } = scoreAssessment('candidate-a', buildUniformAnswers(1));
    const result = buildRecommendationCandidates(trace, evidence);
    expect(result.assessmentId).toBe('candidate-a');
    expect(result.status).toBe('draft_only');
    expect(result.recommendations.length).toBeGreaterThan(0);
    expect(result.traceability.chainIntegrity.everySurfacedRecommendationHasFinding).toBe(true);
    const ids = result.recommendations.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const recommendation of result.recommendations) {
      expect(recommendation.supportingFindingIds.length).toBeGreaterThan(0);
      expect(recommendation.supportingFindingIds).toEqual(
        result.traceability.findings.filter((f) => f.recommendationRefs.includes(recommendation.id)).map((f) => f.findingId),
      );
      expect(Object.isFrozen(recommendation.supportingFindingIds)).toBe(true);
    }
    expect(Object.isFrozen(result.recommendations)).toBe(true);
    expect(Object.isFrozen(result)).toBe(true);
  });

  it('does not invent evidence or substitute band-derived recommendations', () => {
    const { trace } = scoreAssessment('candidate-empty', buildUniformAnswers(0));
    const result = buildRecommendationCandidates(trace, { evidenceByTheme: {} });
    expect(result.recommendations).toEqual([]);
    expect(result.traceability.findings).toEqual([]);
    expect(result.status).toBe('draft_only');
  });

  it('is deterministic and binds candidates to the substantive scoring payload', () => {
    const first = scoreAssessment('candidate-scope', buildUniformAnswers(1)).trace;
    const replay = scoreAssessment('candidate-scope', buildUniformAnswers(1)).trace;
    const other = scoreAssessment('candidate-other', buildUniformAnswers(1)).trace;
    const a = buildRecommendationCandidates(first, evidence);
    expect(a).toEqual(buildRecommendationCandidates(replay, evidence));
    expect(a.scoringPayloadHash).not.toBe(buildRecommendationCandidates(other, evidence).scoringPayloadHash);
    expect(a.scoringPayloadHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('does not mutate the frozen scoring core or the supplied evidence', () => {
    const { trace } = scoreAssessment('candidate-pure', buildUniformAnswers(1));
    const before = JSON.stringify({ trace, evidence });
    buildRecommendationCandidates(trace, evidence);
    expect(JSON.stringify({ trace, evidence })).toBe(before);
  });
});

describe('OCI exact candidate content binding', () => {
  it('binds evidence-derived content, not just the frozen scoring hash', () => {
    const { trace } = scoreAssessment('candidate-digest', buildUniformAnswers(1));
    const a = buildRecommendationCandidates(trace, evidence);
    const b = buildRecommendationCandidates(trace, { evidenceByTheme: {} });
    expect(a.scoringPayloadHash).toBe(b.scoringPayloadHash);
    expect(hashRecommendationCandidateContent(a)).not.toBe(hashRecommendationCandidateContent(b));
    expect(hashRecommendationCandidateContent(a)).toBe(
      hashRecommendationCandidateContent(buildRecommendationCandidates(trace, evidence)),
    );
    expect(hashRecommendationCandidateContent(a)).toMatch(/^[a-f0-9]{64}$/);
  });
});
