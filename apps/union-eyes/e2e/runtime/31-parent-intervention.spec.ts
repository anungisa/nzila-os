/**
 * A parent body steps in, reached only through the served application: the branch adopts the parent's resolution itself, someone independent approves the trustee, the
 * trustee accepts and follows the one review named, and revocation ends it at once. Being the parent, or its administrator, opens nothing.
 */
import { createHash, randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { Client } from 'pg';
import { ownedRuntimeOperatorUrl } from '../../scripts/runtime/fixture-auth';
import { UE_TEST_ORGS } from '../../tests/fixtures/test-orgs';
import { daysAhead, PEOPLE, ServedInstitution, type Person } from '../helpers/served-institution';

const institution = new ServedInstitution();
const run = institution.runId;
/** The synthetic parent is the secondary institution: its people hold their own accounts, and none in the branch. */
const PARENT = UE_TEST_ORGS.secondary.id;
const BRANCH = institution.organizationId;
const interventions = '/api/governance/institutional-interventions';
const trustee: Person = 'boardMember';

/** No served screen moves an institution under another: the link is set for this journey, on its own database, and removed after it. */
async function underParent(parent: string | null): Promise<void> {
  const database = new Client({ connectionString: ownedRuntimeOperatorUrl() });
  await database.connect();
  try { await database.query('UPDATE public.organizations SET parent_id = $2 WHERE id = $1', [BRANCH, parent]); }
  finally { await database.end(); }
}

test.describe.configure({ mode: 'serial', timeout: 180_000 });
test.beforeAll(async () => {
  test.setTimeout(180_000);
  await underParent(PARENT);
  for (const operation of ['issue', 'revoke']) await institution.adoptRule('governance_review', operation);
});
test.afterAll(async () => {
  test.setTimeout(180_000);
  try { await institution.close(); } finally { await underParent(null); }
});

async function adopt(content: Record<string, unknown>): Promise<{ policyVersionId: string; policyContentSha256: string }> {
  const versions = `/api/governance/instruments/policy/institutional-intervention.${BRANCH}/versions`;
  const version = await institution.must('president', versions, { content, sourceInstrument: `Synthetic branch resolution ${run}`, namedApproverIds: [PEOPLE.vicePresident.userId] });
  await institution.approve('vicePresident', version.approvalRequestId);
  await institution.must('president', `${versions}/${version.versionId}/approve`, {}, 200);
  return { policyVersionId: version.versionId, policyContentSha256: version.contentSha256 };
}
const openReview = async (who: Person): Promise<string> => (await institution.must(who, '/api/reviews', { reviewType: 'complaint' })).id;
const reviewsOf = async (who: Person) => {
  const { data } = await institution.get(who, '/api/reviews');
  return { own: (data.own ?? []).map((row: { id: string }) => row.id) as string[], oversight: (data.oversight ?? []).map((row: { id: string }) => row.id) as string[] };
};
const act = (who: Person, body: Record<string, unknown>) => institution.post(who, interventions, body);

test('parent-intervention: the trustee follows the one review the branch named, from acceptance until revocation', async () => {
  // The parent's resolution, as a document of the branch, scanned and kept like any other.
  const bytes = Buffer.from(`%PDF-1.4\nSynthetic parent resolution ${run}: review the governance recovery of the branch.\n%%EOF`);
  const president = await institution.api('president');
  const intake = await president.post('/api/documents/intakes', { multipart: { file: { name: 'resolution.pdf', mimeType: 'application/pdf', buffer: bytes }, operation: 'create_document' } });
  expect(intake.status(), await intake.text()).toBe(201);
  const document = await institution.must('president', '/api/documents/repository', { title: `Synthetic resolution ${run}`, filename: 'resolution.pdf', intakeId: (await intake.json()).data.intakeId, documentType: 'evidence', privacyLabel: 'team_confidential' }, 200);

  const named = await openReview('president');
  const personal = await openReview('member');
  const mandateId = randomUUID();
  const resolution = (mandate: string, reviewIds: string[], sha256 = createHash('sha256').update(bytes).digest('hex')) => ({
    schema: 'ue.institutional-intervention.v1', parentOrganizationId: PARENT, constituentOrganizationId: BRANCH, governingInstrument: 'Synthetic parent constitution, article 12',
    evidenceReferences: [{ documentId: document.id, sha256 }], targetMandate: { id: mandate, trusteeUserId: PEOPLE[trustee].userId, reviewIds, powers: ['monitor'] },
    allowedPowers: ['review_governance_recovery'], effectiveAt: new Date(Date.now() - 60_000).toISOString(), expiresAt: daysAhead(60), maximumTermDays: 90,
    delegation: 'prohibited', constituentAdmission: 'independent_target_kernel_required', restoration: 'review_each_suspended_mandate' });
  const request = (policy: object) => act('president', { action: 'request', ...policy, namedApproverIds: [PEOPLE.treasurer.userId] });

  expect((await request({ policyVersionId: randomUUID(), policyContentSha256: 'a'.repeat(64) })).status, 'AFP-05 nothing was adopted').toBe(409);
  expect((await request(await adopt(resolution(randomUUID(), [named], 'b'.repeat(64))))).status, 'the document is not the one the resolution names').toBe(409);
  expect((await request(await adopt(resolution(randomUUID(), [randomUUID()])))).status, 'a review that is not there').toBe(409);

  const policy = await adopt(resolution(mandateId, [named]));
  expect((await act('foreigner', { action: 'request', ...policy, namedApproverIds: [PEOPLE.treasurer.userId] })).status, 'AFP-05 the parent’s own people ask in vain').toBeGreaterThanOrEqual(400);
  const requested = await request(policy);
  expect(requested, `AFP-05 ${requested.code}`).toMatchObject({ status: 200, data: { mandateId } });
  const issue = { action: 'issue', ...policy, approvalRequestId: requested.data.approvalRequestId };
  expect((await act('president', issue)).status, 'no one independent has approved').toBe(409);
  await institution.approve('treasurer', requested.data.approvalRequestId);
  expect((await act('president', issue)).status).toBe(200);
  expect((await reviewsOf(trustee)).oversight, 'not accepted yet').not.toContain(named);
  expect((await institution.post('president', `/api/governance/authority/mandates/${mandateId}/accept`)).status, 'only the trustee accepts').toBe(403);
  await institution.must(trustee, `/api/governance/authority/mandates/${mandateId}/accept`, {}, 200);

  const seen = await reviewsOf(trustee);
  expect(seen.oversight, 'AFP-05 the review named').toContain(named);
  expect([...seen.own, ...seen.oversight], 'and no other').not.toContain(personal);
  expect((await reviewsOf('foreigner')).oversight, 'the parent sees nothing').toEqual([]);
  expect((await act(trustee, { action: 'close_review', reviewId: named, evidence: 'Synthetic closing evidence' })).status, 'following it is not deciding it').toBe(403);

  expect((await act('foreigner', { action: 'revoke', mandateId })).status).toBeGreaterThanOrEqual(400);
  expect((await act('president', { action: 'revoke', mandateId })).data, 'AFP-05 restored').toMatchObject({ mandateId, disposition: 'revoked' });
  expect((await reviewsOf(trustee)).oversight, 'AFP-05 complete revocation').not.toContain(named);
  expect((await act('president', issue)).status, 'the same approval does not bring it back').toBeGreaterThanOrEqual(400);
  expect((await institution.post(trustee, `/api/governance/authority/mandates/${mandateId}/accept`)).status).toBeGreaterThanOrEqual(400);
});
