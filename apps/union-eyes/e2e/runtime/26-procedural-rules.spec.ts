/**
 * Union Eyes — the procedures an adopted instrument imposes on a grievance, over real HTTP.
 *
 * Every rule is recorded from a source, drafted, reviewed by a second officer and adopted by an administrator; each date is then read back from the served
 * calculation. The regimes, days and holidays are invented, and every expected day was counted by hand in the engine's golden tests (2027-03-01 is a Monday,
 * 2027-04-02 a holiday).
 */
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { BUSINESS_DAYS, CALENDAR_ROLL, regimeA } from '../../lib/procedural-rules/__tests__/synthetic-regimes';
import type { RuleSet } from '../../lib/procedural-rules/types';
import { queryOwnedRuntime } from '../../scripts/runtime/db-inspect';
import { PEOPLE, ServedInstitution } from '../helpers/served-institution';
import { ServedProcedure, type AdoptedProcedure } from '../helpers/served-procedure';

test.describe.configure({ mode: 'default', timeout: 240_000 });

const MARCH_1 = '2027-03-01T15:00:00Z';
const both = { unionPartyRef: 'synthetic-union', employerPartyRef: 'synthetic-employer' };
const authority = (power: string) => ({ power, sourceInstrument: `Synthetic instrument for ${power}` });
const POWERS = ['procedure.extension.decide', 'procedure.abeyance.grant', 'case.review', 'case.determine_adjudicability', 'case.approve_adjudication', 'case.represent_adjudication'];

let institution: ServedInstitution;
let served: ServedProcedure;
let ordinary: AdoptedProcedure;

/** The regime, with the reply clock's extension terms changed. */
const withReply = (extension: Partial<RuleSet['clocks'][number]['extension']>): Partial<RuleSet> => ({
  clocks: regimeA().clocks.map((clock) => (clock.key === 'reply_l1' ? { ...clock, extension: { ...clock.extension, ...extension } } : clock)) });
const presented = async (caseId: string) => expect((await served.trigger(caseId, 'presentation', { receivedAt: MARCH_1 })).status).toBe(200);
/** An executive office limited to one case and one power, accepted by its holder. */
const caseMandate = (holder: 'vicePresident' | 'treasurer' | 'officer', approver: 'vicePresident' | 'treasurer', power: string, caseId: string) =>
  institution.mandate(holder, 'executive_office', [power], approver, { sourceInstrument: `${authority(power).sourceInstrument}; decision ${randomUUID().slice(0, 8)}`, scope: { resourceIds: [caseId] } });

test.beforeAll(async () => {
  test.setTimeout(240_000);
  institution = new ServedInstitution();
  served = new ServedProcedure(institution);
  await served.prepare({ individual: 28, group: 1, policy: 1 });
  await served.adoptCalendar();
  await institution.adoptRule('executive_office', 'issue', { allowedPowers: ['approve', ...POWERS] });
  ordinary = await served.adopt('ordinary', {
    clocks: [
      ...regimeA().clocks,
      served.clock({ key: 'nonresponse_l1', kind: 'non_response_escalation', triggerEvent: 'presentation', receiptMode: 'receipt', days: 20 }),
      served.clock({ key: 'reply_l2', stageKey: 'L2', triggerEvent: 'presentation_l2', receiptMode: 'receipt', days: 15, calendar: CALENDAR_ROLL }),
      served.clock({ key: 'reply_l3', stageKey: 'L3', triggerEvent: 'presentation_l3', receiptMode: 'receipt', days: 30, calendar: CALENDAR_ROLL }),
      served.clock({ key: 'posted', triggerEvent: 'notice_sent', receiptMode: 'deemed_receipt', deemedReceiptDays: 5, calendar: BUSINESS_DAYS }),
    ],
  });
});
test.afterAll(async () => {
  test.setTimeout(240_000);
  try { await served?.retire(); } finally { await institution?.close(); }
});

