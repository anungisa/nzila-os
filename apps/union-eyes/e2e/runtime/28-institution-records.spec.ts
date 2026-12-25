/**
 * An institution's own records, reached only through the served application: what is known of a member, who decides a disputed allocation, which person a source number
 * names, which version of a rule stood when, who may sign for the union, and who may vote in what. Each record is documentary; none of them confers access by itself.
 */
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { UE_TEST_ORGS } from '../../tests/fixtures/test-orgs';
import { PEOPLE, ServedInstitution, daysAhead, type Person } from '../helpers/served-institution';
import { ServedProcedure } from '../helpers/served-procedure';

const institution = new ServedInstitution();
const served = new ServedProcedure(institution);
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const evidence = { evidenceRef: 'synthetic:evidence', note: null };
/** The organization's own directory entry for each person named. */
const directory = new Map<string, string>();
const entry = (who: Person) => directory.get(PEOPLE[who].userId)!;

test.describe.configure({ mode: 'default', timeout: 180_000 });
test.beforeAll(async () => {
  test.setTimeout(240_000);
  const { data } = await institution.get('administrator', '/api/members?limit=200');
  for (const member of (data.members ?? data) as { id: string; userId?: string; user_id?: string }[]) directory.set(String(member.userId ?? member.user_id), member.id);
  await institution.installOffices();
});
test.afterAll(async () => {
  test.setTimeout(180_000);
  await institution.close();
});

const lifecycle = (who: Person, member: Person = 'member') => institution.get(who, `/api/members/${entry(member)}/lifecycle`);
/** Records one fact at the facet's present revision. */
async function fact(who: Person, facet: string, value: string, over: Record<string, unknown> = {}) {
  const { data } = await lifecycle('administrator');
  return institution.post(who, `/api/members/${entry('member')}/lifecycle`, {
    operationId: randomUUID(), facet, value, expectedRevision: data.headRevisions[facet] ?? 0, effectiveFrom: minutesAgo(1), effectiveUntil: null, reviewState: 'documented', ...evidence, ...over });
}
const current = async (facet: string) => ((await lifecycle('administrator')).data.current as { facet: string; value: string; evidenceRef: string }[]).filter((row) => row.facet === facet);

test('institution-records: each fact about a member stands alone with its source, and none opens an account, a case or a vote', async () => {
  const before = (await institution.get('member', '/api/grievances')).status;
  for (const [facet, value] of [['represented_worker', 'represented'], ['membership_card', 'recorded'], ['standing', 'exception_recorded'], ['representation_rights', 'recorded'], ['membership_status', 'on_leave']])
    expect((await fact('administrator', facet, value, { evidenceRef: `synthetic:${facet}` })).status, facet).toBe(200);
  for (const facet of ['represented_worker', 'membership_card', 'standing', 'representation_rights', 'membership_status'])
    expect(await current(facet), `MEM-02 ${facet}`).toMatchObject([{ evidenceRef: `synthetic:${facet}` }]);
  expect((await lifecycle('administrator')).data.accountAccess, 'MEM-02').toBe('separate');
  expect((await institution.get('member', '/api/grievances')).status, 'recording leave changes no access').toBe(before);
  // Standing under exception: the member is still represented and still files (REP-22).
  const filed = await institution.post('member', '/api/cases/intake', {
    memberId: PEOPLE.member.userId, caseType: 'discipline', priority: 'medium', title: `Synthetic filing on exception ${institution.runId}`, description: 'Synthetic matter; no actual dispute or deadline.', incidentDate: minutesAgo(60), location: 'Synthetic workplace' });
  expect([200, 201], `REP-22 ${filed.status} ${filed.code}`).toContain(filed.status);
  // The member reads their own record; a colleague and another organization do not.
  expect((await lifecycle('member')).status).toBe(200);
  for (const stranger of ['otherMember', 'foreigner'] as const) expect([403, 404], stranger).toContain((await lifecycle(stranger)).status);
  expect([403, 404], 'a member writes no fact').toContain((await fact('member', 'standing', 'in_standing')).status);
});

