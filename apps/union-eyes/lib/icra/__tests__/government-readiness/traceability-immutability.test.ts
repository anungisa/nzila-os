import { describe, expect, it } from 'vitest';

import { buildUniformAnswers } from '../../../integration/__fixtures__/ociFixtures';
import { scoreAssessment } from '../../scoring';
import { deriveFindings, type EvidenceInputs } from '../../findings/findingDerivation';
import { buildTraceabilityRecord } from '../../traceability/traceabilityRecord';

const evidence: EvidenceInputs = {
  evidenceByTheme: {
    undocumented_succession_authority: 'DOCUMENTED',
    single_point_operational_dependency: 'DOCUMENTED',
    board_oversight_gap: 'DOCUMENTED',
    institutional_memory_concentration: 'DOCUMENTED',
    no_continuity_plan: 'DOCUMENTED',
    records_retention_gap: 'OPERATIONAL',
    missing_delegation_instrument: 'DOCUMENTED',
  },
};

function assertDeepFrozen(value: unknown): void {
  if (value !== null && typeof value === 'object') {
    expect(Object.isFrozen(value)).toBe(true);
    for (const child of Object.values(value)) assertDeepFrozen(child);
  }
}

describe('OCI traceability receipt snapshot integrity', () => {
  it('detaches caller data before calculating integrity and freezes every nested record', () => {
    const { trace } = scoreAssessment('immutable', buildUniformAnswers(0));
    const input = structuredClone(deriveFindings(trace, evidence));
    expect(input.length).toBeGreaterThan(0);
    const first = input[0]!;
    const surfaced = new Set([first.recommendationRefs[0]!]);
    const record = buildTraceabilityRecord('immutable', trace, input, surfaced);
    expect(record.chainIntegrity.intact).toBe(true);
    expect(record.chainIntegrity.everySurfacedRecommendationHasFinding).toBe(true);
    const original = JSON.stringify(record);
    expect(record.findings).not.toBe(input);
    expect(record.findings[0]).not.toBe(first);

    // Mutate an input alias after the integrity receipt has been produced.
    (first.recommendationRefs as string[]).splice(0);
    (first.consequence.classes as string[]).splice(0);
    surfaced.clear();
    expect(JSON.stringify(record)).toBe(original);
    expect(Object.isFrozen(first)).toBe(false);
    assertDeepFrozen(record);
  });

  it('retains deterministic serialization and does not freeze the supplied scoring trace', () => {
    const { trace } = scoreAssessment('replay', buildUniformAnswers(0));
    const findings = structuredClone(deriveFindings(trace, evidence));
    const traceBefore = JSON.stringify(trace);
    const wasFrozen = Object.isFrozen(trace);
    const a = buildTraceabilityRecord('replay', trace, findings);
    const b = buildTraceabilityRecord('replay', trace, findings);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(JSON.stringify(trace)).toBe(traceBefore);
    expect(Object.isFrozen(trace)).toBe(wasFrozen);
    assertDeepFrozen(a);
    assertDeepFrozen(b);
  });

  it('also freezes an empty snapshot without changing the existing null assertion', () => {
    const { trace } = scoreAssessment('empty-receipt', buildUniformAnswers(4));
    const record = buildTraceabilityRecord('empty-receipt', trace, []);
    expect(record.chainIntegrity.everySurfacedRecommendationHasFinding).toBeNull();
    expect(record.chainIntegrity.intact).toBe(true);
    assertDeepFrozen(record);
  });
});

describe('OCI receipt scope and surfaced recommendation adversarial checks', () => {
  it('refuses to issue a receipt for a different assessment', () => {
    const { trace } = scoreAssessment('assessment-a', buildUniformAnswers(0));
    const findings = deriveFindings(trace, evidence);
    expect(() => buildTraceabilityRecord('assessment-b', trace, findings)).toThrow();
  });

  it('marks duplicate finding identities as invalid rather than overwriting evidence', () => {
    const { trace } = scoreAssessment('duplicate', buildUniformAnswers(0));
    const findings = deriveFindings(trace, evidence);
    expect(findings.length).toBeGreaterThan(0);
    const record = buildTraceabilityRecord('duplicate', trace, [findings[0]!, findings[0]!]);
    expect(record.chainIntegrity.intact).toBe(false);
  });

  it('distinguishes unproven linkage from an explicit empty set or unsupported recommendation', () => {
    const { trace } = scoreAssessment('surfaced', buildUniformAnswers(0));
    const findings = deriveFindings(trace, evidence);
    expect(buildTraceabilityRecord('surfaced', trace, findings).chainIntegrity.everySurfacedRecommendationHasFinding).toBeNull();
    expect(buildTraceabilityRecord('surfaced', trace, findings, new Set()).chainIntegrity.everySurfacedRecommendationHasFinding).toBe(true);
    const orphan = buildTraceabilityRecord('surfaced', trace, findings, new Set(['rec.unsupported']));
    expect(orphan.chainIntegrity.everySurfacedRecommendationHasFinding).toBe(false);
    expect(orphan.chainIntegrity.intact).toBe(false);
  });
});