test('procedural-rules: each clock counts its own trigger under its own calendar, and says which instrument it read', async () => {
  const caseId = await served.bound(ordinary);
  await presented(caseId);
  // The reply, and escalation for want of one, run separately from the same presentation (REP-08); every level has its own reply period (REP-09).
  expect(await served.due(caseId, 'reply_l1')).toBe('2027-03-15');
  expect(await served.due(caseId, 'nonresponse_l1')).toBe('2027-03-29');
  expect((await served.trigger(caseId, 'presentation_l2', { receivedAt: MARCH_1 })).status).toBe(200);
  expect((await served.trigger(caseId, 'presentation_l3', { receivedAt: MARCH_1 })).status).toBe(200);
  expect(await served.due(caseId, 'reply_l2')).toBe('2027-03-16');
  expect(await served.due(caseId, 'reply_l3')).toBe('2027-03-31');
  // Escalation counts from the day the decision reached the member, not the day it was written (REP-07).
  expect((await served.trigger(caseId, 'decision_conveyed', { occurredAt: '2027-03-01T15:00:00Z', receivedAt: '2027-03-08T15:00:00Z' })).status).toBe(200);
  expect(await served.due(caseId, 'escalate_l1')).toBe('2027-03-22');
  // Statutory calendar days from delivery roll off a weekend (FED-05): 40 days from 2027-03-15 is Saturday 2027-04-24.
  expect((await served.trigger(caseId, 'final_response', { deliveredAt: '2027-03-15T15:00:00Z' })).status).toBe(200);
  expect(await served.due(caseId, 'referral')).toBe('2027-04-26');
  // The answer carries its instrument, its calendar version and its working (REP-10, SRC-01).
  const { evidence } = await served.calculate(caseId, 'reply_l1');
  expect(evidence.ruleSet).toMatchObject({ id: ordinary.ruleSetId, version: 1, source: { id: ordinary.sourceId, edition: '2026-2029' } });
  expect(evidence.holidayCalendar).toMatchObject({ calendarKey: served.calendarKey, version: 1 });
  expect(evidence.evidenceDigest).toMatch(/^[0-9a-f]{64}$/);
  expect(evidence.clock).toMatchObject({ key: 'reply_l1', sourceClause: 'Synthetic Art. 1' });
});

test('procedural-rules: the filing limit runs from awareness and is never guessed from the incident', async () => {
  const caseId = await served.bound(ordinary);
  expect(await served.due(caseId, 'filing')).toEqual(['missing_trigger']);
  expect((await served.trigger(caseId, 'incident', { occurredAt: '2027-02-01T15:00:00Z' })).status).toBe(200);
  expect(await served.due(caseId, 'filing')).toEqual(['missing_trigger']);
  // 25 business days across a holiday (REP-06).
  expect((await served.trigger(caseId, 'awareness', { occurredAt: MARCH_1 })).status).toBe(200);
  expect(await served.due(caseId, 'filing')).toBe('2027-04-06');
  // The gap stayed on the record as an exception a person can answer, and closed itself when the date was found.
  const view = (await institution.get('handler', `/api/grievances/${caseId}/procedure`)).data;
  expect(view.exceptions.filter((entry: { status: string }) => entry.status === 'open')).toHaveLength(0);
});

test('procedural-rules: a notice counts from the receipt its instrument prescribes', async () => {
  const caseId = await served.bound(ordinary);
  // Deemed received five days after posting (REP-11): Saturday 2027-03-06, then ten business days.
  expect((await served.trigger(caseId, 'notice_sent', { sentAt: MARCH_1 })).status).toBe(200);
  expect(await served.due(caseId, 'posted')).toBe('2027-03-19');
  // A clock that needs a receipt does not accept a sending date in its place.
  expect((await served.trigger(caseId, 'presentation', { sentAt: MARCH_1 })).status).toBe(200);
  expect(await served.due(caseId, 'reply_l1')).toEqual(['missing_trigger_instant']);
});