test('institution-records: leaving, returning and retiring add to a member’s history and rewrite none of it', async () => {
  const length = async () => ((await lifecycle('administrator')).data.history as unknown[]).length;
  const started = await length();
  const operationId = randomUUID();
  const { data } = await lifecycle('administrator');
  const body = { operationId, facet: 'membership_status', value: 'inactive', expectedRevision: data.headRevisions.membership_status ?? 0, effectiveFrom: minutesAgo(1), effectiveUntil: null, reviewState: 'documented', ...evidence };
  const path = `/api/members/${entry('member')}/lifecycle`;
  expect((await institution.post('administrator', path, body)).status, 'MEM-05').toBe(200);
  expect((await institution.post('administrator', path, body)).data.replay, 'the same command again').toBe(true);
  expect((await institution.post('administrator', path, { ...body, value: 'retired' })).status, 'the same command saying something else').toBe(409);
  expect((await institution.post('administrator', path, { ...body, operationId: randomUUID(), value: 'retired' })).status, 'a stale reading').toBe(409);
  for (const value of ['active', 'retired', 'active']) expect((await fact('administrator', 'membership_status', value)).status, value).toBe(200);
  expect(await length()).toBe(started + 4);
  expect(await current('membership_status')).toMatchObject([{ value: 'active' }]);
  for (const method of ['PUT', 'PATCH', 'DELETE'] as const) expect([404, 405], `${method} history`).toContain((await institution.call('administrator', method, path, {})).status);
});

test('institution-records: an allocation in dispute completes for nobody until the offices concerned have reviewed it again', async () => {
  const request = { operationId: randomUUID(), memberId: entry('member'), destinationOrganizationId: UE_TEST_ORGS.secondary.id, effectiveFrom: daysAhead(30), consentEvidenceRef: 'synthetic:consent', ...evidence };
  expect([403, 404], 'a member moves nobody').toContain((await institution.post('otherMember', '/api/membership-transfers', { ...request, operationId: randomUUID() })).status);
  expect((await institution.post('administrator', '/api/membership-transfers', { ...request, operationId: randomUUID(), destinationOrganizationId: institution.organizationId })).status, 'to itself').toBe(400);
  const requested = await institution.post('administrator', '/api/membership-transfers', request);
  expect(requested.status, `MEM-03 ${requested.code}`).toBe(200);
  const { transferId } = requested.data.event;
  let revision = requested.data.event.revision as number;
  const advance = async (who: Person, action: string, expectedRevision = revision) => {
    const answer = await institution.post(who, `/api/membership-transfers/${transferId}`, { operationId: randomUUID(), action, expectedRevision, ...evidence });
    if (answer.status === 200) revision = answer.data.event.revision;
    return answer.status;
  };
  expect([403, 404, 409], 'nothing completes unreviewed').toContain(await advance('administrator', 'completed'));
  expect(await advance('member', 'disputed'), 'the member disputes it').toBe(200);
  expect([403, 404, 409], 'MEM-03 a dispute is never completed over').toContain(await advance('administrator', 'completed'));
  expect(await advance('member', 'appealed')).toBe(200);
  expect([403, 404, 409]).toContain(await advance('administrator', 'completed'));
  expect(await advance('administrator', 'cancelled', revision - 1), 'a stale reading').toBe(409);
  // It is the member's own record, and it moves no case and opens nothing at the destination (MEM-01).
  const own = (await institution.get('member', '/api/membership-transfers?subject=self')).data;
  expect(own).toMatchObject({ accountAccessChanged: false, historyRemainsInOrigin: true });
  expect((own.events as { transferId: string; action: string }[]).filter((event) => event.transferId === transferId).map((event) => event.action).sort()).toEqual(['appealed', 'disputed', 'requested']);
  expect([403, 404]).toContain((await institution.get('foreigner', `/api/members/${entry('member')}/lifecycle`)).status);
  expect(await advance('administrator', 'cancelled')).toBe(200);
});

