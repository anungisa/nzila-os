/**
 * What an institution does every week, reached only through the served application: inviting people and ending their access, giving cases to whoever has the expertise
 * and the room, keeping dates on a case, sending a letter that somebody else approved and signed, and asking members about equity without exposing anyone.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, request, test, type APIRequestContext } from '@playwright/test';
import { queryOwnedRuntime } from '../../scripts/runtime/db-inspect';
import { ownedRuntimeOperatorUrl } from '../../scripts/runtime/fixture-auth';
import { dayAhead, daysAhead, PEOPLE, ServedInstitution, type Person } from '../helpers/served-institution';

const institution = new ServedInstitution();
const run = institution.runId;
const undo: (() => Promise<unknown>)[] = [];

test.describe.configure({ mode: 'default', timeout: 180_000 });
test.beforeAll(async () => {
  test.setTimeout(180_000);
  await institution.adoptRule('supervisory', 'issue', { allowedPowers: ['read', 'assign', 'read_internal', 'transition'] });
  await institution.adoptRule('case_assignment', 'issue');
});
test.afterAll(async () => {
  test.setTimeout(180_000);
  for (const step of undo.reverse()) await step();
  await institution.close();
});

/** The bearer the invitation email would carry: only the owned runtime's private outbox holds it. */
function bearer(email: string): string {
  const file = join(process.env.UE_RUNTIME_STATE_DIR ?? join(process.cwd(), '..', '..', '.ue-runtime'), 'invitation-outbox.jsonl');
  const sent = readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line) as { to: string; token: string }).filter((entry) => entry.to === email);
  expect(sent.length, `an invitation was sent to ${email}`).toBeGreaterThan(0);
  return sent.at(-1)!.token;
}
const invite = async (email: string) => String((await institution.must('administrator', '/api/auth/invite/create', { email, role: 'member' })).inviteId);
const manage = (action: 'reissue' | 'revoke', inviteId: string, who: Person = 'administrator') => institution.post(who, '/api/auth/invite/manage', { action, inviteId });
const accept = (guest: APIRequestContext, token: string) => guest.post('/api/auth/invite/accept', { data: { token, firstName: 'Synthetic', lastName: `Guest ${run}` } });

/** A case the member files, supervised by the officer who assigns it. */
async function filed(count: number): Promise<string[]> {
  const cases: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const { claimId } = await institution.must('member', '/api/cases/intake', { memberId: PEOPLE.member.userId, caseType: 'discipline', priority: 'medium',
      title: `Synthetic assignment ${run} ${index}`, description: 'Synthetic matter; no actual dispute or deadline.', incidentDate: dayAhead(-3), location: 'Synthetic workplace' });
    cases.push(String(claimId));
  }
  await institution.mandate('officer', 'supervisory', ['read', 'assign'], 'treasurer', { sourceInstrument: `Synthetic supervision ${randomUUID().slice(0, 8)}`, scope: { resourceIds: cases } });
  return cases;
}

