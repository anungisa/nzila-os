/**
 * Four things an institution relies on that no single screen shows, reached only through the served application: one person with a different part in two organizations,
 * an officer whose offices pause while they work for management, a protocol nobody may approve alone, and a case file that leaves sealed for the person who handles it.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, request, test, type APIRequestContext } from '@playwright/test';
import { verifyCaseExport, verifyCasePdf } from '../../lib/cases/case-evidence-export-client';
import { queryOwnedRuntime } from '../../scripts/runtime/db-inspect';
import { UE_TEST_ORGS } from '../../tests/fixtures/test-orgs';
import { UE_TEST_USERS as U } from '../../tests/fixtures/test-users';
import { runtimeRequestAs } from '../helpers/runtime-auth';
import { dayAhead, OFFICE, PEOPLE, ServedInstitution, type Person } from '../helpers/served-institution';

const institution = new ServedInstitution();
const run = institution.runId;
const STEWARD_ROUTE = '/api/governance/bylaws';

test.describe.configure({ mode: 'default', timeout: 180_000 });
test.afterAll(async () => {
  test.setTimeout(180_000);
  await institution.close();
});

/** The bearer the last invitation email to this address carried: only the owned runtime's private outbox holds it. */
function bearer(email: string): string {
  const file = join(process.env.UE_RUNTIME_STATE_DIR ?? join(process.cwd(), '..', '..', '.ue-runtime'), 'invitation-outbox.jsonl');
  const sent = readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line) as { to: string; token: string }).filter((entry) => entry.to === email);
  expect(sent.length, `an invitation was sent to ${email}`).toBeGreaterThan(0);
  return sent.at(-1)!.token;
}

test('institution-offices: one person holds a different part in each organization, and carries nothing from one into the other', async () => {
  const email = `synthetic.dual.${run}@nzila.test`;
  const elsewhere = UE_TEST_ORGS.proceduralRefusal.id;
  const guest = await request.newContext({ baseURL: process.env.PLAYWRIGHT_BASE_URL });
  const otherAdministrator = await runtimeRequestAs(U.procedureAdopter.userId, elsewhere);
  try {
    const join = async (inviting: APIRequestContext, role: 'member' | 'steward'): Promise<string> => {
      const invited = await inviting.post('/api/auth/invite/create', { data: { email, role } });
      expect(invited.status(), await invited.text()).toBe(201);
      const accepted = await guest.post('/api/auth/invite/accept', { data: { token: bearer(email), firstName: 'Synthetic', lastName: `Dual ${run}` } });
      expect(accepted.status(), await accepted.text()).toBe(200);
      return String((await accepted.json()).user.id);
    };
    const work = async (organizationId: string) => (await guest.post('/api/organizations/switch', { data: { organizationId } })).status();
    const stewards = async () => (await guest.get(STEWARD_ROUTE, { maxRedirects: 0 })).status();

    const person = await join(await institution.api('administrator'), 'steward');
    expect(await work(institution.organizationId)).toBe(200);
    expect(await stewards(), 'MEM-06 a representative here').toBe(200);
    expect([403, 404], 'MEM-06 no membership, no selection').toContain(await work(elsewhere));

    expect(await join(otherAdministrator, 'member'), 'MEM-06 the same person').toBe(person);
    expect(await work(elsewhere)).toBe(200);
    expect(await stewards(), 'MEM-06 the part held elsewhere opens nothing here').toBe(403);
    expect([403, 404], 'MEM-06 a third organization stays closed').toContain(await work(UE_TEST_ORGS.secondary.id));
    expect(await work(institution.organizationId)).toBe(200);
    expect(await stewards(), 'MEM-06 each organization reads its own part again').toBe(200);

    const roles = await queryOwnedRuntime<{ organization: string; role: string }>(
      'SELECT organization_id::text AS organization, role FROM user_management.organization_users WHERE user_id=$1 ORDER BY role', [person]);
    expect(roles).toEqual([{ organization: elsewhere, role: 'member' }, { organization: institution.organizationId, role: 'steward' }]);
  } finally {
    await guest.dispose();
    await otherAdministrator.dispose();
  }
});