test('institution-records: a source number is given to one person by an administrator, never guessed, and never to two', async () => {
  const number = `00${institution.runId}`;
  const open = (who: Person, candidateMemberIds: string[], externalMemberId = number) =>
    institution.post(who, '/api/member-identity-reviews', { operationId: randomUUID(), sourceSystem: `synthetic-${institution.runId}`, externalMemberId, candidateMemberIds, ...evidence });
  expect((await open('administrator', [randomUUID()])).status, 'MEM-04 an unknown candidate').toBe(404);
  expect([403, 404]).toContain((await open('member', [entry('otherMember')])).status);
  // Two people of the directory who hold no source number yet: each keeps the one they are given.
  const reviews = (await institution.get('administrator', '/api/member-identity-reviews')).data as { candidates: { id: string; externalId: string | null; canonicalIdentity: boolean }[] };
  const [first, second] = reviews.candidates.filter((candidate) => !candidate.externalId && candidate.canonicalIdentity && candidate.id !== entry('member')).map((candidate) => candidate.id);
  const review = await open('administrator', [first, second]);
  expect(review.status, `MEM-04 ${review.code}`).toBe(200);
  const decide = (who: Person, event: { reviewId: string; revision: number }, selectedMemberId: string | null, decision = 'resolve') =>
    institution.post(who, `/api/member-identity-reviews/${event.reviewId}`, { operationId: randomUUID(), expectedRevision: event.revision, decision, selectedMemberId, ...evidence });
  expect((await decide('administrator', review.data.event, entry('member'))).status, 'someone who was not a candidate').toBe(409);
  expect([403, 404], 'a steward decides no identity').toContain((await decide('steward', review.data.event, first)).status);
  const resolved = await decide('administrator', review.data.event, first);
  expect(resolved.status, `MEM-01 ${resolved.code}`).toBe(200);
  expect(resolved.data.event, 'the leading zeros are the number').toMatchObject({ status: 'resolved', externalMemberId: number, selectedMemberId: first });
  // The same number for a second person is refused, and people are never merged.
  const again = await open('administrator', [second]);
  expect((await decide('administrator', again.data.event, second)).status, 'MEM-01 one number, one person').toBe(409);
  expect((await decide('administrator', again.data.event, null, 'reject')).status).toBe(200);
  expect((await institution.post('administrator', '/api/members/merge', { sourceId: second, targetId: first })).status, 'MEM-04').toBe(501);
});

test('institution-records: a new version of an instrument waits for its approval and leaves the one before it as it was', async () => {
  const versions = `/api/governance/instruments/interpretation/synthetic-${institution.runId}/versions`;
  const append = (text: string, sourceInstrument = 'Synthetic resolution', who: Person = 'president', approver: Person = 'vicePresident') =>
    institution.post(who, versions, { content: { text }, sourceInstrument, namedApproverIds: [PEOPLE[approver].userId] });
  const history = async () => (await institution.get('administrator', versions)).data;
  const first = await append('First interpretation');
  expect(first.status, `GOV-03 ${first.code}`).toBe(201);
  const approve = (versionId: string, who: Person = 'president') => institution.post(who, `${versions}/${versionId}/approve`);
  expect((await approve(first.data.versionId)).status, 'not before anyone approved').not.toBe(200);
  expect([403, 409], 'its author does not approve it').toContain((await institution.post('president', `/api/governance/authority/approvals/${first.data.approvalRequestId}/decisions`, { decision: 'approved' })).status);
  expect([403, 409], 'a title alone does not').toContain((await institution.post('treasurer', `/api/governance/authority/approvals/${first.data.approvalRequestId}/decisions`, { decision: 'approved' })).status);
  await institution.approve('vicePresident', first.data.approvalRequestId);
  expect((await approve(first.data.versionId)).status).toBe(200);
  const second = await append('Later reversal');
  const standing = JSON.stringify(await history());
  expect(standing, 'GOV-03 the pending one displaces nothing').toContain('First interpretation');
  expect((await approve(second.data.versionId)).status).not.toBe(200);
  await institution.approve('vicePresident', second.data.approvalRequestId);
  expect((await approve(second.data.versionId)).status).toBe(200);
  const kept = await history();
  const rows = (kept.versions ?? kept) as { id?: string; versionId?: string; content: { text: string } }[];
  expect(rows.find((row) => (row.id ?? row.versionId) === first.data.versionId)?.content, 'the first still reads as adopted').toEqual({ text: 'First interpretation' });
  expect([403, 404]).toContain((await institution.post('foreigner', `${versions}/${second.data.versionId}/approve`)).status);
});

