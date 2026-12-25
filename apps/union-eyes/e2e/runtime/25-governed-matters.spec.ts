/**
 * Governed matters through the served application: every kind of confidential institutional matter is opened, taken through its steps in order, decided only under the
 * adopted office, and read only by its own parties. Real sign-ins, real routes, the real database; the policy and every record are synthetic.
 */
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { BOARD, CONVENTION, OFFICE, PEOPLE, ServedInstitution, dayAhead, daysAhead, type MatterPolicies, type Person } from '../helpers/served-institution';

const day = '2026-05-01';
const decision = (outcome: string) => ({ outcome, reasons: 'Synthetic reasons' });
const decided = (...acts: string[]) => ({ decisions: Object.fromEntries(acts.map((act) => [act, OFFICE])) });

/** The institution's whole policy, adopted once: who decides what, and the periods and quorums its rules read. */
const POLICY: MatterPolicies = {
  jurisdiction_dispute: { decisions: { decided: OFFICE, 'appeal_decided:board': BOARD, 'appeal_decided:convention': CONVENTION }, parameters: { appealDays: 30 } },
  internal_discipline: { decisions: { decided: OFFICE, appeal_decided: BOARD }, parameters: { appealDays: 30 } },
  release_from_duty: decided('decided'),
  essential_services_agreement: decided('national_review_decided', 'version_effective'),
  workforce_adjustment: decided('decided'),
  staffing_recourse: decided('decided'),
  restricted_investigation: decided('decided'),
  accommodation: decided('decided'),
  final_binding_decision: decided('decision_recorded'),
  parent_referral: decided('referred'),
  delegated_adjudication_exception: decided('exception_decided'),
  general_meeting: { decisions: {}, parameters: { noticeDays: 7, quorum: 25 } },
  convention: { ...decided('resolution_decided'), parameters: { quorum: 1, resolutionDeadlineDays: 60 } },
  governance_record: decided('approved'),
  committee: decided('chair_appointed', 'vacancy_declared'),
  election_conduct: { ...decided('acclamation_declared', 'result_recorded'), parameters: { appealDays: 14 } },
  office_vacancy: decided('vacancy_declared'),
  board_resolution: { decisions: { board_decided: BOARD, executive_decided: OFFICE } },
};

