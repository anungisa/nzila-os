/**
 * Adopted procedural rules reached only through the served application: a source is recorded, a rule set and its holiday calendar are drafted by one officer, reviewed by
 * another and adopted by an administrator, and a grievance is bound to them. The regimes are the invented ones the engine's own golden tests count by hand.
 */
import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import { SYNTHETIC_HOLIDAYS_2027, clock, regimeA } from '../../lib/procedural-rules/__tests__/synthetic-regimes';
import type { ClockRule, RuleSet, RuleSourceKind } from '../../lib/procedural-rules/types';
import { PEOPLE, type Answer, type Person, type ServedInstitution } from './served-institution';

export interface AdoptedProcedure { regime: string; route: string; ruleSetId: string; sourceId: string }
export interface Computation { status: 'computed' | 'exception'; dueDay?: string; deadlineId?: string; exceptions?: { code: string }[]; evidence?: any }
type Source = { kind: RuleSourceKind; edition: string; effectiveFrom: string; effectiveTo: string | null };

export class ServedProcedure {
  readonly calendarKey: string;
  private readonly adopted: { kind: 'rule-sets' | 'holiday-calendars'; id: string }[] = [];
  private readonly prepared = new Map<string, string[]>();
  private profileId = '';

  constructor(readonly institution: ServedInstitution) {
    this.calendarKey = `synthetic-${institution.runId}`;
  }

  clock = (over: Partial<ClockRule> & Pick<ClockRule, 'key'>): ClockRule => clock({ holidayCalendarKey: this.calendarKey, ...over });

  private async decide(kind: 'rule-sets' | 'holiday-calendars', id: string): Promise<void> {
    const move = (who: Person, target: string) => this.institution.post(who, `/api/procedural-rules/${kind}/${id}/lifecycle`, { target, reason: 'Synthetic independent decision' });
    expect((await move('vicePresident', 'reviewed')).status, 'its author does not review it').not.toBe(200);
    expect((await move('officer', 'reviewed')).status).toBe(200);
    expect((await move('administrator', 'adopted')).status).toBe(200);
    this.adopted.push({ kind, id });
  }

  async adoptCalendar(): Promise<void> {
    const { coverageFrom, coverageTo, days } = SYNTHETIC_HOLIDAYS_2027;
    const calendar = await this.institution.must('vicePresident', '/api/procedural-rules/holiday-calendars', {
      calendarKey: this.calendarKey, origin: 'human_authored', sourceReference: 'Synthetic holidays (invented)', coverageFrom, coverageTo, days }, 200);
    await this.decide('holiday-calendars', calendar.id);
  }

  /** Drafts the regime with some of its terms changed, and adopts it unless told to leave it a draft. */
  async adopt(name: string, over: Partial<RuleSet> = {}, source: Partial<Source> = {}, status: 'draft' | 'adopted' = 'adopted'): Promise<AdoptedProcedure> {
    const drafted = regimeA(over);
    const base = drafted.workflow ? { ...drafted, workflow: { statusStages: {}, statusClocks: {}, ...drafted.workflow } } : drafted;
    const regime = `synthetic-${this.institution.runId}-${name}`;
    const recorded = await this.institution.must('vicePresident', '/api/procedural-rules/sources', {
      kind: 'policy', title: `Synthetic ${name}`, edition: '2026-2029', language: 'en', reference: `Synthetic instrument ${name} (invented)`,
      effectiveFrom: '2026-01-01', effectiveTo: null, supersedesSourceId: null, ...source }, 200);
    const draft = await this.institution.must('vicePresident', '/api/procedural-rules/rule-sets', {
      ruleKey: `${regime}/${base.applicability.procedureRoute}`, sourceId: recorded.id, origin: 'human_authored', effectiveFrom: base.effectiveFrom, effectiveTo: base.effectiveTo,
      applicability: { ...base.applicability, regime },
      definition: {
        stages: base.stages, transitions: base.transitions, clocks: base.clocks.map((entry) => (entry.holidayCalendarKey ? { ...entry, holidayCalendarKey: this.calendarKey } : entry)),
        requiredDeterminations: base.requiredDeterminations, distinctDecisionMakerPerLevel: base.distinctDecisionMakerPerLevel,
        ...(base.workflow ? { workflow: base.workflow } : {}), ...(base.pauseGovernance ? { pauseGovernance: base.pauseGovernance } : {}),
        ...(base.appendixRefs ? { appendixRefs: base.appendixRefs } : {}), ...(base.appendixGroups ? { appendixGroups: base.appendixGroups } : {}), ...(base.appendixDecisions ? { appendixDecisions: base.appendixDecisions } : {}),
      } }, 200);
    if (status === 'adopted') await this.decide('rule-sets', draft.id);
    return { regime, route: base.applicability.procedureRoute, ruleSetId: draft.id, sourceId: recorded.id };
  }