test('institution-people: a reissued invitation has one live link, a revoked one is not revived, and ending access closes the session', async () => {
  const email = `synthetic.guest.${run}@nzila.test`;
  const first = await invite(email);
  const oldLink = bearer(email);
  expect((await manage('reissue', first, 'officer')).status, 'C03 not a membership administrator').toBe(403);
  const reissued = await manage('reissue', first);
  expect(reissued.status, reissued.code).toBe(201);
  const newLink = bearer(email);
  expect(newLink).not.toBe(oldLink);
  expect(JSON.stringify(reissued.data), 'C03 the answer never carries the link').not.toContain(newLink);
  expect((await manage('reissue', first)).status, 'C03 an invitation is replaced once').toBe(409);

  const guest = await request.newContext({ baseURL: process.env.PLAYWRIGHT_BASE_URL });
  try {
    expect((await accept(guest, oldLink)).status(), 'C03 the replaced link is dead').toBe(400);
    const withdrawn = `synthetic.withdrawn.${run}@nzila.test`;
    const withdrawnId = await invite(withdrawn);
    expect((await manage('revoke', withdrawnId)).status).toBe(200);
    expect((await manage('reissue', withdrawnId)).status, 'C03 a revoked invitation is not revived').toBe(409);
    expect((await accept(guest, bearer(withdrawn))).status()).toBe(400);

    const accepted = await accept(guest, newLink);
    expect(accepted.status(), await accepted.text()).toBe(200);
    const userId = String((await accepted.json()).user.id);
    expect((await guest.post('/api/organizations/switch', { data: { organizationId: institution.organizationId } })).status()).toBe(200);
    expect((await guest.get('/api/v1/claims')).status(), 'the new member is in').toBe(200);

    const [membership] = await queryOwnedRuntime<{ id: string }>('SELECT id::text FROM public.organization_members WHERE user_id=$1 AND organization_id=$2::uuid', [userId, institution.organizationId]);
    const path = `/api/members/${membership.id}/access`;
    const change = (who: Person, action: 'end' | 'restore', reason = `Synthetic reason ${run}`) => institution.post(who, path, { action, reason });
    expect((await institution.get('administrator', path)).data).toMatchObject({ access: 'open', own: false, office: false });
    for (const who of ['officer', 'president', 'member', 'foreigner'] as const) {
      expect([403, 404], `C06 ${who} reads`).toContain((await institution.get(who, path)).status);
      expect([403, 404], `C06 ${who} ends`).toContain((await change(who, 'end')).status);
    }
    expect((await institution.post('administrator', path, { action: 'end' })).status, 'a reason is required').toBe(400);
    const [own] = await queryOwnedRuntime<{ id: string }>('SELECT id::text FROM public.organization_members WHERE user_id=$1 AND organization_id=$2::uuid', [PEOPLE.administrator.userId, institution.organizationId]);
    expect((await institution.post('administrator', `/api/members/${own.id}/access`, { action: 'end', reason: 'Myself' })).status, 'C06 never their own').toBe(409);

    const ended = await change('administrator', 'end');
    expect(ended.status, ended.code).toBe(200);
    expect(ended.data).toMatchObject({ access: 'ended' });
    expect([401, 403], 'C06 the open session ends at once').toContain((await guest.get('/api/v1/claims')).status());
    expect([401, 403, 404], 'C06 nor can they enter again').toContain((await guest.post('/api/organizations/switch', { data: { organizationId: institution.organizationId } })).status());
    expect((await change('administrator', 'end')).status, 'ending it again is safe').toBe(200);
    const restored = await change('administrator', 'restore');
    expect(restored.status, restored.code).toBe(200);
    expect(restored.data).toMatchObject({ access: 'open' });
    const trail = await queryOwnedRuntime<{ action: string }>("SELECT action FROM public.audit_logs WHERE organization_id=$1::uuid AND resource_id=$2 AND details::text LIKE '%' || $3 || '%'",
      [institution.organizationId, membership.id, `Synthetic reason ${run}`]);
    expect(trail.map((entry) => entry.action)).toEqual(expect.arrayContaining(['member.access.deactivate_attempt', 'member.access.deactivate', 'member.access.reactivate']));
    await change('administrator', 'end');
  } finally { await guest.dispose(); }
});

test('institution-people: cases go to recorded expertise first, then to whoever has room, and never past anyone’s limit', async () => {
  const { profiles } = (await institution.get('administrator', '/api/assignment-profiles')).data as { profiles: { userId: string; openCases: number; active: boolean }[] };
  const profile = (who: Person, specialization: string, maxCaseload: number, active = true) =>
    institution.must('administrator', '/api/assignment-profiles', { userId: PEOPLE[who].userId, specialization, maxCaseload, active }, 200, 'PUT');
  const others = profiles.filter((entry) => entry.active && entry.userId !== PEOPLE.steward.userId && entry.userId !== PEOPLE.handler.userId);
  expect(others, 'only the two representatives of this journey are matched').toEqual([]);
  // One more discipline case for the specialist and one more of any kind for the generalist, over what each already carries.
  const room = async (who: Person, specialization: string) => {
    const { openCases } = await profile(who, specialization, 1000);
    await profile(who, specialization, Number(openCases) + 1);
  };
  await room('steward', 'discipline');
  await room('handler', 'general');
  undo.push(() => profile('handler', 'general', 1000), () => profile('steward', 'discipline', 1000, false));

  const [first, second, third] = await filed(3);
  const match = (caseId: string, who: Person = 'officer') => institution.post(who, `/api/cases/${caseId}/assign`, { automatic: true });
  expect([403, 404], 'C09 a member assigns nothing').toContain((await match(first, 'member')).status);
  const specialist = await match(first);
  expect(specialist.status, specialist.code).toBe(200);
  expect(specialist.data.assignedTo, 'C09 recorded expertise first').toBe(PEOPLE.steward.userId);
  expect((await match(second)).data.assignedTo, 'C09 the specialist is full').toBe(PEOPLE.handler.userId);
  const none = await match(third);
  expect(none.status, 'C09 nobody has room').toBe(409);
  expect(none.code).toBe('NO_ELIGIBLE_MATCH');
  expect((await match(first)).status, 'C09 an assigned case is not reassigned').toBe(409);
  const after = (await institution.get('administrator', '/api/assignment-profiles')).data.profiles as { openCases: number; maxCaseload: number }[];
  for (const entry of after) expect(entry.openCases, 'nobody carries more than they may').toBeLessThanOrEqual(entry.maxCaseload);

  // The representative keeps the dates of the case they now hold; the member reads them and nobody else does.
  const deadlines = `/api/cases/${first}/deadlines`;
  const deadline = { id: randomUUID(), title: `Synthetic reply due ${run}`, dueDay: dayAhead(30) };
  expect((await institution.post('member', deadlines, deadline)).status, 'C21 a member sets no date').toBe(403);
  const created = await institution.post('steward', deadlines, deadline);
  expect(created.status, created.code).toBe(201);
  expect(created.data.deadline).toMatchObject({ dueDay: deadline.dueDay, status: 'pending' });
  expect((await institution.post('steward', deadlines, deadline)).status, 'C21 the same request again adds nothing').toBe(200);
  expect((await institution.post('steward', deadlines, { ...deadline, title: 'Something else' })).status).toBe(409);
  const amend = (change: Record<string, unknown>) => institution.call('steward', 'PATCH', deadlines, { id: deadline.id, ...change });
  const moved = await amend({ action: 'reschedule', dueDay: dayAhead(45), version: created.data.deadline.version });
  expect(moved.status, moved.code).toBe(200);
  expect((await amend({ action: 'complete', version: created.data.deadline.version })).status, 'C21 a stale version').toBe(409);
  const seen = await institution.get('member', deadlines);
  expect(seen.data).toMatchObject({ canManage: false, deadlines: [{ id: deadline.id, dueDay: dayAhead(45) }] });
  expect([403, 404]).toContain((await institution.get('foreigner', deadlines)).status);
  const done = await amend({ action: 'complete', version: moved.data.deadline.version });
  expect(done.status, done.code).toBe(200);
  expect((await amend({ action: 'reschedule', dueDay: dayAhead(60), version: done.data.deadline.version })).status, 'C21 a finished date stays finished').toBe(409);
});