/** One kind of matter: its opening, a step taken too early, and the path to its end with the refusals met on the way. */
interface Path {
  name: string;
  type: string;
  opening: Record<string, unknown>;
  subject?: Person;
  early: [string, Record<string, unknown>];
  /** Who hears its appeal, beside the officer who decides. */
  appeal?: Person;
  steps: Array<[act: string, payload: Record<string, unknown>, answer?: string]>;
}
const PATHS: Path[] = [
  { name: 'internal membership discipline: hearing, decision and appeal', type: 'internal_discipline', subject: 'member', appeal: 'boardMember', opening: { charges: 'Synthetic breach of the code of conduct', constitutionalRefs: ['Art. 12'] },
    early: ['hearing_held', { summary: 'Before any hearing was scheduled' }],
    steps: [['hearing_scheduled', { hearingDay: day, bodyRef: 'Trial committee' }], ['hearing_held', { summary: 'Heard both sides' }], ['decided', decision('reprimand')],
      ['closed', { finalDisposition: 'Closed before anyone could appeal' }, 'PRECONDITION_FAILED'], ['appealed', { grounds: 'A witness was refused' }],
      ['closed', { finalDisposition: 'Closed over an open appeal' }, 'PRECONDITION_FAILED'], ['appeal_decided', decision('upheld')], ['closed', { finalDisposition: 'Reprimand upheld' }]] },
  { name: 'essential services agreement: constituency to effective version', type: 'essential_services_agreement', opening: { bargainingUnitRef: 'Unit A', employerRef: 'Employer A', summary: 'Synthetic agreement' },
    early: ['consultation_recorded', { summary: 'Before any constituency' }],
    steps: [['committee_appointed', { members: ['m-1'] }], ['constituency_recorded', { worksites: ['Site 1'] }], ['consultation_recorded', { summary: 'Members consulted' }], ['negotiation_recorded', { summary: 'Draft reached', draftVersionRef: 'v-1' }],
      ['national_review_decided', decision('returned')], ['ratification_received', { receivedDay: day }, 'PRECONDITION_FAILED'], ['negotiation_recorded', { summary: 'Draft revised', draftVersionRef: 'v-2' }],
      ['national_review_decided', decision('endorsed')], ['ratification_received', { receivedDay: day }], ['version_effective', { agreementVersionRef: 'v-2', effectiveDay: day }]] },
  { name: 'workforce adjustment: options, deadline and choice', type: 'workforce_adjustment', subject: 'member', opening: { cohortRef: 'Cohort 1', agreementVersionRef: 'v-2', summary: 'Synthetic adjustment' },
    early: ['choice_recorded', { option: 'Transfer' }],
    steps: [['options_recorded', { options: ['Transfer', 'Education allowance'] }], ['deadline_set', { deadlineDay: '2028-01-15', purpose: 'Choose an option' }], ['choice_recorded', { option: 'Transfer' }], ['decided', decision('confirmed')], ['closed', {}]] },
  { name: 'staffing recourse: its own deadline and referral, never a grievance', type: 'staffing_recourse', subject: 'member', opening: { recourseKind: 'staffing', deadlineDay: '2028-02-29', summary: 'Synthetic independent recourse' },
    early: ['closed', {}],
    steps: [['grievance_filed', {}, 'UNKNOWN_ACT'], ['referred', { forumRef: 'Synthetic forum', referenceRef: 'recourse-7' }], ['decided', decision('upheld')], ['closed', {}]] },
  { name: 'member-authorized access request: authorization, retention and disposal', type: 'access_request', subject: 'member', opening: { institutionRef: 'Department A', purpose: 'Obtain my own file' },
    early: ['request_sent', { sentDay: day }],
    steps: [['authorization_recorded', { scope: 'My personnel file' }], ['request_sent', { sentDay: day }], ['material_received', { receivedDay: day, retentionRule: 'fixed_period', retainUntilDay: null }, 'INVALID_PAYLOAD'],
      ['material_received', { receivedDay: day, retentionRule: 'fixed_period', retainUntilDay: '2027-05-01' }], ['material_disposed', { disposedDay: '2027-05-01' }], ['closed', {}]] },
  { name: 'restricted investigation: classified material stays with its handler', type: 'restricted_investigation', subject: 'member', opening: { summary: 'Synthetic employer investigation', employerRef: 'Employer A' },
    early: ['decided', decision('no_action')],
    steps: [['material_received', { classification: 'classified', description: 'Investigation report' }], ['findings_recorded', { summary: 'Synthetic findings' }], ['decided', decision('represented')], ['closed', {}]] },
  { name: 'accommodation: response and outcome', type: 'accommodation', subject: 'member', opening: { needSummary: 'Ergonomic workstation', restrictedMedicalDetail: 'Synthetic lumbar condition' },
    early: ['closed', {}],
    steps: [['employer_response_recorded', { summary: 'Workstation offered' }], ['decided', decision('accommodated')], ['closed', {}]] },
  { name: 'statutory human-rights notice: served before it is filed', type: 'human_rights_notice', opening: { recipientRef: 'Commission', statuteRef: 'Synthetic act s. 40', relatedMatterRef: null },
    early: ['notice_filed', { filedDay: '2026-05-02', forumRef: 'Commission' }],
    steps: [['notice_served', { servedDay: day, method: 'Registered mail' }], ['notice_filed', { filedDay: '2026-05-02', forumRef: 'Commission' }]] },
  { name: 'final binding decision on a policy grievance: only the remedies the policy allows', type: 'final_binding_decision', opening: { grievanceKind: 'policy', grievanceRef: 'Case 9', forumRef: 'Adjudication board' },
    early: ['unknown_step', {}],
    steps: [['decision_recorded', { decisionDay: day, decisionMakerRef: 'Adjudicator A', remedies: ['compensation'], summary: 'Synthetic award' }, 'REMEDY_NOT_PERMITTED'],
      ['decision_recorded', { decisionDay: day, decisionMakerRef: 'Adjudicator A', remedies: ['declaration'], summary: 'Synthetic declaration' }]] },
  { name: 'referral to the affiliated parent: exhaustion, consent and receipt', type: 'parent_referral', opening: { parentRef: 'Parent body', caseRef: 'Case 1', summary: 'Synthetic referral' },
    early: ['release_consented', { releasedMaterialRef: 'Packet 1' }],
    steps: [['exhaustion_recorded', { internalStepsRef: 'Steps 1-3', summary: 'All steps used' }], ['consultation_recorded', { summary: 'Component consulted' }], ['release_consented', { releasedMaterialRef: 'Packet 1' }],
      ['referred', decision('referred')], ['closed', {}, 'PRECONDITION_FAILED'], ['receipt_recorded', { receivedDay: day }]] },
  { name: 'delegated adjudication exception: no grant under a refusal', type: 'delegated_adjudication_exception', opening: { parentRef: 'Parent body', caseRef: 'Case 3', scope: 'One hearing' },
    early: ['grant_recorded', { externalGrantRef: 'Grant 1', expiresDay: '2027-01-01' }],
    steps: [['exception_decided', decision('refused')], ['grant_recorded', { externalGrantRef: 'Grant 1', expiresDay: '2027-01-01' }, 'PRECONDITION_FAILED'], ['exception_decided', decision('approved')],
      ['grant_recorded', { externalGrantRef: 'Grant 1', expiresDay: '2027-01-01' }], ['receipt_recorded', { receivedDay: day }]] },
  { name: 'special meeting: notice, quorum and its declared agenda', type: 'general_meeting', opening: { meetingKind: 'special', meetingDay: '2026-06-20', noticeGivenDay: '2026-06-01', agendaItems: ['Strike mandate'] },
    early: ['motion_recorded', { agendaItem: 'Strike mandate', motion: 'Authorize a vote', outcome: 'carried' }],
    steps: [['quorum_recorded', { present: '20' }, 'PRECONDITION_FAILED'], ['quorum_recorded', { present: '30' }], ['motion_recorded', { agendaItem: 'Dues increase', motion: 'Raise dues', outcome: 'carried' }, 'PRECONDITION_FAILED'],
      ['motion_recorded', { agendaItem: 'Strike mandate', motion: 'Authorize a strike vote', outcome: 'carried' }], ['closed', { summary: 'Synthetic minutes' }]] },
  { name: 'oath of office: taken only under an approved record', type: 'governance_record', opening: { recordKind: 'oath_of_office', summary: 'Synthetic oath record' },
    early: ['oath_taken', { officeHolderUserId: PEOPLE.vicePresident.userId, takenDay: day }],
    steps: [['approved', decision('approved')], ['oath_taken', { officeHolderUserId: PEOPLE.vicePresident.userId, takenDay: day }], ['closed', {}]] },
  { name: 'referendum record: no vote is run, and no oath belongs to it', type: 'governance_record', opening: { recordKind: 'referendum', summary: 'Synthetic referendum record' },
    early: ['closed', {}],
    steps: [['approved', decision('approved')], ['oath_taken', { officeHolderUserId: PEOPLE.vicePresident.userId, takenDay: day }, 'PRECONDITION_FAILED'], ['closed', {}]] },
];