test('procedural-rules: only the instrument a matter was brought under governs it', async () => {
  const selection = { regime: ordinary.regime, route: ordinary.route };
  const attempt = async (over: Record<string, unknown>) => {
    const caseId = await served.bound({ ...ordinary, ...selection }, over);
    await presented(caseId);
    return served.due(caseId, 'reply_l1');
  };
  expect(await attempt({ employerRef: 'employer-2' }), 'another employer (REP-21)').toEqual(['no_applicable_rule_set']);
  expect(await attempt({ referenceDay: '2025-06-01' }), 'before the instrument took effect').toEqual(['no_applicable_rule_set']);
  // A lapsed side letter is never applied (REP-23); a draft is not a rule.
  const lapsed = await served.adopt('lapsed', {}, { kind: 'letter_of_understanding', edition: 'LOU 4', effectiveTo: '2026-12-31' });
  const drafted = await served.adopt('drafted', {}, {}, 'draft');
  for (const [procedure, code] of [[lapsed, 'rule_source_expired'], [drafted, 'rule_set_not_adopted']] as const) {
    const caseId = await served.bound(procedure);
    await presented(caseId);
    expect(await served.due(caseId, 'reply_l1')).toEqual([code]);
  }
});

test('procedural-rules: a directive and a statutory classification matter follow their own steps, never the ordinary ones', async () => {
  const applicability = regimeA().applicability;
  const directive = await served.adopt('directive', {
    applicability: { ...applicability, procedureRoute: 'directive' }, transitions: [{ from: 'D1', to: 'D2', kind: 'escalate' }],
    stages: [{ key: 'D1', level: 1, label: 'Directive first step', waivable: false, isFinal: false, decisionAuthorityRef: 'Synthetic directive officer' },
      { key: 'D2', level: 2, label: 'Directive final step', waivable: false, isFinal: true, decisionAuthorityRef: 'Synthetic deputy head' }],
    clocks: [served.clock({ key: 'reply_l1', stageKey: 'D1', receiptMode: 'receipt', days: 20 })] });
  const classification = await served.adopt('classification', {
    applicability: { ...applicability, procedureRoute: 'statutory_classification' }, transitions: [],
    stages: [{ key: 'C1', level: 1, label: 'Classification review', waivable: false, isFinal: true, decisionAuthorityRef: 'Synthetic classification board' }],
    clocks: [served.clock({ key: 'reply_l1', stageKey: 'C1', receiptMode: 'receipt', days: 40 })] });
  for (const [procedure, due] of [[directive, '2027-03-29'], [classification, '2027-04-27']] as const) {
    const caseId = await served.bound(procedure);
    await presented(caseId);
    expect(await served.due(caseId, 'reply_l1'), `${procedure.route} (FED-08, REP-18)`).toBe(due);
  }
  // With no adopted track of its own the matter gets no date.
  const orphan = await served.bound({ ...ordinary, route: 'statutory_classification' });
  await presented(orphan);
  expect(await served.due(orphan, 'reply_l1')).toEqual(['no_applicable_rule_set']);
});

test('procedural-rules: nothing runs until the determinations the instrument asks for are recorded', async () => {
  const gated = await served.adopt('gated', { requiredDeterminations: ['statutory_exclusion_reviewed'] });
  const caseId = await served.bound(gated);
  await presented(caseId);
  expect(await served.due(caseId, 'reply_l1'), 'FED-01').toEqual(['determination_required']);
  expect((await served.bind(caseId, gated, { determinations: { statutory_exclusion_reviewed: true } })).status).toBe(200);
  expect(await served.due(caseId, 'reply_l1')).toBe('2027-03-15');
});