test('institution-records: a final-level grievance is signed under a signing delegation its signatory accepted, never under a title', async () => {
  await institution.adoptRule('delegation', 'issue');
  await institution.adoptRule('delegation', 'revoke');
  await served.prepare({ individual: 1 });
  const caseId = served.grievance();
  const sign = (signingDelegationId: string, who: Person = 'treasurer') => served.record(caseId, 'final_level_handoff', {
    signedOnDay: '2027-03-01', signingDelegationId, receivingComponentRef: 'synthetic-component', packetDocumentRefs: ['synthetic:packet'], summary: 'Synthetic handoff' }, null, who);
  expect((await sign(randomUUID())).status, 'GOV-14 an office alone signs nothing').toBe(403);
  const delegate = async (actions: string[]) => String((await institution.must('vicePresident', '/api/governance/authority/delegations', {
    delegateUserId: PEOPLE.treasurer.userId, office: 'Vice-president', actions, resourceTypes: ['case'], effectiveAt: minutesAgo(1), expiresAt: daysAhead(30) })).delegationId);
  const reading = await delegate(['case:read']);
  await institution.must('treasurer', `/api/governance/authority/delegations/${reading}/accept`, {}, 200);
  expect((await sign(reading)).status, 'a delegation for something else').toBe(403);
  const signing = await delegate(['case:sign_on_behalf']);
  expect((await sign(signing)).status, 'not before it is accepted').toBe(403);
  await institution.must('treasurer', `/api/governance/authority/delegations/${signing}/accept`, {}, 200);
  expect((await sign(signing, 'vicePresident')).status, 'nor by anyone else').toBe(403);
  const signed = await sign(signing);
  expect(signed.status, `GOV-14 ${signed.code}`).toBe(200);
  await institution.must('vicePresident', `/api/governance/authority/delegations/${signing}/revoke`, { reason: 'Synthetic journey' }, 200);
  expect((await sign(signing)).status, 'nor once it is revoked').toBe(403);
  await institution.must('vicePresident', `/api/governance/authority/delegations/${reading}/revoke`, { reason: 'Synthetic journey' }, 200);
});

const policy = async (key: string, democratic_vote: unknown[], strike_ratification_vote: unknown[] = [{ kind: 'attestation', name: 'information_session' }]) => {
  const versions = `/api/governance/instruments/policy/${key}/versions`;
  const version = await institution.must('president', versions, { content: { schema: 'ue.member-rights.v1', rights: {
    democratic_vote: { allOf: democratic_vote }, strike_ratification_vote: { allOf: strike_ratification_vote }, representation: { allOf: [{ kind: 'fact', facet: 'represented_worker', anyOf: ['represented'] }] } } },
    sourceInstrument: 'Synthetic bylaw: membership rights', namedApproverIds: [PEOPLE.vicePresident.userId] });
  await institution.approve('vicePresident', version.approvalRequestId);
  await institution.must('president', `${versions}/${version.versionId}/approve`, {}, 200);
};
const card = { kind: 'fact', facet: 'membership_card', anyOf: ['recorded'] };
const session = async (type: string, governance?: unknown) => String((await institution.must('administrator', '/api/voting/sessions', {
  title: `Synthetic ${type} ${randomUUID().slice(0, 6)}`, type, meetingType: 'ratification', ...(governance ? { governance } : {}) })).id);
const snapshot = (sessionId: string, right: string, over: Record<string, unknown> = {}, who: Person = 'administrator') =>
  institution.post(who, `/api/voting/sessions/${sessionId}/eligibility`, { cutoffAt: new Date().toISOString(), right, ...over });