test('institution-offices: a temporary excluded appointment pauses the officer’s offices, and only another office restores them', async () => {
  await institution.installOffices();
  const treasurerOffice = await institution.mandate('treasurer', 'executive_office', ['approve'], 'vicePresident');
  await institution.adoptRule('executive_office', 'suspend');
  await institution.adoptMatters({ excluded_management_appointment: { decisions: { offices_suspended: OFFICE, reinstated: OFFICE } } });
  const opens = async (who: Person) => (await institution.get(who, STEWARD_ROUTE)).status;
  const byTreasurer = { decisionMandateId: treasurerOffice };
  expect(await opens('vicePresident')).toBe(200);

  const appointment = { position: 'Acting payroll manager', reason: 'Synthetic vacancy in management' };
  const backwards = await institution.openMatter('president', { matterType: 'excluded_management_appointment', title: `Synthetic appointment ${run}`, subjectMemberUserId: PEOPLE.vicePresident.userId,
    opening: { ...appointment, effectiveFromDay: dayAhead(30), effectiveUntilDay: dayAhead(1) } });
  expect(backwards.code, 'GOV-20 the period must be a period').toBe('INVALID_OPENING');
  const id = await institution.begin('excluded_management_appointment', { ...appointment, effectiveFromDay: dayAhead(-1), effectiveUntilDay: dayAhead(60) }, 'vicePresident', ['treasurer']);
  const paused = { officeMandateIds: [institution.officeMandateId], reasons: 'Synthetic appointment to excluded management' };
  expect(await institution.act('treasurer', id, 'offices_suspended', { ...paused, officeMandateIds: [treasurerOffice] }, byTreasurer), 'GOV-20 only the subject’s own offices').toBe('NOT_AN_OFFICE_OF_THE_SUBJECT');
  expect(await institution.act('president', id, 'offices_suspended', paused, byTreasurer), 'GOV-20 only whoever holds the power').toBe('DECISION_MANDATE_NOT_HELD');
  expect(await institution.act('treasurer', id, 'offices_suspended', paused, byTreasurer)).toBe(201);

  const mandate = async () => (await queryOwnedRuntime<{ status: string }>('SELECT status FROM public.ue_authority_mandates WHERE id=$1::uuid', [institution.officeMandateId]))[0].status;
  expect(await mandate()).toBe('suspended');
  expect(await opens('vicePresident'), 'GOV-20 the title opens no officer route meanwhile').toBe(403);
  expect(await opens('treasurer')).toBe(200);
  expect((await institution.readMatter('vicePresident', id)).status, 'the member still reads their own matter').toBe(200);
  expect(await institution.act('vicePresident', id, 'reinstated', { reasons: 'My appointment ended' }, institution.byOffice()), 'GOV-20 never by themself').toBe('SELF_DECISION');
  expect(await institution.act('president', id, 'reinstated', { reasons: 'Appointment ended' }, byTreasurer)).toBe('DECISION_MANDATE_NOT_HELD');
  expect(await institution.act('treasurer', id, 'reinstated', { reasons: 'Synthetic appointment ended on schedule' }, byTreasurer)).toBe(201);
  expect(await mandate()).toBe('active');
  expect(await opens('vicePresident'), 'GOV-20 restored with the office').toBe(200);
});

test('institution-offices: a representation protocol is approved by an administrator who did not write it, and only administrators read the record', async () => {
  const route = '/api/admin/representation-protocol';
  const current = (await institution.get('administrator', route)).data;
  const { approval: _approval, ...terms } = current.protocol;
  const notes = `Synthetic revision ${run}`;
  for (const who of ['officer', 'member', 'foreigner'] as const) expect([401, 403, 404], `C19 ${who} writes`).toContain((await institution.call(who, 'PUT', route, { protocol: { ...terms, notes } })).status);
  const saved = await institution.must('administrator', route, { protocol: { ...terms, notes } }, 200, 'PUT');
  expect(saved.execution, 'C19 saved, not in force').toMatchObject({ status: 'pending_approval', executable: false });
  const versionId = String(saved.version.versionId ?? saved.version.id);

  const own = await institution.post('administrator', route, { action: 'approve', versionId });
  expect(own.status, `C19 not by its author: ${own.code}`).toBeGreaterThanOrEqual(400);
  const administrator = await institution.api('secondAdministrator');
  expect((await administrator.fetch(route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, data: 'not json' })).status(), 'C19 a broken body approves nothing').toBe(400);
  expect((await institution.post('secondAdministrator', route, { action: 'adopt' })).status, 'C19 nor does an action the route does not have').toBe(400);
  const waiting = (await institution.get('administrator', route)).data;
  expect(waiting.versions.current, 'C19 the version in force, or none, is what it was').toEqual(current.versions.current);
  expect(waiting.execution.executable).toBe(current.execution.executable);
  expect(waiting.versions.pending.find((entry: { versionId: string }) => entry.versionId === versionId), 'the approver reads what waits').toMatchObject({ configuredBy: PEOPLE.administrator.userId, protocol: { notes } });
  const approved = await institution.post('secondAdministrator', route, { action: 'approve', versionId });
  expect(approved.status, `${approved.code} ${JSON.stringify(approved.data).slice(0, 300)}`).toBe(200);
  const after = (await institution.get('administrator', route)).data;
  expect(after.protocol.notes).toBe(notes);
  expect(after.execution.executable).toBe(true);
  expect(after.versions.current).toMatchObject({ versionId, approvedBy: PEOPLE.secondAdministrator.userId });

  for (const reader of ['/api/audits', '/api/compliance/audit-logs']) {
    expect((await institution.get('administrator', reader)).status, reader).toBe(200);
    for (const who of ['president', 'officer', 'member', 'foreigner'] as const) expect([401, 403, 404], `C19 ${who} reads ${reader}`).toContain((await institution.get(who, reader)).status);
  }
});