test('procedural-rules: an extension needs both parties, the parent where named, and comes before the deadline', async () => {
  const extension = { agreedOnDay: '2027-03-10', ...both, parentPartyRef: null, form: 'written', additionalDays: 5, clockKey: 'reply_l1' };
  const parental = await served.adopt('parental', withReply({ parentParticipationRequired: true }));
  const attempt = async (procedure: AdoptedProcedure, over: Record<string, unknown>) => {
    const caseId = await served.bound(procedure);
    await presented(caseId);
    expect((await served.fact(caseId, 'extension', { ...extension, ...over })).status).toBe(200);
    return served.due(caseId, 'reply_l1');
  };
  expect(await attempt(ordinary, {}), 'REP-12').toBe('2027-03-22');
  expect(await attempt(ordinary, { employerPartyRef: null })).not.toBe('2027-03-22');
  expect(await attempt(ordinary, { agreedOnDay: '2027-03-20', additionalDays: null, newDueDay: '2027-03-26' })).toEqual(['extension_after_expiry']);
  expect(await attempt(parental, {})).not.toBe('2027-03-22');
  expect(await attempt(parental, { parentPartyRef: 'synthetic-parent' })).toBe('2027-03-22');
});

test('procedural-rules: an extension or an abeyance is granted by the office the instrument names, for that case', async () => {
  const decided = await served.adopt('decided', { ...withReply({ decisionAuthority: authority('procedure.extension.decide'), lateGrantPermitted: true }),
    pauseGovernance: { kinds: ['joint_mediation', 'abeyance'], abeyanceAuthority: authority('procedure.abeyance.grant') } });
  const caseId = await served.bound(decided);
  const elsewhere = await served.bound(decided);
  await presented(caseId);
  const extension = { agreedOnDay: '2027-03-10', ...both, parentPartyRef: null, form: 'written', additionalDays: 5, clockKey: 'reply_l1', applicationDay: '2027-03-09' };
  const granted = (mandateId: string, over = {}) => ({ ...extension, decision: { kind: 'granted', decidedOnDay: '2027-03-10', mandateId, ...over } });
  // An office over another case decides nothing here, and an application alone extends nothing (FED-06).
  const wrongCase = await caseMandate('vicePresident', 'treasurer', 'procedure.extension.decide', elsewhere);
  expect([403, 409]).toContain((await served.fact(caseId, 'extension', granted(wrongCase), 'vicePresident')).status);
  const application = await served.fact(caseId, 'extension', extension);
  expect(application.status).toBe(200);
  expect(await served.due(caseId, 'reply_l1')).toEqual(['extension_decision_pending']);
  // A grant after expiry stands only because this instrument permits it and the decision says so.
  const mandateId = await caseMandate('vicePresident', 'treasurer', 'procedure.extension.decide', caseId);
  expect((await served.fact(caseId, 'extension', { ...granted(mandateId, { decidedOnDay: '2027-03-20', permittedLate: true }), agreedOnDay: '2027-03-20', additionalDays: null, newDueDay: '2027-03-26' }, 'vicePresident')).status).toBe(200);
  expect((await institution.post('handler', `/api/grievances/${caseId}/procedure/facts/${application.data.factId}/void`, { reason: 'Answered by the decision' })).status).toBe(200);
  expect(await served.due(caseId, 'reply_l1')).toBe('2027-03-26');

  // Joint mediation needs both parties, an abeyance its office; while one is open there is no date (FED-09, REP-03).
  const paused = await served.bound(decided);
  await presented(paused);
  const pause = { startDay: '2027-03-08', endDay: '2027-03-12', reason: 'Synthetic pause', authority: 'Synthetic Art. 18.9' };
  expect([403, 409]).toContain((await served.fact(paused, 'pause', { ...pause, kind: 'abeyance', mandateId: wrongCase }, 'vicePresident')).status);
  expect((await served.fact(paused, 'pause', { ...pause, kind: 'joint_mediation', ...both })).status).toBe(200);
  expect(await served.due(paused, 'reply_l1')).toBe('2027-03-22');
  expect((await served.fact(paused, 'pause', { ...pause, startDay: '2027-03-15', endDay: null, kind: 'joint_mediation', ...both })).status).toBe(200);
  expect(await served.due(paused, 'reply_l1')).toEqual(['clock_paused']);
});

