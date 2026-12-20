/**
 * CE-07 — paired process-level reported observations; never a person score,
 * institutional authorization, or independently verified effectiveness.
 */
import { createHash } from 'node:crypto';

export const STABILIZATION_EFFECTIVENESS_VERSION = '1.0.0';
export interface StabilizationPlan {
  readonly institutionId: string;
  readonly workbookId: string;
  readonly interventionRef: string;
  readonly protocolRef: string;
  readonly authorityRef: string;
  readonly consentRef: string;
  readonly processIds: readonly string[];
}

export type HandoverReading = 'reported_completed' | 'reported_incomplete' | 'not_exercised' | 'refused' | 'unknown';
export interface ProcessObservation {
  readonly processId: string;
  /** Aggregate process-level recovery effort, not individual time tracking. */
  readonly manualRecoveryMinutes: number | null;
  readonly serviceInterruptionMinutes: number | null;
  readonly independentHandover: HandoverReading;
}
export interface StabilizationObservation {
  readonly planHash: string;
  readonly observedAt: string;
  readonly mode: 'synthetic' | 'tabletop' | 'controlled_exercise';
  readonly evidenceRef: string;
  readonly processes: readonly ProcessObservation[];
}
export interface ProcessComparison {
  readonly processId: string;
  readonly manualRecoveryChange: number | null;
  readonly interruptionChange: number | null;
  readonly followupHandover: HandoverReading;
}
export type StabilizationInspection =
  | { readonly status: 'invalid'; readonly reason: 'invalid_plan' | 'invalid_observation' | 'noncomparable_pair';
      readonly independentlyVerified: false; readonly transitionAuthorized: false }
  | { readonly status: 'reported_improvement' | 'reported_regression' | 'no_reported_reduction' | 'insufficient_evidence';
      readonly planHash: string; readonly comparisons: readonly ProcessComparison[];
      readonly independentlyVerified: false; readonly transitionAuthorized: false };

function exact(value: unknown, keys: readonly string[]): boolean {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}
function ref(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
}
function minute(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0);
}
function time(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return null;
  const n = Date.parse(value);
  return Number.isFinite(n) && new Date(n).toISOString() === value ? n : null;
}
const HANDOVER: readonly HandoverReading[] = ['reported_completed', 'reported_incomplete', 'not_exercised', 'refused', 'unknown'];

export function hashStabilizationPlan(plan: StabilizationPlan): string {
  return createHash('sha256').update(JSON.stringify([
    STABILIZATION_EFFECTIVENESS_VERSION, 'plan', plan.institutionId, plan.workbookId,
    plan.interventionRef, plan.protocolRef, plan.authorityRef, plan.consentRef, plan.processIds,
  ])).digest('hex');
}

function validObservation(observation: StabilizationObservation, hash: string, ids: ReadonlySet<string>): boolean {
  if (!exact(observation, ['planHash', 'observedAt', 'mode', 'evidenceRef', 'processes']) ||
      observation.planHash !== hash || time(observation.observedAt) === null ||
      !['synthetic', 'tabletop', 'controlled_exercise'].includes(observation.mode) ||
      !ref(observation.evidenceRef) || !Array.isArray(observation.processes) ||
      observation.processes.length !== ids.size) return false;
  const seen = new Set<string>();
  for (const process of observation.processes as readonly ProcessObservation[]) {
    if (!exact(process, ['processId', 'manualRecoveryMinutes', 'serviceInterruptionMinutes', 'independentHandover']) ||
        !ids.has(process.processId) || seen.has(process.processId) ||
        !minute(process.manualRecoveryMinutes) || !minute(process.serviceInterruptionMinutes) ||
        !HANDOVER.includes(process.independentHandover)) return false;
    seen.add(process.processId);
  }
  return true;
}
function change(before: number | null, after: number | null): number | null {
  return before === null || after === null ? null : after - before;
}

export function inspectStabilizationEffectiveness(
  plan: StabilizationPlan, baseline: StabilizationObservation, followup: StabilizationObservation,
): StabilizationInspection {
  const refuse = (reason: Extract<StabilizationInspection, { status: 'invalid' }>['reason']): StabilizationInspection =>
    Object.freeze({ status: 'invalid', reason, independentlyVerified: false, transitionAuthorized: false });
  if (!exact(plan, ['institutionId', 'workbookId', 'interventionRef', 'protocolRef', 'authorityRef', 'consentRef', 'processIds']) ||
      ![plan.institutionId, plan.workbookId, plan.interventionRef, plan.protocolRef, plan.authorityRef, plan.consentRef].every(ref) ||
      !Array.isArray(plan.processIds) || plan.processIds.length === 0 || plan.processIds.length > 500 ||
      !plan.processIds.every(ref) || new Set(plan.processIds).size !== plan.processIds.length) return refuse('invalid_plan');
  const ids = new Set(plan.processIds);
  const planHash = hashStabilizationPlan(plan);
  if (!validObservation(baseline, planHash, ids) || !validObservation(followup, planHash, ids)) return refuse('invalid_observation');
  if (baseline.evidenceRef === followup.evidenceRef || time(baseline.observedAt)! >= time(followup.observedAt)! ||
      baseline.mode !== followup.mode) return refuse('noncomparable_pair');

  const pre = new Map(baseline.processes.map(p => [p.processId, p]));
  const post = new Map(followup.processes.map(p => [p.processId, p]));
  const comparisons = [...ids].sort().map((processId): ProcessComparison => {
    const a = pre.get(processId)!;
    const b = post.get(processId)!;
    return Object.freeze({
      processId,
      manualRecoveryChange: change(a.manualRecoveryMinutes, b.manualRecoveryMinutes),
      interruptionChange: change(a.serviceInterruptionMinutes, b.serviceInterruptionMinutes),
      followupHandover: b.independentHandover,
    });
  });
  let status: Exclude<StabilizationInspection['status'], 'invalid'>;
  if (baseline.mode !== 'controlled_exercise') status = 'insufficient_evidence';
  else if (comparisons.some(c => (c.manualRecoveryChange ?? 0) > 0 || (c.interruptionChange ?? 0) > 0 ||
      (pre.get(c.processId)!.independentHandover === 'reported_completed' && c.followupHandover === 'reported_incomplete'))) status = 'reported_regression';
  else if (comparisons.some(c => c.manualRecoveryChange === null || c.interruptionChange === null ||
      c.followupHandover !== 'reported_completed')) status = 'insufficient_evidence';
  else if (comparisons.some(c => c.manualRecoveryChange! < 0)) status = 'reported_improvement';
  else status = 'no_reported_reduction';

  return Object.freeze({ status, planHash, comparisons: Object.freeze(comparisons),
    independentlyVerified: false, transitionAuthorized: false });
}