test.describe('governed matters over HTTP', () => {
  test.describe.configure({ mode: 'serial' });
  test.setTimeout(180_000);
  const institution = new ServedInstitution();
  const isOutside = async (id: string, people: Person[] = ['otherMember', 'steward', 'foreigner']) => {
    for (const outsider of people) {
      expect((await institution.readMatter(outsider, id)).status, `${outsider} reads nothing`).toBe(404);
      expect(await institution.listMatters(outsider)).not.toContain(id);
    }
  };

  test.beforeAll(async () => {
    test.setTimeout(180_000);
    await institution.installOffices();
  });
  test.afterAll(() => institution.close());

  test('governed-matters: a decision is refused until the organization adopts who takes it, and two responsibilities cannot share one office', async () => {
    const id = await institution.begin('jurisdiction_dispute', { claimantComponentRef: 'Local 1', respondentComponentRef: 'Local 2', summary: 'Synthetic boundary dispute' });
    await institution.adoptMatters({ release_from_duty: POLICY.release_from_duty });
    expect(await institution.act('vicePresident', id, 'decided', decision('claimant'), institution.byOffice())).toBe('DECISION_AUTHORITY_NOT_ADOPTED');
    const merged = await institution.post('president', '/api/governance/instruments/policy/governed-matters/versions', {
      content: { schema: 'ue.governed-matters.v1', types: { board_resolution: { decisions: { board_decided: OFFICE, executive_decided: OFFICE } } } }, sourceInstrument: 'Synthetic', namedApproverIds: [PEOPLE.vicePresident.userId] });
    expect(merged).toMatchObject({ status: 400, code: 'INSTRUMENT_CONTENT_INVALID' });
    await institution.adoptMatters(POLICY);
    expect(await institution.act('vicePresident', id, 'decided', decision('claimant'), institution.byOffice())).toBe(201);
  });

  test('governed-matters: a jurisdiction dispute goes from the executive to the board to convention, whose decision is final', async () => {
    const id = await institution.begin('jurisdiction_dispute', { claimantComponentRef: 'Local 1', respondentComponentRef: 'Local 2', summary: 'Synthetic boundary dispute' }, null, ['vicePresident', 'boardMember', 'officer']);
    const convention = await institution.mandate('officer', CONVENTION.mandateKind, [CONVENTION.power], 'vicePresident', { scope: { resourceIds: [institution.organizationId] } });
    const step = institution.act.bind(institution);
    expect(await step('boardMember', id, 'decided', decision('claimant'), institution.byBoard())).toBe('DECISION_MANDATE_NOT_HELD');
    expect(await step('vicePresident', id, 'decided', decision('claimant'), institution.byOffice())).toBe(201);
    expect(await step('president', id, 'appealed', { forum: 'convention', grounds: 'Skipping the board' })).toBe('PRECONDITION_FAILED');
    expect(await step('president', id, 'appealed', { forum: 'board', grounds: 'Boundary misread' })).toBe(201);
    expect(await step('vicePresident', id, 'appeal_decided', { forum: 'board', ...decision('upheld') }, institution.byOffice())).toBe('DECIDED_EARLIER');
    expect(await step('boardMember', id, 'appeal_decided', { forum: 'board', ...decision('varied') }, institution.byBoard())).toBe(201);
    expect(await step('president', id, 'appealed', { forum: 'convention', grounds: 'Final appeal' })).toBe(201);
    // The board does not hear the appeal from its own decision.
    expect(await step('boardMember', id, 'appeal_decided', { forum: 'convention', ...decision('upheld') }, institution.byBoard())).toBe('DECIDED_EARLIER');
    expect(await step('officer', id, 'appeal_decided', { forum: 'convention', ...decision('upheld') }, { decisionMandateId: convention })).toBe(201);
    expect(await step('president', id, 'appealed', { forum: 'convention', grounds: 'Once more' })).toBe('PRECONDITION_FAILED');
    expect(await step('president', id, 'closed', { finalDisposition: 'Territory split as varied' })).toBe(201);
    const record = (await institution.readMatter('vicePresident', id)).data;
    expect(record.acts.map((act: { act: string }) => act.act).filter((act: string) => act !== 'party_granted')).toEqual(['opened', 'decided', 'appealed', 'appeal_decided', 'appealed', 'appeal_decided', 'closed']);
    await isOutside(id);
  });

  for (const path of PATHS) {
    test(`governed-matters: ${path.name}`, async () => {
      const id = await institution.begin(path.type, path.opening, path.subject ?? null, ['vicePresident', ...(path.appeal ? [path.appeal] : [])]);
      expect(['OUT_OF_SEQUENCE', 'UNKNOWN_ACT']).toContain(await institution.act('president', id, path.early[0], path.early[1]));
      for (const [act, payload, answer = 201] of path.steps) {
        const appeal = act === 'appeal_decided';
        const decides = act in (POLICY[path.type]?.decisions ?? {});
        // Whoever decided does not hear the appeal, and the member it concerns neither runs their own hearing nor closes it.
        if (appeal) expect(await institution.act('vicePresident', id, act, payload, institution.byOffice())).toBe('DECIDED_EARLIER');
        if (path.appeal && !decides && act !== 'appealed') expect(await institution.act('member', id, act, payload)).toBe('ROLE_CANNOT_RECORD');
        // The person handling the matter holds no office: only its holder decides.
        if (decides) expect(await institution.act('president', id, act, payload, institution.byOffice()), `${act} by its handler`).not.toBe(201);
        expect([act, await institution.act(appeal ? path.appeal! : decides ? 'vicePresident' : 'president', id, act, payload, appeal ? institution.byBoard() : decides ? institution.byOffice() : {})]).toEqual([act, answer]);
      }
      expect((await institution.readMatter('president', id)).data.closed).toBe(true);
      expect(await institution.act('president', id, 'note_recorded', { note: 'After the end' })).toBe('MATTER_CLOSED');
      if (path.subject) {
        expect((await institution.readMatter(path.subject, id)).status, 'the member it concerns reads it').toBe(200);
        expect(await institution.listMatters(path.subject)).toContain(id);
      }
      await isOutside(id);
    });
  }

  test('governed-matters: a member opens only their own release request, never decides it, and a revoked party loses it at once', async () => {
    const opening = { fromDay: '2026-07-01', toDay: '2026-07-03', purpose: 'Convention delegate', policyRef: 'Leave policy 4' };
    const request = (subject: Person) => institution.openMatter('member', { matterType: 'release_from_duty', title: 'Union leave', subjectMemberUserId: PEOPLE[subject].userId, opening });
    expect((await request('otherMember')).code).toBe('OWN_REQUEST_ONLY');
    expect((await institution.openMatter('member', { matterType: 'office_vacancy', title: 'Declared by a member', subjectMemberUserId: null, opening: { office: 'Treasurer', summary: 'No office' } })).code).toBe('HANDLER_OFFICE_REQUIRED');
    const opened = await request('member');
    expect(opened.status).toBe(201);
    const id = String(opened.data.id);
    const act = async (who: Person, name: string, payload: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
      const { data } = await institution.readMatter('member', id);
      const answer = await institution.post(who, `/api/governed-matters/${id}/acts`, { operationId: randomUUID(), expectedRevision: data.revision, evidenceRef: null, decisionMandateId: null, act: name, payload, ...extra });
      return answer.status === 201 ? 201 : answer.code;
    };
    expect(await act('member', 'decided', decision('approved'), institution.byOffice())).toBe('SELF_DECISION');
    for (const [person, role] of [['vicePresident', 'handler'], ['steward', 'observer']] as const) expect(await act('member', 'party_granted', { principalUserId: PEOPLE[person].userId, role })).toBe(201);
    expect((await institution.readMatter('steward', id)).status).toBe(200);
    expect(await act('vicePresident', 'party_revoked', { principalUserId: PEOPLE.steward.userId, role: 'observer' })).toBe(201);
    expect((await institution.readMatter('steward', id)).status).toBe(404);
    expect(await act('vicePresident', 'decided', decision('approved'), institution.byOffice())).toBe(201);
    await isOutside(id);
  });

  test('governed-matters: the accommodation report counts matters and names nobody', async () => {
    const report = await institution.get('president', '/api/governed-matters/report?matterType=accommodation');
    expect(report.status).toBe(200);
    expect(report.data.closed).toBeGreaterThan(0);
    const text = JSON.stringify(report.data).toLowerCase();
    for (const secret of ['lumbar', PEOPLE.member.userId, 'workstation']) expect(text).not.toContain(secret.toLowerCase());
    expect((await institution.get('member', '/api/governed-matters/report?matterType=accommodation')).data.total).toBe(0);
  });

  test('governed-matters: board and executive responsibilities are decided under distinct mandates', async () => {
    const resolution = (responsibility: string) => institution.begin('board_resolution', { responsibility, summary: 'Synthetic resolution', equityGrantRef: null }, null, ['vicePresident', 'boardMember']);
    const board = await resolution('board');
    expect(await institution.act('vicePresident', board, 'board_decided', decision('adopted'), institution.byOffice())).toBe('DECISION_MANDATE_NOT_HELD');
    expect(await institution.act('boardMember', board, 'executive_decided', decision('adopted'), institution.byBoard())).toBe('PRECONDITION_FAILED');
    expect(await institution.act('boardMember', board, 'board_decided', decision('adopted'), institution.byBoard())).toBe(201);
    const executive = await resolution('national_executive');
    expect(await institution.act('boardMember', executive, 'executive_decided', decision('adopted'), institution.byBoard())).toBe('DECISION_MANDATE_NOT_HELD');
    expect(await institution.act('vicePresident', executive, 'executive_decided', decision('adopted'), institution.byOffice())).toBe(201);
    const gone = await institution.openMatter('president', { matterType: 'board_resolution', title: 'No such grant', subjectMemberUserId: null, opening: { responsibility: 'equity_grant_review', summary: 'Synthetic review', equityGrantRef: randomUUID() } });
    expect(gone.code).toBe('EQUITY_GRANT_NOT_LIVE');
  });

  test('governed-matters: a committee holds a power only through a live delegation to its own member that ends with its term', async () => {
    for (const operation of ['issue', 'revoke']) await institution.adoptRule('delegation', operation);
    const id = await institution.begin('committee', { committee: 'Bylaws', terms: 'Review the bylaws', termEndsDay: dayAhead(60) });
    expect(await institution.act('president', id, 'power_delegated', { delegationRef: randomUUID(), powers: ['case:read'] })).toBe('OUT_OF_SEQUENCE');
    expect(await institution.act('vicePresident', id, 'chair_appointed', { chairUserId: PEOPLE.treasurer.userId, reasons: 'Experience' }, institution.byOffice())).toBe(201);
    const delegate = async (to: Person, expiresAt: string, accept = true) => {
      const issued = await institution.must('vicePresident', '/api/governance/authority/delegations', { delegateUserId: PEOPLE[to].userId, office: 'Vice-president', actions: ['case:read'], resourceTypes: ['case'], effectiveAt: new Date(Date.now() - 60_000).toISOString(), expiresAt });
      if (accept) await institution.must(to, `/api/governance/authority/delegations/${issued.delegationId}/accept`, {}, 200);
      return String(issued.delegationId);
    };
    const confer = (delegationRef: string, powers = ['case:read']) => institution.act('president', id, 'power_delegated', { delegationRef, powers });
    const made: string[] = [];
    const attempt = async (to: Person, expiresAt: string, accept = true) => { made.push(await delegate(to, expiresAt, accept)); return made.at(-1)!; };
    expect(await confer(randomUUID())).toBe('DELEGATION_NOT_LIVE');
    expect(await confer(await attempt('officer', daysAhead(10)))).toBe('DELEGATE_NOT_ON_COMMITTEE');
    expect(await confer(await attempt('treasurer', daysAhead(80)))).toBe('DELEGATION_OUTLIVES_TERM');
    expect(await confer(await attempt('treasurer', daysAhead(20), false))).toBe('DELEGATION_NOT_LIVE');
    const live = await attempt('treasurer', daysAhead(30));
    expect(await confer(live, ['case:read', 'case:transition'])).toBe('POWER_NOT_DELEGATED');
    expect(await confer(live)).toBe(201);
    expect(await institution.act('president', id, 'closed')).toBe('COMMITTEE_POWERS_STILL_LIVE');
    for (const delegationId of made) await institution.must('vicePresident', `/api/governance/authority/delegations/${delegationId}/revoke`, { reason: 'Synthetic committee work finished' }, 200);
    expect(await institution.act('president', id, 'closed')).toBe(201);
  });

  test('governed-matters: an election uses one method in its own time zone, waits for its window, and a sole nominee is acclaimed', async () => {
    const opening = (method: string, over: Record<string, unknown> = {}) => ({ office: 'Treasurer', method, timeZone: 'America/Toronto', windowOpensAt: '2026-05-01T13:00:00Z', windowClosesAt: '2026-05-02T21:00:00Z', ...over });
    const zone = await institution.openMatter('president', { matterType: 'election_conduct', title: 'Unknown zone', subjectMemberUserId: null, opening: opening('paper', { timeZone: 'Synthetic/Nowhere' }) });
    expect(zone.code).toBe('INVALID_OPENING');
    const nominate = (id: string, person: Person) => institution.act('president', id, 'nomination_recorded', { nomineeUserId: PEOPLE[person].userId, nominatorRef: 'Floor' });
    const count = { countedAt: '2026-05-02T22:00:00Z', tally: ['A: 10', 'B: 8'] };
    const electronic = await institution.begin('election_conduct', opening('electronic'));
    for (const person of ['member', 'treasurer'] as const) expect(await nominate(electronic, person)).toBe(201);
    expect(await nominate(electronic, 'member')).toBe('PRECONDITION_FAILED');
    expect(await institution.act('president', electronic, 'paper_count_recorded', count), 'methods are never mixed').toBe('PRECONDITION_FAILED');
    expect(await institution.act('vicePresident', electronic, 'acclamation_declared', { electedUserId: PEOPLE.member.userId, reasons: 'Two are nominated' }, institution.byOffice())).toBe('PRECONDITION_FAILED');
    const paper = await institution.begin('election_conduct', opening('paper'));
    for (const person of ['member', 'treasurer'] as const) expect(await nominate(paper, person)).toBe(201);
    expect(await institution.act('president', paper, 'paper_count_recorded', { ...count, countedAt: '2026-05-02T20:00:00Z' }), 'nothing is counted before the window closes').toBe('PRECONDITION_FAILED');
    expect(await institution.act('president', paper, 'paper_count_recorded', count)).toBe(201);
    expect(await institution.act('vicePresident', paper, 'result_recorded', { electedUserId: PEOPLE.treasurer.userId, tieResolution: 'adopted_tie_rule', reasons: 'Tie broken by the adopted rule' }, institution.byOffice())).toBe(201);
    expect(await institution.act('president', paper, 'appeal_recorded', { grounds: 'Within the adopted window' })).toBe(201);
    const still = await institution.begin('election_conduct', opening('electronic', { windowClosesAt: daysAhead(3) }));
    expect(await nominate(still, 'member')).toBe(201);
    expect(await institution.act('vicePresident', still, 'result_recorded', { electedUserId: PEOPLE.member.userId, tieResolution: 'none', reasons: 'Too early' }, institution.byOffice())).toBe('PRECONDITION_FAILED');
    expect(await institution.act('vicePresident', still, 'acclamation_declared', { electedUserId: PEOPLE.member.userId, reasons: 'Only nominee' }, institution.byOffice())).toBe(201);
  });

  test('governed-matters: a convention accepts only delegates in the eligibility snapshot, and resolutions close before it', async () => {
    const id = await institution.begin('convention', { conventionDay: '2026-09-20', agendaItems: ['Resolutions'] });
    expect(await institution.act('president', id, 'delegate_credentialed', { delegateUserId: PEOPLE.member.userId, seat: 'delegate', eligibilitySessionId: randomUUID() })).toBe('NOT_IN_ELIGIBILITY_SNAPSHOT');
    expect(await institution.act('president', id, 'resolution_submitted', { resolutionRef: 'R-1', submittedDay: '2026-08-30', submittedByUserId: PEOPLE.member.userId, text: 'Filed too late' })).toBe('PRECONDITION_FAILED');
    expect(await institution.act('president', id, 'resolution_submitted', { resolutionRef: 'R-1', submittedDay: '2026-05-01', submittedByUserId: PEOPLE.member.userId, text: 'Filed by someone without credentials' })).toBe('PRECONDITION_FAILED');
    expect(await institution.act('president', id, 'quorum_recorded', { present: '1' })).toBe('OUT_OF_SEQUENCE');
  });
});