test('procedural-rules: one employer representative hears one level, and only a waivable level is skipped', async () => {
  const caseId = await served.bound(ordinary);
  const hearing = (stageKey: string, employerDecisionMakerRef: string) => served.fact(caseId, 'level_hearing', { stageKey, employerDecisionMakerRef });
  expect((await hearing('L1', 'manager-1')).status).toBe(200);
  expect((await hearing('L2', 'manager-1')).status, 'REP-20').toBe(409);
  expect((await hearing('L2', 'manager-2')).status).toBe(200);
  const waiver = (fromStageKey: string, toStageKey: string) => served.fact(caseId, 'level_waiver', { fromStageKey, toStageKey, ...both, agreedOnDay: '2027-03-02' });
  expect((await waiver('L1', 'L3')).status, 'REP-13').toBe(200);
  expect((await waiver('L2', 'L3')).status, 'no level lies between').toBe(409);
});

test('procedural-rules: a member who withdraws leaves the group matter, its other participants and the record standing', async () => {
  const caseId = served.grievance('group');
  const consent = (member: 'member' | 'otherMember' | 'boardMember', employerPortionRef = 'portion-north') => institution.post('handler', `/api/grievances/${caseId}/group-participants`, {
    memberUserId: PEOPLE[member].userId, employerPortionRef, consentForm: 'written_signature', consentEvidenceRef: `synthetic:consent:${member}`, consentedAt: MARCH_1 });
  const state = async () => (await institution.get('handler', `/api/grievances/${caseId}/group-participants`)).data;
  expect(await state()).toMatchObject({ readyToFile: false, reasons: ['fewer_than_two_consenting_participants'] });
  expect((await consent('member')).data).toMatchObject({ readyToFile: false });
  expect((await consent('otherMember', 'portion-south')).status, 'one portion of the employer (FED-02)').toBe(409);
  expect((await consent('otherMember')).data).toMatchObject({ readyToFile: true });
  expect((await consent('boardMember')).status).toBe(200);
  const participants = (await state()).participants as { id: string; member_user_id: string }[];
  const leaving = participants.find((entry) => entry.member_user_id === PEOPLE.boardMember.userId)!;
  expect((await institution.post('handler', `/api/grievances/${caseId}/group-participants/${leaving.id}/withdraw`, { reason: 'Synthetic withdrawal', evidenceRef: null })).status, 'FED-03').toBe(200);
  const after = await state();
  expect(after).toMatchObject({ readyToFile: true, activeParticipants: 2 });
  expect(after.participants).toHaveLength(3);
});

test('procedural-rules: a policy matter goes to the final level on two offices, and an employer matter keeps the employer number', async () => {
  const policy = await served.adopt('policy', { applicability: { ...regimeA().applicability, procedureRoute: 'policy' }, workflow: { policyApprovalOffices: ['secretary_treasurer', 'vice_president'] } });
  const caseId = await served.bound(policy, {}, 'policy');
  const filing = await served.record(caseId, 'policy_filing', { routeToFinalLevel: true, summary: 'Synthetic policy matter' });
  expect(filing.status, `REP-02 ${filing.code}`).toBe(200);
  const approve = (who: 'handler' | 'treasurer' | 'vicePresident') => served.record(caseId, 'filing_approval', { decision: 'approve', note: null }, filing.data.recordId, who);
  expect((await approve('handler')).status, 'the requester').toBe(403);
  expect((await approve('treasurer')).status).toBe(200);
  expect((await approve('treasurer')).status, 'one office once').toBe(409);
  // A refusal undoes its request, and its record does not go with it.
  const refusals = await queryOwnedRuntime<{ refused: string; author: string }>(`SELECT details->>'refused' AS refused, user_id AS author FROM public.audit_logs
    WHERE resource_id=$1 AND action='grievance_representation.filing_approval' AND details->>'outcome'='failure'`, [caseId]);
  expect(refusals.map((entry) => `${entry.author} ${entry.refused}`).sort()).toEqual([`${PEOPLE.handler.userId} self_approval`, `${PEOPLE.treasurer.userId} already_approved`].sort());
  expect((await approve('vicePresident')).data.approvals[0]).toMatchObject({ required: 2, distinctOffices: 2, approved: true });
  // The employer's own matter is received with its number and the form it arrived in (REP-04).
  const received = { employerRef: 'employer-1', employerCaseRef: 'EMP-2027-14', receivedOnDay: '2027-03-01', form: 'alternate_compliant_form', employerAcknowledgementRef: null, summary: 'Synthetic employer matter' };
  expect((await served.record(caseId, 'employer_initiated_filing', received)).status).toBe(200);
  const records = (await institution.get('handler', `/api/grievances/${caseId}/representation-records`)).data.records as { record_kind: string; payload: object }[];
  expect(records.find((record) => record.record_kind === 'employer_initiated_filing')?.payload).toMatchObject(received);
});