test('institution-offices: the person who handles a case takes its file away sealed, and nobody else gets one', async () => {
  await institution.adoptRule('supervisory', 'issue', { allowedPowers: ['read', 'assign', 'read_internal', 'transition'] });
  await institution.adoptRule('case_assignment', 'issue');
  const { claimId } = await institution.must('member', '/api/cases/intake', { memberId: PEOPLE.member.userId, caseType: 'discipline', priority: 'medium',
    title: `Synthetic export ${run}`, description: 'Synthetic matter; no actual dispute or deadline.', incidentDate: dayAhead(-3), location: 'Synthetic workplace' });
  const caseId = String(claimId);
  await institution.mandate('officer', 'supervisory', ['read', 'assign'], 'treasurer', { sourceInstrument: `Synthetic supervision ${randomUUID().slice(0, 8)}`, scope: { resourceIds: [caseId] } });
  await institution.must('administrator', '/api/assignment-profiles', { userId: PEOPLE.handler.userId, specialization: 'general', maxCaseload: 1000, active: true }, 200, 'PUT');
  const assigned = await institution.post('officer', `/api/cases/${caseId}/assign`, { automatic: true });
  expect(assigned.data.assignedTo, `the handler has it: ${assigned.code}`).toBe(PEOPLE.handler.userId);
  const path = (query: string) => `/api/cases/${caseId}/export?${query}`;
  const expected = { caseId, organizationId: institution.organizationId, actorId: PEOPLE.handler.userId };
  const handler = await institution.api('handler');

  expect((await handler.get(path('envelope=true'))).status(), 'C14 a purpose is stated first').toBe(400);
  const envelope = await handler.get(path('envelope=true&purpose=representation'));
  expect(envelope.status(), await envelope.text()).toBe(200);
  const bytes = new Uint8Array(await envelope.body());
  expect(await verifyCaseExport(bytes, expected), 'C14 the browser’s own check accepts it').toMatchObject({ serverSealVerified: true });
  const altered = new TextEncoder().encode(new TextDecoder().decode(bytes).replace(/"title":"[^"]*"/, '"title":"Altered"'));
  await expect(verifyCaseExport(altered, expected), 'C14 and refuses it once altered').rejects.toThrow();
  await expect(verifyCaseExport(bytes, { ...expected, actorId: randomUUID() }), 'C14 or presented by another person').rejects.toThrow();

  const pdf = await handler.get(path('format=pdf&locale=fr-CA&purpose=representation'));
  expect(pdf.status()).toBe(200);
  await expect(verifyCasePdf(new Uint8Array(await pdf.body()), new Headers(pdf.headers()), { ...expected, locale: 'fr-CA' })).resolves.toMatchObject({ serverSealVerified: true });
  await expect(verifyCasePdf(new Uint8Array(await pdf.body()), new Headers(pdf.headers()), { ...expected, locale: 'en-CA' }), 'C14 the language is part of it').rejects.toThrow();
  const zip = await handler.get(path('format=zip&purpose=representation'));
  expect((await zip.body()).subarray(0, 2).toString()).toBe('PK');

  for (const who of ['member', 'administrator', 'president', 'steward', 'foreigner'] as const) {
    const refused = await institution.get(who, path('envelope=true&purpose=representation'));
    expect([401, 403, 404], `C14 ${who}`).toContain(refused.status);
    expect(JSON.stringify(refused.data)).not.toContain('seal');
  }
  const trail = await queryOwnedRuntime<{ n: string }>("SELECT count(*)::text AS n FROM public.audit_logs WHERE organization_id=$1::uuid AND resource_id=$2 AND user_id=$3 AND action LIKE '%export%'", [institution.organizationId, caseId, PEOPLE.handler.userId]);
  expect(Number(trail[0].n), 'C14 one record for each file').toBeGreaterThanOrEqual(3);
});
