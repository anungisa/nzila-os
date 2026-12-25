/**
 * Running the institution, reached only through the served application: incidents and their notices, legal holds, members' own privacy requests, support access in an
 * emergency, taking cases away, and withdrawing a source of knowledge. Whoever asks is never the one who approves.
 */
import { createHash, randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { queryOwnedRuntime } from '../../scripts/runtime/db-inspect';
import { UE_TEST_USERS as U } from '../../tests/fixtures/test-users';
import { daysAhead, PEOPLE, ServedInstitution, type Person } from '../helpers/served-institution';

const institution = new ServedInstitution();
const run = institution.runId;
const evidence = 'Synthetic evidence of what was done';
const undo: (() => Promise<unknown>)[] = [];

test.describe.configure({ mode: 'default', timeout: 180_000 });
test.beforeAll(async () => {
  test.setTimeout(180_000);
  await institution.adoptRule('supervisory', 'issue', { allowedPowers: ['read', 'assign', 'read_internal', 'transition'] });
});
test.afterAll(async () => {
  test.setTimeout(180_000);
  for (const step of undo.reverse()) await step();
  await institution.close();
});

/** An incident, and the acts on it with the version each one needs. */
async function incident(kind: 'operational' | 'privacy', severity: string, who: Person = 'administrator') {
  const input = { clientRequestId: randomUUID(), kind, severity, summary: `Synthetic ${kind} incident ${run}` };
  const { incident: opened } = await institution.must(who, '/api/admin/operations/incidents', input);
  let version = Number(opened.version);
  const act = async (action: string, more: Record<string, unknown> = {}, by: Person = who) => {
    const answer = await institution.post(by, `/api/admin/operations/incidents/${opened.id}`, { action, expectedVersion: version, ...(action === 'assign' ? {} : { evidence }), ...more });
    if (answer.status === 200) version = Number(answer.data.version);
    return answer;
  };
  return { id: opened.id as string, input, act, stale: () => version - 1 };
}

/** Who must be told, as the institution decides it: drafted by one executive and adopted by another, against the exact review it answers. */
async function assess(incidentId: string, decision: string, requiredRecipients: { recipientKind: string; recipientScope: string }[]) {
  const versions = `/api/governance/instruments/policy/privacy-notification.${incidentId}/versions`;
  const review = { reviewerUserId: PEOPLE.administrator.userId, applicableLaw: 'Synthetic privacy statute', decision, evidence };
  const version = await institution.must('president', versions, { content: { schema: 'ue.privacy-notification.v1', incidentId, review, requiredRecipients }, sourceInstrument: `Synthetic privacy assessment ${run}`, namedApproverIds: [PEOPLE.vicePresident.userId] });
  await institution.approve('vicePresident', version.approvalRequestId);
  await institution.must('president', `${versions}/${version.versionId}/approve`, {}, 200);
}

test('institution-operations: a privacy incident stays open until its review is adopted and every notice it requires is delivered', async () => {
  for (const who of ['member', 'officer'] as const) {
    expect((await institution.post(who, '/api/admin/operations/incidents', { clientRequestId: randomUUID(), kind: 'privacy', severity: 'low', summary: 'Synthetic incident refused' })).status, `AFP-10 ${who}`).toBe(403);
  }
  const privacy = await incident('privacy', 'low');
  expect((await privacy.act('contain')).data.status, 'OPS-05').toBe('contained');
  expect((await institution.post('administrator', `/api/admin/operations/incidents/${privacy.id}`, { action: 'remediate', expectedVersion: privacy.stale(), evidence })).status, 'a stale version').toBe(409);
  expect((await privacy.act('remediate')).data.status).toBe('remediated');
  expect((await privacy.act('close')).status, 'AFP-10 the privacy review is still owed').toBe(409);
  const required = await privacy.act('review_privacy', { applicableLaw: 'Synthetic privacy statute', decision: 'notification_required' });
  expect(required.status, required.code).toBe(200);
  const recipient = { recipientKind: 'affected_individuals', recipientScope: 'The synthetic members concerned' };
  const notices = `/api/admin/operations/incidents/${privacy.id}/notices`;
  const text = `Synthetic notice text of run ${run}`;
  expect((await institution.post('administrator', notices, { ...recipient, content: text })).status, 'nobody else has adopted the review').toBe(409);
  await assess(privacy.id, 'notification_required', [recipient]);
  expect((await institution.post('administrator', notices, { ...recipient, recipientScope: 'Someone the assessment does not name', content: text })).status).toBe(409);
  const prepared = await institution.must('administrator', notices, { ...recipient, content: text });
  const notice = (who: Person, body: Record<string, unknown>) => institution.post(who, `${notices}/${prepared.id}`, body);
  expect((await notice('administrator', { action: 'deliver', method: 'registered_mail', evidence })).status, 'not approved yet').toBe(409);
  expect((await notice('administrator', { action: 'approve' })).status, 'not by whoever prepared it').toBe(403);
  expect((await notice('president', { action: 'approve' })).data.state).toBe('approved');
  expect((await privacy.act('close')).status, 'OPS-05 approved is not delivered').toBe(409);
  const listed = (await institution.get('president', notices)).data;
  expect(listed.notices).toHaveLength(1);
  expect(JSON.stringify(listed), 'only a digest of the text is kept').not.toContain(text);
  expect([403, 404]).toContain((await institution.get('foreigner', notices)).status);

  const harmless = await incident('privacy', 'low');
  for (const action of ['contain', 'remediate']) expect((await harmless.act(action)).status).toBe(200);
  expect((await harmless.act('review_privacy', { applicableLaw: 'Synthetic privacy statute', decision: 'notification_not_required' })).status).toBe(200);
  expect((await harmless.act('close')).status, 'nobody else has adopted that nobody need be told').toBe(409);
  await assess(harmless.id, 'notification_not_required', []);
  expect((await harmless.act('close')).data.status, 'AFP-10').toBe('closed');
});

test('institution-operations: what a legal hold covers is kept until another administrator releases it', async () => {
  const holds = '/api/admin/retention/legal-holds';
  const before = (await institution.get('administrator', '/api/admin/retention')).data;
  expect(before.dataClasses.length, 'AFP-10 the schedule names its classes').toBeGreaterThan(0);
  expect(before.cryptographicErasure, 'expiry is not claimed to be erasure').toBe(false);
  const input = { dataClasses: [before.dataClasses[0].id], resourceIds: [randomUUID()], reason: 'Synthetic pending litigation', legalAuthority: `Synthetic order ${run}` };
  expect((await institution.post('officer', holds, input)).status).toBe(403);
  const placed = await institution.must('administrator', holds, input);
  const id = placed.id ?? placed.hold?.id;
  const release = (who: Person) => institution.post(who, `${holds}/${id}/release`, { reason: 'Synthetic order lifted' });
  expect((await release('administrator')).status, 'OPS-07 not by whoever placed it').toBe(403);
  expect((await release('secondAdministrator')).status).toBe(200);
  expect((await release('secondAdministrator')).status, 'once').toBe(409);
  const listed = (await institution.get('administrator', holds)).data.holds.find((row: { id: string }) => row.id === id);
  expect(listed, 'the record of it stays').toMatchObject({ released_by: PEOPLE.secondAdministrator.userId, placed_by: PEOPLE.administrator.userId });
});

test('institution-operations: a member asks for their own information, and only an assigned person answers', async () => {
  const input = { requestType: 'access', scopes: ['account_profile', 'consents', 'privacy_requests'], description: 'Synthetic request for my information', clientRequestId: randomUUID() };
  const made = await institution.must('member', '/api/privacy/dsar', input);
  const request = made.request ?? made;
  const mine = `/api/privacy/dsar/${request.id}`;
  expect((await institution.post('member', '/api/privacy/dsar', input)).status, 'the same request again is the same one').toBe(200);
  for (const who of ['otherMember', 'administrator', 'foreigner'] as const) expect((await institution.get(who, mine)).status, `AFP-10 ${who}`).toBe(404);
  const thread = `/api/privacy/threads/${request.threadId}`;
  const answer = (who: Person, action: string, more: Record<string, unknown> = {}) =>
    institution.post(who, thread, { action, body: 'Synthetic answer', expectedResponseId: null, clientRequestId: randomUUID(), ...more });
  expect((await answer('officer', 'respond', { coveredScopes: input.scopes })).status, 'nobody holds it yet').toBe(404);
  const designation = await institution.post('administrator', '/api/triage-designations', { scope: 'messages', userId: PEOPLE.officer.userId, expiresAt: daysAhead(1) });
  expect([201, 409], designation.code).toContain(designation.status);
  if (designation.status === 201) undo.push(() => institution.call('administrator', 'DELETE', `/api/triage-designations?designationId=${designation.data.id}`));
  expect((await institution.post('officer', `/api/messages/threads/${request.threadId}/assignment`, { action: 'assign', toStaffId: PEOPLE.officer.userId })).status).toBe(200);
  expect((await answer('officer', 'respond', { coveredScopes: input.scopes })).status, 'the identity is reviewed first').toBe(409);
  const verified = await answer('officer', 'verify_identity', { verificationBasis: 'authenticated_account_reviewed' });
  expect(verified.status, verified.code).toBe(200);
  const last = async () => (await institution.get('member', mine)).data.request.responses.at(-1).id as string;
  const responded = await answer('officer', 'respond', { coveredScopes: input.scopes, expectedResponseId: await last() });
  expect(responded.status, responded.code).toBe(200);
  const responseId = await last();
  expect((await institution.post('officer', `${mine}/export`, { expectedResponseId: responseId })).status, 'the file is the member’s alone').toBe(404);
  const file = await (await institution.api('member')).post(`${mine}/export`, { data: { expectedResponseId: responseId } });
  expect(file.status(), await file.text()).toBe(200);
  const digest = createHash('sha256').update(await file.body()).digest('hex');
  expect(file.headers()['x-privacy-export-sha256'], 'AFP-10').toBe(digest);
  expect((await file.text())).toContain(PEOPLE.member.email);
  expect((await institution.post('member', mine, { action: 'acknowledge', expectedResponseId: responseId, exportSha256: 'f'.repeat(64) })).status, 'another file').toBe(409);
  expect((await institution.post('member', mine, { action: 'acknowledge', expectedResponseId: responseId, exportSha256: digest })).status).toBe(200);
});

test('institution-operations: emergency support needs a live serious incident, a second administrator, and an independent review afterwards', async () => {
  const route = '/api/admin/support-access';
  const minor = await incident('operational', 'low');
  const serious = await incident('operational', 'high');
  const request = (incidentId: string, durationMinutes = 15) => institution.post('administrator', route, {
    granteeUserId: U.platformOperator.userId, reason: 'Synthetic emergency diagnosis', durationMinutes, emergency: { incidentId, justification: 'Synthetic service failure in progress' } });
  expect((await request(minor.id)).status, 'OPS-02 a minor incident is no emergency').toBe(409);
  expect((await request(serious.id, 120)).status, 'nor is two hours').toBe(400);
  const asked = await request(serious.id);
  expect(asked.status, asked.code).toBe(201);
  const id = asked.data.id ?? asked.data.grant?.id;
  const decide = (who: Person, action: string) => institution.post(who, `${route}/${id}`, { action, note: 'Synthetic decision' });
  const review = (who: Person) => institution.post(who, `${route}/${id}/review`, { outcome: 'appropriate', note: 'Synthetic review of the access' });
  expect((await decide('administrator', 'approve')).status, 'OPS-02 not by whoever asked').toBe(403);
  expect((await decide('president', 'approve')).data.status).toBe('approved');
  expect((await review('secondAdministrator')).status, 'while it is live').toBe(409);
  expect((await decide('administrator', 'revoke')).data.status).toBe('revoked');
  for (const who of ['administrator', 'president'] as const) expect((await review(who)).status, `OPS-02 ${who} took part`).toBe(403);
  expect((await review('secondAdministrator')).status).toBe(200);
  expect((await review('secondAdministrator')).status, 'once').toBe(409);
  const listed = ((await institution.get('president', route)).data as { id: string }[]).find((row) => row.id === id);
  expect(listed).toMatchObject({ status: 'revoked', emergency: { incidentId: serious.id, reviewOutcome: 'appropriate', reviewedBy: PEOPLE.secondAdministrator.userId } });
  for (const open of [minor, serious]) for (const action of ['contain', 'remediate']) expect((await open.act(action)).status).toBe(200);
});

test('institution-operations: cases taken away are only those the person may export, and the receipt is for the file they received', async () => {
  const route = '/api/tenant-exit/requests';
  // The case is this journey's own: what earlier work left with anyone says nothing about it.
  const [id] = await institution.fileCases(1);
  await institution.must('officer', `/api/cases/${id}/assign`, { assigneeId: PEOPLE.steward.userId }, 200);
  const offered = async (who: Person) => ((await institution.get(who, '/api/tenant-exit/candidates')).data.items as { id: string }[] | undefined ?? []).some((entry) => entry.id === id);
  // Whoever handles the case may take it away; the title of whoever runs the organization may not.
  expect(await offered('steward'), 'OPS-07 its handler').toBe(true);
  for (const who of ['member', 'administrator', 'president', 'foreigner'] as const) expect(await offered(who), `OPS-07 ${who}`).toBe(false);
  const ask = (who: Person, operationId = randomUUID()) => institution.post(who, route, { operationId, reason: 'Synthetic exit of the institution', cases: [{ kind: 'claim', id }] });
  const byTitle = await ask('administrator');
  const refused = byTitle.status === 201 ? await institution.post('administrator', `${route}/${byTitle.data.id}/prepare`) : byTitle;
  expect(JSON.stringify([refused.status, refused.data]), 'OPS-07 a title exports nothing').toMatch(/40[349]|blocked/);
  const operation = randomUUID();
  const asked = await ask('steward', operation);
  expect(asked.status, asked.code).toBe(201);
  expect((await ask('steward', operation)).data.id, 'the same request again is the same one').toBe(asked.data.id);
  const own = `${route}/${asked.data.id}`;
  const prepared = await institution.post('steward', `${own}/prepare`);
  expect(prepared.status, `${prepared.code} ${JSON.stringify(prepared.data).slice(0, 300)}`).toBe(200);
  expect([403, 404]).toContain((await (await institution.api('administrator')).get(`${own}/artifact`)).status());
  const file = await (await institution.api('steward')).get(`${own}/artifact`);
  expect(file.status(), await file.text()).toBe(200);
  const headers = file.headers();
  const bytes = await file.body();
  const digest = createHash('sha256').update(bytes).digest('hex');
  expect(headers['x-artifact-sha256'], 'OPS-07').toBe(digest);
  expect(bytes.toString('utf8')).toContain(id);
  expect(bytes.toString('utf8'), 'who the member is stays behind').not.toContain(PEOPLE.member.email);
  const receipt = { artifactId: headers['x-exit-artifact-id'], sha256: digest, bytes: bytes.length, confirmation: 'downloaded_and_digest_verified', downloadToken: headers['x-exit-download-receipt'] };
  expect((await institution.post('steward', `${own}/receipt`, { ...receipt, sha256: 'f'.repeat(64) })).status, 'another file').toBe(409);
  expect((await institution.post('steward', `${own}/receipt`, receipt)).status).toBe(200);
  const other = await ask('steward');
  expect((await institution.post('steward', `${route}/${other.data.id}/cancel`)).status).toBe(200);
  expect((await institution.post('steward', `${route}/${other.data.id}/prepare`)).status, 'OPS-07 nothing after a cancellation').toBe(409);
});

test('institution-operations: a source of knowledge that is withdrawn is gone from the next answer', async () => {
  const id = randomUUID();
  const title = `Synthetic licensed source ${run}`;
  // No screen registers a licensed source: this one is put there as an import would, and everything after it is served. It is a publication, not a
  // stored document: text taken from a stored document stays with that document and is never in the general library.
  await queryOwnedRuntime(`INSERT INTO public.knowledge_base (id, organization_id, title, document_type, content, summary, source_type, created_by, licence, approved_purpose, attribution)
    VALUES ($1, $2, $3, 'guide', 'Synthetic content', 'Synthetic summary', 'licensed_publication', $4, 'Synthetic licence', 'member_guidance', 'Synthetic publisher')`, [id, institution.organizationId, title, PEOPLE.administrator.userId]);
  const found = async (who: Person) => JSON.stringify((await institution.get(who, `/api/knowledge-base?q=${encodeURIComponent(title)}`)).data).includes(id);
  expect(await found('member'), 'SRC-03').toBe(true);
  expect(await found('foreigner')).toBe(false);
  const revoke = (who: Person) => institution.post(who, `/api/knowledge-base/${id}/revoke`, { reason: 'Synthetic licence ended' });
  expect((await revoke('officer')).status).toBe(403);
  expect((await revoke('administrator')).status).toBe(200);
  expect(await found('member'), 'SRC-03 withdrawn').toBe(false);
  expect((await institution.get('member', `/api/knowledge-base/${id}`)).status).toBe(404);
  expect((await revoke('administrator')).status, 'once').toBe(404);
});

test('institution-operations: a safety report gives a receipt and nothing else, to anyone', async () => {
  const report = (more: Record<string, unknown> = {}) => institution.post('member', '/api/health-safety/incidents', {
    incidentType: 'near_miss', severity: 'minor', incidentDate: '2026-02-03T10:00:00.000Z', location: 'Synthetic yard', description: `Synthetic report ${run}`, ...more });
  for (const anonymous of [false, true]) {
    const answer = await report({ isAnonymous: anonymous });
    expect(answer.status, `SVC-03 ${answer.code} ${JSON.stringify(answer.data).slice(0, 200)}`).toBeLessThan(300);
    expect(answer.data.receipt).toMatchObject({ submitted: true, caseBound: false, reportingMode: anonymous ? 'anonymous' : 'attributed' });
    expect(JSON.stringify(answer.data), 'the receipt repeats nothing').not.toContain('Synthetic yard');
    for (const who of ['member', 'steward', 'administrator', 'officer', 'foreigner'] as const) {
      expect((await institution.get(who, `/api/health-safety/incidents/${answer.data.receipt.id}`)).status, `SVC-03 ${who}`).toBe(404);
      expect(JSON.stringify((await institution.get(who, '/api/health-safety/incidents')).data)).not.toContain(answer.data.receipt.id);
    }
  }
});