test('procedural-rules: a missed deadline closes nothing, and only the office named may confirm or excuse it', async () => {
  // The reference day and the clock are in the past, so the escalation deadline has gone by.
  const reviewed = await served.adopt('reviewed', { workflow: { disposition: { abandonmentClause: 'Synthetic Art. 18.20', beyondControlClause: 'Synthetic Art. 18.21', escalationClockKeys: ['escalate_l1'],
    reviewIndependent: true, reviewAuthority: authority('case.review') } },
    clocks: regimeA().clocks.map((clock) => ({ ...clock, holidayCalendarKey: null, calendar: { ...clock.calendar, holidays: 'not_applicable' as const } })) });
  const caseId = await served.bound(reviewed, { referenceDay: '2026-03-02' });
  expect((await served.trigger(caseId, 'decision_conveyed', { receivedAt: '2026-03-02T15:00:00Z' })).status).toBe(200);
  const missed = await served.calculate(caseId, 'escalate_l1');
  expect(missed.dueDay).toBe('2026-03-16');
  const status = async () => (await institution.get('handler', `/api/grievances/${caseId}`)).data;
  const before = (await status()).status;
  const finding = await served.record(caseId, 'abandonment', { basis: 'missed_escalation_finding', evidenceRef: 'synthetic:deadline', missedDeadlineId: missed.deadlineId, note: 'Synthetic finding' });
  expect(finding.status, `REP-14 ${finding.code}`).toBe(200);
  expect((await status()).status, 'a finding closes nothing').toBe(before);
  const beyond = await served.record(caseId, 'beyond_control_exception', { reason: 'Synthetic closure of the office', evidenceRef: 'synthetic:notice', affectedDeadlineId: missed.deadlineId });
  expect(beyond.status).toBe(200);
  const review = (mandateId: string, who: 'handler' | 'vicePresident') => served.record(caseId, 'abandonment_review',
    { outcome: 'resume_escalation', beyondControlRecordId: beyond.data.recordId, mandateId, evidenceRef: 'synthetic:review', note: 'Synthetic review' }, finding.data.recordId, who);
  expect((await review(randomUUID(), 'handler')).status, 'its author does not review it').toBe(403);
  expect([403, 409]).toContain((await review(randomUUID(), 'vicePresident')).status);
  expect((await review(await caseMandate('vicePresident', 'treasurer', 'case.review', caseId), 'vicePresident')).status).toBe(200);
});