test('institution-people: a letter is approved by someone other than its author, signed by its signer, and recorded as mailed once', async () => {
  const letter = await institution.must('officer', '/api/correspondence', { subject: `Synthetic letter ${run}`, body: 'Synthetic letter; nobody receives it.', type: 'letter', assignedSignerId: PEOPLE.vicePresident.userId,
    recipients: [{ name: 'Synthetic Employer', mailingAddress: '1 Synthetic Street' }] }, 200);
  const step = (who: Person, action: string, body: Record<string, unknown> = {}) => institution.post(who, `/api/correspondence/${letter.id}/${action}`, body);
  const signature = async (who: Person, digit: string) => String((await institution.must(who, '/api/correspondence/signatures', { displayName: `Synthetic ${who}`, source: 'typed',
    imageUrl: `https://files.nzila.test/synthetic-${who}.png`, imageHash: digit.repeat(64) }, 200)).id);
  const mine = await signature('vicePresident', 'a');
  const theirs = await signature('president', 'b');
  expect((await step('president', 'approve')).status, 'C16 nothing to approve yet').toBe(409);
  expect((await step('officer', 'submit')).data.status).toBe('pending_review');
  expect((await step('officer', 'approve')).status, 'C16 not by its author').toBe(403);
  expect([403, 404]).toContain((await step('member', 'approve')).status);
  expect((await step('president', 'approve')).data.status).toBe('approved');
  expect((await step('president', 'sign', { signatureId: theirs })).status, 'C16 not the signer').toBe(403);
  expect((await step('vicePresident', 'sign', { signatureId: theirs })).status, 'C16 not with someone else’s signature').toBe(400);
  expect((await step('officer', 'dispatch', { dispatchMethod: 'mail' })).status, 'C16 not before it is signed').toBe(409);
  const signed = await step('vicePresident', 'sign', { signatureId: mine });
  expect(signed.data.status, signed.code).toBe('signed');
  expect((await step('officer', 'dispatch', { dispatchMethod: 'email', signedPdfUrl: 'https://files.nzila.test/other.pdf' })).status, 'C16 no attachment chosen by the caller').toBe(400);
  expect((await step('officer', 'dispatch', { dispatchMethod: 'mail' })).data.status).toBe('dispatched');
  expect((await step('officer', 'dispatch', { dispatchMethod: 'mail' })).status, 'C16 mailed once').toBe(409);
});

