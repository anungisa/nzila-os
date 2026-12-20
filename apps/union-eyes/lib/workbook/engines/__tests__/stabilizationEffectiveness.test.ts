import { describe, expect, it } from 'vitest';
import { hashStabilizationPlan, inspectStabilizationEffectiveness,
  type StabilizationPlan, type StabilizationObservation } from '../stabilizationEffectiveness';

const plan: StabilizationPlan = {
  institutionId: 'org-a', workbookId: 'wb-a', interventionRef: 'move-a',
  protocolRef: 'protocol-v1', authorityRef: 'authority-a', consentRef: 'consent-a',
  processIds: ['process-a', 'process-b'],
};
const baseline: StabilizationObservation = {
  planHash: hashStabilizationPlan(plan), observedAt: '2026-12-01T12:00:00.000Z',
  mode: 'controlled_exercise', evidenceRef: 'baseline-a',
  processes: [
    { processId: 'process-a', manualRecoveryMinutes: 100, serviceInterruptionMinutes: 20, independentHandover: 'not_exercised' },
    { processId: 'process-b', manualRecoveryMinutes: 10, serviceInterruptionMinutes: 5, independentHandover: 'reported_completed' },
  ],
};
const followup: StabilizationObservation = {
  ...baseline, observedAt: '2026-12-10T12:00:00.000Z', evidenceRef: 'followup-a',
  processes: [
    { processId: 'process-a', manualRecoveryMinutes: 20, serviceInterruptionMinutes: 5, independentHandover: 'reported_completed' },
    { processId: 'process-b', manualRecoveryMinutes: 10, serviceInterruptionMinutes: 5, independentHandover: 'reported_completed' },
  ],
};

describe('OCI stabilization effectiveness', () => {
  it('reports comparable process-level relief without certifying effectiveness', () => {
    expect(inspectStabilizationEffectiveness(plan, baseline, followup)).toMatchObject({
      status: 'reported_improvement', independentlyVerified: false,
      transitionAuthorized: false,
    });
  });
  it('does not hide displacement or service regression behind aggregate improvement', () => {
    const displaced = { ...followup, processes: [followup.processes[0]!, { ...followup.processes[1]!, manualRecoveryMinutes: 30 }] };
    expect(inspectStabilizationEffectiveness(plan, baseline, displaced).status).toBe('reported_regression');
    const slower = { ...followup, processes: [followup.processes[0]!, { ...followup.processes[1]!, serviceInterruptionMinutes: 6 }] };
    expect(inspectStabilizationEffectiveness(plan, baseline, slower).status).toBe('reported_regression');
  });
  it('withholds improvement when successor exercise or a measurement is missing', () => {
    const untested = { ...followup, processes: [{ ...followup.processes[0]!, independentHandover: 'not_exercised' as const }, followup.processes[1]!] };
    expect(inspectStabilizationEffectiveness(plan, baseline, untested).status).toBe('insufficient_evidence');
    const missing = { ...followup, processes: [{ ...followup.processes[0]!, manualRecoveryMinutes: null }, followup.processes[1]!] };
    expect(inspectStabilizationEffectiveness(plan, baseline, missing).status).toBe('insufficient_evidence');
    expect(inspectStabilizationEffectiveness(plan, baseline, { ...followup, processes: [followup.processes[0]!] }).status).toBe('invalid');
  });
  it('does not confuse an improved handover alone or a synthetic exercise with measured relief', () => {
    const unchanged = { ...followup, processes: baseline.processes.map(p => ({ ...p, independentHandover: 'reported_completed' as const })) };
    expect(inspectStabilizationEffectiveness(plan, baseline, unchanged).status).toBe('no_reported_reduction');
    expect(inspectStabilizationEffectiveness(plan, { ...baseline, mode: 'synthetic' }, { ...followup, mode: 'synthetic' }).status).toBe('insufficient_evidence');
  });
  it('refuses changed scope, reused evidence, reversed time, duplicate processes and negative measurements', () => {
    expect(inspectStabilizationEffectiveness({ ...plan, institutionId: 'org-b' }, baseline, followup).status).toBe('invalid');
    expect(inspectStabilizationEffectiveness(plan, baseline, { ...followup, evidenceRef: baseline.evidenceRef }).status).toBe('invalid');
    expect(inspectStabilizationEffectiveness(plan, followup, baseline).status).toBe('invalid');
    expect(inspectStabilizationEffectiveness(plan, baseline, { ...followup, processes: [followup.processes[0]!, followup.processes[0]!] }).status).toBe('invalid');
    expect(inspectStabilizationEffectiveness(plan, baseline, { ...followup, processes: [{ ...followup.processes[0]!, manualRecoveryMinutes: -1 }, followup.processes[1]!] }).status).toBe('invalid');
  });
});