test('institution-records: each vote takes its voters from the adopted policy, and what cannot be settled goes to a person', async () => {
  test.setTimeout(240_000);
  const refused = await institution.post('president', '/api/governance/instruments/policy/member-rights/versions', { content: { schema: 'ue.member-rights.v1', rights: {
    representation: { allOf: [{ kind: 'fact', facet: 'standing', anyOf: ['in_standing'] }] } } }, sourceInstrument: 'Synthetic', namedApproverIds: [PEOPLE.vicePresident.userId] });
  expect(refused.status, 'REP-22 representation never hangs on standing').toBe(400);
  await fact('administrator', 'represented_worker', 'represented');
  await fact('administrator', 'membership_card', 'recorded');
  await policy('member-rights', [card]);
  const rights = async (who: Person) => institution.get(who, `/api/members/${entry('member')}/rights`);
  const outcome = ((await rights('member')).data.determinations as { right: string; outcome: string }[]).reduce<Record<string, string>>((all, row) => ({ ...all, [row.right]: row.outcome }), {});
  expect(outcome, 'AFP-06 the strike vote is its own question').toMatchObject({ representation: 'eligible', democratic_vote: 'eligible', strike_ratification_vote: 'requires_review', office_candidacy: 'not_eligible' });
  expect([403, 404]).toContain((await rights('otherMember')).status);

  // A standing exception alone neither gives nor takes the vote (GOV-05).
  await fact('administrator', 'standing', 'exception_recorded');
  expect(((await rights('member')).data.determinations as { right: string; outcome: string }[]).find((row) => row.right === 'democratic_vote')?.outcome, 'GOV-05').toBe('eligible');

  const amendment = await session('bylaw_amendment');
  expect([400, 409], 'AFP-06 one vote never uses another’s electorate').toContain((await snapshot(amendment, 'strike_ratification_vote')).status);
  expect((await snapshot(amendment, 'democratic_vote', {}, 'member')).status).toBe(403);
  const taken = await snapshot(amendment, 'democratic_vote');
  expect(taken.status, `AFP-08 ${taken.code}`).toBe(201);
  expect(taken.data.eligible).toBeGreaterThanOrEqual(1);
  expect((await snapshot(amendment, 'democratic_vote')).status, 'once').toBe(409);

  const strike = await session('strike_authorization');
  const attended = (memberIds: string[], heldAt = minutesAgo(60)) => ({ attestations: [{ name: 'information_session', heldAt, evidenceRef: 'Synthetic sign-in sheet', memberIds }] });
  expect((await snapshot(strike, 'strike_ratification_vote', attended([randomUUID()]))).status, 'a sheet that names nobody').toBe(400);
  const voters = await snapshot(strike, 'strike_ratification_vote', attended([entry('member')]));
  expect(voters.data, 'AFP-06 those who attended').toMatchObject({ eligible: 1, requiresReview: 0 });

  // Two adopted policies that disagree are put to a person, not chosen between (AFP-06, AFP-08).
  await policy('member-rights-local', [{ kind: 'fact', facet: 'membership_category', anyOf: ['regular'] }]);
  const disputed = await snapshot(await session('special_vote'), 'democratic_vote');
  expect(disputed.status, `AFP-06 ${disputed.code}`).toBe(409);
  await policy('member-rights-local', [card]);
  expect((await snapshot(await session('special_vote'), 'democratic_vote')).status).toBe(201);
});

test('institution-records: a vote counted elsewhere is recorded with its certifier and decided on the adopted threshold', async () => {
  const governance = {
    decisionRule: { base: 'votes_cast', numerator: 2, denominator: 3, comparison: 'at_least', sourceInstrument: 'Synthetic bylaw art. 4' },
    conduct: { method: 'external', timeZone: 'America/Toronto', appealWindowDays: 14, tieRule: 'refer_to_adopted_procedure', acclamationWhenUnopposed: false } };
  const certified = (accept: number, reject: number) => ({ provider: 'Synthetic paper count', reference: `COUNT-${institution.runId}`, certifiedBy: 'Synthetic returning officer', certifiedAt: minutesAgo(1),
    eligibleVoters: 30, spoiledBallots: 0, evidenceRef: 'Synthetic count sheet', options: [{ label: 'Accept', votes: accept }, { label: 'Reject', votes: reject }] });
  const record = (sessionId: string, body: unknown, who: Person = 'administrator') => institution.post(who, `/api/voting/sessions/${sessionId}/external-result`, body);
  const outcome = async (sessionId: string) => (await institution.get('administrator', `/api/voting/sessions/${sessionId}/results`)).data;
  const carried = await session('bylaw_amendment', governance);
  await snapshot(carried, 'democratic_vote');
  expect((await record(carried, certified(21, 9), 'member')).status).toBe(403);
  expect((await record(carried, { ...certified(21, 9), certifiedAt: daysAhead(1) })).status, 'certified tomorrow').toBe(400);
  expect((await record(carried, { ...certified(21, 9), ballots: [] })).status, 'AFP-07 no ballot is taken in').toBe(400);
  expect((await record(carried, certified(21, 9))).status, 'AFP-07').toBe(201);
  expect((await record(carried, certified(9, 21))).status, 'once').toBe(409);
  expect(await outcome(carried), 'GOV-05').toMatchObject({ certification: 'EXTERNALLY_CERTIFIED_RECORDED', decision: { outcome: 'carried', thresholdMet: true } });
  // More votes than the other side is not two thirds.
  const short = await session('bylaw_amendment', governance);
  await snapshot(short, 'democratic_vote');
  expect((await record(short, certified(19, 11))).status).toBe(201);
  const decided = await outcome(short);
  expect(decided.decision.thresholdMet, 'GOV-05 a plurality below the threshold').toBe(false);
  expect(decided.decision.outcome).not.toBe('carried');
  expect([403, 404]).toContain((await institution.get('foreigner', `/api/voting/sessions/${carried}/results`)).status);
});
