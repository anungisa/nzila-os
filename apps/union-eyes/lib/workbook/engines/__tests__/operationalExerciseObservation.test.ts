import { describe, expect, it } from 'vitest';
import {
  hashOperationalDependencyMap, projectOperationalDisruption,
  type OperationalDependencyMap,
} from '../operationalDependencyExercise';
import {
  hashExercisePlan, inspectExerciseObservations,
  type ExercisePlan, type ExerciseObservation,
} from '../operationalExerciseObservation';

const map: OperationalDependencyMap = {
  institutionId: 'org-a', workbookId: 'workbook-a', nodes: [
    { id: 'bank', kind: 'finance', baseline: 'available', complete: true, requires: [] },
    { id: 'service-a', kind: 'service', baseline: 'available', complete: true, requires: [['bank']] },
    { id: 'service-b', kind: 'service', baseline: 'available', complete: true, requires: [] },
  ],
};
const scenario = { mapHash: hashOperationalDependencyMap(map), unavailable: ['bank'] };
const projection = projectOperationalDisruption(map, scenario);
if (projection.status !== 'hypothetical') throw new Error('invalid fixture');
const plan: ExercisePlan = {
  scenarioHash: projection.scenarioHash,
  consentRef: 'consent-a', objectiveAuthorityRef: 'authority-a',
  mode: 'synthetic',
  objectives: [
    { serviceId: 'service-a', maxInterruptionMinutes: 60 },
    { serviceId: 'service-b', maxInterruptionMinutes: 0 },
  ],
};
const a: ExerciseObservation = {
  planHash: hashExercisePlan(plan), serviceId: 'service-a', state: 'measured',
  interruptionMinutes: 30, evidenceRef: 'evidence-a',
};
const b: ExerciseObservation = {
  planHash: hashExercisePlan(plan), serviceId: 'service-b', state: 'measured',
  interruptionMinutes: 0, evidenceRef: 'evidence-b',
};

describe('OCI exercise observations are not simulated predictions or verification', () => {
  it('compares reported measurements to exact objectives without asserting real continuity', () => {
    expect(inspectExerciseObservations(map, scenario, plan, [a, b])).toMatchObject({
      status: 'reported', mode: 'synthetic', independentlyVerified: false,
      publicationAuthorized: false, results: [
        { serviceId: 'service-a', outcome: 'reported_within_objective' },
        { serviceId: 'service-b', outcome: 'reported_within_objective' },
      ],
    });
  });

  it('retains missing, not exercised and refused results rather than passing them', () => {
    expect(inspectExerciseObservations(map, scenario, plan, [])).toMatchObject({
      results: [{ outcome: 'missing' }, { outcome: 'missing' }],
    });
    expect(inspectExerciseObservations(map, scenario, plan, [
      { ...a, state: 'not_exercised', interruptionMinutes: null, evidenceRef: null },
      { ...b, state: 'refused', interruptionMinutes: null, evidenceRef: null },
    ])).toMatchObject({ results: [{ outcome: 'not_exercised' }, { outcome: 'refused' }] });
  });

  it('records a reported objective miss without inferring failure of the institution', () => {
    expect(inspectExerciseObservations(map, scenario, plan, [{ ...a, interruptionMinutes: 61 }, b])).toMatchObject({
      results: [{ outcome: 'reported_outside_objective' }, { outcome: 'reported_within_objective' }],
      independentlyVerified: false, publicationAuthorized: false,
    });
  });

  it('refuses changed objectives, mismatched scenarios, duplicates and missing measurement evidence', () => {
    expect(inspectExerciseObservations(map, scenario, { ...plan, objectives: [{ serviceId: 'service-a', maxInterruptionMinutes: 100 }] }, [a])).toMatchObject({ status: 'invalid' });
    expect(inspectExerciseObservations(map, { ...scenario, unavailable: [] }, plan, [a])).toMatchObject({ status: 'invalid' });
    expect(inspectExerciseObservations(map, scenario, plan, [a, a])).toMatchObject({ status: 'invalid' });
    expect(inspectExerciseObservations(map, scenario, plan, [{ ...a, evidenceRef: null }])).toMatchObject({ status: 'invalid' });
    expect(inspectExerciseObservations(map, scenario, plan, [{ ...a, interruptionMinutes: -1 }])).toMatchObject({ status: 'invalid' });
    expect(inspectExerciseObservations(map, scenario, plan, [{ ...a, serviceId: 'bank' }])).toMatchObject({ status: 'invalid' });
  });

  it('refuses a plan that omits an essential service from the declared scenario scope', () => {
    expect(inspectExerciseObservations(map, scenario, { ...plan, objectives: [plan.objectives[0]!] }, [])).toMatchObject({ status: 'invalid' });
  });
});