test('procedural-rules: adjudication waits for a finding, the parent approval and the representation the instrument asks for', async () => {
  const adjudicable = await served.adopt('adjudicable', { workflow: { adjudication: { sourceClause: 'Synthetic Art. 20', eligibleCategories: ['termination'], referralClockKey: 'referral',
    determinationAuthority: authority('case.determine_adjudicability'), parentApproval: { ...authority('case.approve_adjudication'), partyRef: 'synthetic-parent', recordingMode: 'approved_delegated_signatory' },
    representationAuthority: authority('case.represent_adjudication') } } });
  const finding = (caseId: string, mandateId: string) => served.record(caseId, 'adjudicability_finding', { decision: 'eligible', mandateId, evidenceRef: 'synthetic:determination', note: 'Synthetic determination' }, null, 'vicePresident');
  // The instrument does not send every category to adjudication (REP-15).
  const ordinaryMatter = await served.bound(adjudicable, { matterCategory: 'scheduling' });
  expect((await finding(ordinaryMatter, randomUUID())).status).toBe(409);
  const caseId = await served.bound(adjudicable, { matterCategory: 'termination' });
  expect([403, 409]).toContain((await finding(caseId, randomUUID())).status);
  const eligible = await finding(caseId, await caseMandate('vicePresident', 'treasurer', 'case.determine_adjudicability', caseId));
  expect(eligible.status, eligible.code).toBe(200);
  const answer = (kind: string, mandateId: string, who: 'vicePresident' | 'treasurer') => served.record(caseId, kind, { mandateId, evidenceRef: `synthetic:${kind}`, note: 'Synthetic approval' }, eligible.data.recordId, who);
  expect((await answer('adjudication_approval', randomUUID(), 'vicePresident')).status, 'not the author of the finding').toBe(403);
  expect((await answer('adjudication_approval', await caseMandate('treasurer', 'vicePresident', 'case.approve_adjudication', caseId), 'treasurer')).status).toBe(200);
  expect((await answer('adjudication_representation', await caseMandate('treasurer', 'vicePresident', 'case.represent_adjudication', caseId), 'treasurer')).status).toBe(200);
});

test('procedural-rules: a representative who carries all the cases they may is refused another, for that reason', async () => {
  const caseId = await served.create('individual');
  await institution.mandate('officer', 'supervisory', ['read', 'assign'], 'treasurer', { sourceInstrument: `Synthetic workload ${randomUUID().slice(0, 8)}`, scope: { resourceIds: [caseId] } });
  await served.capacity('as many as now');
  try {
    const full = await served.assign(caseId);
    expect(full.status, 'REP-18 it is their workload, not the officer’s authority').toBe(409);
    expect(JSON.stringify([full.code, full.data])).toMatch(/limit of open cases/);
  } finally { await served.capacity(1000); }
  expect((await served.assign(caseId)).status).toBe(200);
});

test('procedural-rules: rules written for one bargaining group govern that group only, and ask for the group when it is not recorded', async () => {
  const oneGroup = await served.adopt('one-group', { applicability: { ...regimeA().applicability, bargainingGroups: ['group-x'] } });
  const caseId = await served.bound(oneGroup);
  await presented(caseId);
  expect(await served.due(caseId, 'reply_l1'), 'REP-19').toBe('2027-03-15');
  const other = await served.bound(oneGroup, { bargainingGroup: 'group-y' });
  await presented(other);
  expect(await served.due(other, 'reply_l1'), 'REP-19 another group').toEqual(['no_applicable_rule_set']);
  expect((await served.bind(other, oneGroup, { bargainingGroup: null })).status).toBe(200);
  expect(await served.due(other, 'reply_l1'), 'REP-19 the group is not recorded').toEqual(['missing_matter_fact']);
});

test('procedural-rules: another organization finds neither the matter nor the instrument', async () => {
  const caseId = await served.bound(ordinary);
  for (const path of [`/api/grievances/${caseId}/procedure`, `/api/grievances/${caseId}/representation-records`, `/api/grievances/${caseId}/group-participants`])
    expect([403, 404]).toContain((await institution.get('foreigner', path)).status);
  expect([403, 404]).toContain((await institution.post('foreigner', `/api/grievances/${caseId}/procedure/calculate`, { clockKey: 'reply_l1' })).status);
  const listed = await institution.get('foreigner', '/api/procedural-rules/rule-sets');
  expect(JSON.stringify(listed.data)).not.toContain(ordinary.ruleSetId);
});