  /**
   * Grievances prepared by a steward, and assigned to them by an officer whose supervision covers exactly these. An office that decides on a case also needs standing
   * on it, so the executives named supervise the same cases; that standing alone decides nothing.
   */
  async prepare(counts: Record<string, number>): Promise<void> {
    for (const [type, count] of Object.entries(counts)) this.prepared.set(type, await Promise.all(Array.from({ length: count }, () => this.create(type))));
    await this.institution.adoptRule('case_assignment', 'issue');
    await this.institution.adoptRule('supervisory', 'issue', { allowedPowers: ['read', 'assign', 'read_internal', 'transition'] });
    const cases = [...this.prepared.values()].flat();
    await this.institution.mandate('officer', 'supervisory', ['read', 'assign'], 'treasurer', { scope: { resourceIds: cases } });
    for (const [holder, approver] of [['vicePresident', 'treasurer'], ['treasurer', 'vicePresident']] as const)
      await this.institution.mandate(holder, 'supervisory', ['read', 'read_internal', 'transition'], approver, { scope: { resourceIds: cases } });
    await this.capacity(1000);
    for (const caseId of cases) expect((await this.assign(caseId)).status).toBe(200);
  }
  /** Sets how many open cases the steward may carry; answers how many they have. */
  async capacity(maxCaseload: number | 'as many as now'): Promise<number> {
    const { profiles } = (await this.institution.get('administrator', '/api/assignment-profiles')).data as { profiles: { id: string; userId: string; openCases: number }[] };
    const open = profiles.find((entry) => entry.userId === PEOPLE.handler.userId)?.openCases ?? 0;
    const profile = await this.institution.must('administrator', '/api/assignment-profiles', {
      userId: PEOPLE.handler.userId, specialization: 'general', maxCaseload: maxCaseload === 'as many as now' ? open : maxCaseload, active: true }, 200, 'PUT');
    this.profileId = profile.id;
    return open;
  }
  assign = (caseId: string): Promise<Answer> => this.institution.call('officer', 'PATCH', `/api/grievances/${caseId}/assign`, { stewardId: this.profileId });
  async create(type: string): Promise<string> {
    const created = await this.institution.must('handler', '/api/grievances', {
      type, title: `Synthetic ${type} matter ${randomUUID().slice(0, 8)}`, description: 'Synthetic matter; no actual dispute or deadline.', createOfficialCase: true, prepareForFiling: true }, 200);
    return String(created.id ?? created.grievance?.id);
  }

  /** The next prepared grievance of its type. */
  grievance(type = 'individual'): string {
    const caseId = this.prepared.get(type)?.pop();
    if (!caseId) throw new Error(`Prepare one more ${type} grievance`);
    return caseId;
  }

  bind(caseId: string, procedure: Pick<AdoptedProcedure, 'regime' | 'route'>, over: Record<string, unknown> = {}, who: Person = 'handler'): Promise<Answer> {
    return this.institution.call(who, 'PUT', `/api/grievances/${caseId}/procedure`, {
      regime: procedure.regime, procedureRoute: procedure.route, employerRef: 'employer-1', bargainingGroup: 'group-x', classification: 'class-1', matterCategory: null, referenceDay: '2027-03-01', determinations: {}, ...over });
  }
  fact = (caseId: string, kind: string, payload: Record<string, unknown>, who: Person = 'handler'): Promise<Answer> => this.institution.post(who, `/api/grievances/${caseId}/procedure/facts`, { kind, payload });
  trigger = (caseId: string, event: string, instants: Record<string, string>) => this.fact(caseId, 'trigger', { event, ...instants, evidenceRef: 'synthetic:evidence' });
  record = (caseId: string, kind: string, payload: Record<string, unknown>, parentRecordId: string | null = null, who: Person = 'handler'): Promise<Answer> =>
    this.institution.post(who, `/api/grievances/${caseId}/representation-records`, { kind, payload, parentRecordId });

  async calculate(caseId: string, clockKey: string): Promise<Computation> {
    const answer = await this.institution.post('handler', `/api/grievances/${caseId}/procedure/calculate`, { clockKey });
    expect(answer.status, `calculate ${clockKey}: ${JSON.stringify(answer).slice(0, 300)}`).toBe(200);
    return answer.data as Computation;
  }
  /** The due day, or the codes of what stands in its way. */
  async due(caseId: string, clockKey: string): Promise<string | string[]> {
    const result = await this.calculate(caseId, clockKey);
    return result.status === 'computed' ? result.dueDay! : (result.exceptions ?? []).map((exception) => exception.code);
  }

  /** A grievance bound to a procedure. */
  async bound(procedure: AdoptedProcedure, over: Record<string, unknown> = {}, type = 'individual'): Promise<string> {
    const caseId = this.grievance(type);
    const answer = await this.bind(caseId, procedure, over);
    expect(answer.status, `binding: ${JSON.stringify(answer).slice(0, 300)}`).toBe(200);
    return caseId;
  }

  async retire(): Promise<void> {
    for (const { kind, id } of this.adopted.reverse()) await this.institution.must('administrator', `/api/procedural-rules/${kind}/${id}/lifecycle`, { target: 'retired', reason: 'Synthetic journey finished; its history stays' }, 200);
  }
}
