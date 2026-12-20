/**
 * CE-06 — reported exercise measurements, separate from model projections.
 * No claim of independently verified evidence, consent, authority or survival.
 */
import { createHash } from 'node:crypto';
import {
  projectOperationalDisruption,
  type OperationalDependencyMap,
  type DisruptionScenario,
} from './operationalDependencyExercise';

export const EXERCISE_OBSERVATION_VERSION = '1.0.0';

export interface ExerciseObjective {
  readonly serviceId: string;
  readonly maxInterruptionMinutes: number;
}

export interface ExercisePlan {
  readonly scenarioHash: string;
  readonly consentRef: string;
  readonly objectiveAuthorityRef: string;
  readonly mode: 'synthetic' | 'tabletop' | 'controlled_exercise';
  readonly objectives: readonly ExerciseObjective[];
}

export interface ExerciseObservation {
  readonly planHash: string;
  readonly serviceId: string;
  readonly state: 'measured' | 'not_exercised' | 'refused';
  readonly interruptionMinutes: number | null;
  readonly evidenceRef: string | null;
}

export interface ExerciseResult {
  readonly serviceId: string;
  readonly outcome: 'reported_within_objective' | 'reported_outside_objective' | 'missing' | 'not_exercised' | 'refused';
  readonly interruptionMinutes: number | null;
  readonly evidenceRef: string | null;
  readonly maxInterruptionMinutes: number;
}

export type ExerciseInspection =
  | { readonly status: 'invalid'; readonly reason: 'invalid_projection' | 'invalid_plan' | 'invalid_observation';
      readonly independentlyVerified: false; readonly publicationAuthorized: false }
  | { readonly status: 'reported'; readonly planHash: string; readonly mode: ExercisePlan['mode'];
      readonly results: readonly ExerciseResult[];
      readonly independentlyVerified: false; readonly publicationAuthorized: false };

function exactKeys(value: unknown, keys: readonly string[]): boolean {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}
function ref(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
}
function minutes(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
export function hashExercisePlan(plan: ExercisePlan): string {
  return createHash('sha256').update(JSON.stringify([
    EXERCISE_OBSERVATION_VERSION, 'plan', plan.scenarioHash, plan.consentRef,
    plan.objectiveAuthorityRef, plan.mode,
    plan.objectives.map((objective) => [objective.serviceId, objective.maxInterruptionMinutes]),
  ])).digest('hex');
}

export function inspectExerciseObservations(
  map: OperationalDependencyMap,
  scenario: DisruptionScenario,
  plan: ExercisePlan,
  observations: readonly ExerciseObservation[],
): ExerciseInspection {
  const refuse = (reason: Extract<ExerciseInspection, { status: 'invalid' }>['reason']): ExerciseInspection =>
    Object.freeze({ status: 'invalid', reason, independentlyVerified: false, publicationAuthorized: false });

  const projection = projectOperationalDisruption(map, scenario);
  if (projection.status !== 'hypothetical') return refuse('invalid_projection');
  if (!exactKeys(plan, ['scenarioHash', 'consentRef', 'objectiveAuthorityRef', 'mode', 'objectives']) ||
      plan.scenarioHash !== projection.scenarioHash || !ref(plan.consentRef) || !ref(plan.objectiveAuthorityRef) ||
      !['synthetic', 'tabletop', 'controlled_exercise'].includes(plan.mode) ||
      !Array.isArray(plan.objectives) || plan.objectives.length !== projection.services.length) {
    return refuse('invalid_plan');
  }
  const serviceIds = new Set(projection.services.map((service) => service.id));
  const objectives = new Map<string, number>();
  for (const objective of plan.objectives as readonly ExerciseObjective[]) {
    if (!exactKeys(objective, ['serviceId', 'maxInterruptionMinutes']) ||
        !serviceIds.has(objective.serviceId) || objectives.has(objective.serviceId) ||
        !minutes(objective.maxInterruptionMinutes)) return refuse('invalid_plan');
    objectives.set(objective.serviceId, objective.maxInterruptionMinutes);
  }

  const planHash = hashExercisePlan(plan);
  if (!Array.isArray(observations) || observations.length > objectives.size) return refuse('invalid_observation');
  const byService = new Map<string, ExerciseObservation>();
  for (const observation of observations as readonly ExerciseObservation[]) {
    if (!exactKeys(observation, ['planHash', 'serviceId', 'state', 'interruptionMinutes', 'evidenceRef']) ||
        observation.planHash !== planHash || !objectives.has(observation.serviceId) ||
        byService.has(observation.serviceId)) return refuse('invalid_observation');
    if (observation.state === 'measured') {
      if (!minutes(observation.interruptionMinutes) || !ref(observation.evidenceRef)) return refuse('invalid_observation');
    } else if (observation.state === 'not_exercised' || observation.state === 'refused') {
      if (observation.interruptionMinutes !== null || observation.evidenceRef !== null) return refuse('invalid_observation');
    } else return refuse('invalid_observation');
    byService.set(observation.serviceId, observation);
  }

  const results = projection.services.map((service): ExerciseResult => {
    const observation = byService.get(service.id);
    const maxInterruptionMinutes = objectives.get(service.id)!;
    let outcome: ExerciseResult['outcome'] = 'missing';
    if (observation?.state === 'measured') {
      outcome = observation.interruptionMinutes! <= maxInterruptionMinutes
        ? 'reported_within_objective' : 'reported_outside_objective';
    } else if (observation) outcome = observation.state;
    return Object.freeze({
      serviceId: service.id, outcome, maxInterruptionMinutes,
      interruptionMinutes: observation?.interruptionMinutes ?? null,
      evidenceRef: observation?.evidenceRef ?? null,
    });
  });

  return Object.freeze({
    status: 'reported', planHash, mode: plan.mode, results: Object.freeze(results),
    independentlyVerified: false, publicationAuthorized: false,
  });
}