test('institution-people: a member’s equity answers are theirs alone, and are reported only as totals too large to name anyone', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'ue-equity-notice-'));
  const file = join(directory, 'notice.json');
  writeFileSync(file, JSON.stringify({
    en: 'Synthetic notice used only to test this product. Answering is voluntary. Your answers are encrypted, only you can read them, and they are counted only in totals of ten people or more. You may withdraw at any time, and your answers are then erased.',
    fr: 'Avis synthétique servant uniquement à tester ce produit. Répondre est facultatif. Vos réponses sont chiffrées, vous seul pouvez les lire, et elles ne comptent que dans des totaux de dix personnes ou plus. Vous pouvez vous retirer à tout moment; vos réponses sont alors effacées.',
  }));
  const publish = (...more: string[]) => JSON.parse(execFileSync(process.execPath, ['--import', 'tsx', 'scripts/production/equity-notice-cli.ts', '--notice-file', file, '--reviewed-by', 'Synthetic Reviewer',
    '--reviewed-at', '2026-12-01T12:00:00-05:00', '--retention-days', '365', '--audit-organization-id', institution.organizationId, '--operator', 'synthetic-operator', ...more],
  { encoding: 'utf8', env: { ...process.env, OPERATOR_DATABASE_URL: ownedRuntimeOperatorUrl() } })) as { result: string };
  try {
    expect(['PLANNED', 'ALREADY_PUBLISHED']).toContain(publish().result);
    expect(['PUBLISHED', 'ALREADY_PUBLISHED']).toContain(publish('--publish').result);
  } finally { rmSync(directory, { recursive: true }); }

  const answers = { genderIdentity: 'woman', racialized: true };
  const store = (who: Person) => institution.post(who, '/api/equity/self-identify', answers);
  const own = async (who: Person) => (await institution.get(who, '/api/equity/self-identify')).data;
  expect((await store('member')).status, 'SVC-04 nothing is kept without consent').toBe(403);
  const { notice } = (await institution.get('member', '/api/equity/consent')).data as { notice: { id: string } };
  expect((await institution.post('member', '/api/equity/consent', { noticeVersionId: randomUUID(), granted: true })).status, 'SVC-04 only to the notice in force').toBe(409);
  expect((await institution.post('member', '/api/equity/consent', { noticeVersionId: notice.id, granted: true })).status).toBe(200);
  expect((await store('member')).status).toBe(200);
  expect(await own('member')).toMatchObject({ data: answers });
  for (const who of ['otherMember', 'administrator', 'foreigner'] as const) expect((await own(who)).data, `SVC-04 ${who} reads only their own`).toBeNull();

  // Whoever reads totals was named by someone holding the organization's mandate for exactly that.
  const grants = '/api/equity/disclosure-grants';
  const grant = { granteeUserId: PEOPLE.officer.userId, expiresAt: daysAhead(30), aggregateOnly: true };
  expect((await institution.get('officer', '/api/equity/monitoring')).status, 'SVC-04 no grant').toBe(403);
  expect((await institution.post('administrator', grants, grant)).status, 'SVC-04 administration is not that mandate').toBe(403);
  await institution.adoptRule('governance_review', 'issue', { allowedPowers: ['issue_finding', 'equity:disclosure:grant'] });
  await institution.adoptRule('governance_review', 'revoke');
  await institution.mandate('administrator', 'governance_review', ['equity:disclosure:grant'], 'vicePresident', { scope: { resourceIds: [institution.organizationId] } });
  const granted = await institution.post('administrator', grants, grant);
  expect(granted.status, granted.code).toBe(200);
  const totals = await institution.get('officer', '/api/equity/monitoring');
  expect(totals.status, totals.code).toBe(200);
  expect(totals.data.data).toMatchObject({ totalMembers: null, womenCount: null, visibleMinorityCount: null });
  expect(totals.data.suppression).toMatchObject({ minimumCellSize: 10 });
  expect((await institution.get('president', '/api/equity/monitoring')).status, 'SVC-04 only the person named').toBe(403);
  expect((await institution.call('administrator', 'DELETE', grants, { grantId: granted.data.grant.id })).status).toBe(200);
  expect((await institution.get('officer', '/api/equity/monitoring')).status, 'SVC-04 at once').toBe(403);

  const withdrawn = await institution.call('member', 'DELETE', '/api/equity/consent', { reason: 'Synthetic withdrawal' });
  expect(withdrawn.data, withdrawn.code).toMatchObject({ status: 'withdrawn', erasedRecords: 1 });
  expect((await own('member')).data, 'SVC-04 withdrawal erases the answers').toBeNull();
  const [left] = await queryOwnedRuntime<{ kept: number }>('SELECT count(*)::int AS kept FROM public.equity_self_identification_records WHERE subject_user_id=$1 AND encrypted_payload IS NOT NULL', [PEOPLE.member.userId]);
  expect(left.kept).toBe(0);
});
