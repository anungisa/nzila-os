/**
 * Cases brought from another system, reached only through the served application: what the source declares, what the import refuses or holds for a person, what a second
 * administrator decides, and what a reversal puts back. The import never fills in what the source does not say.
 */
import { createHash, randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { PEOPLE, ServedInstitution, type Answer, type Person } from '../helpers/served-institution';

const institution = new ServedInstitution();
const run = institution.runId;
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
/** A source system of its own for each test, so that none reads another's records. */
const source = (name: string) => `synthetic-${run}-${name}`;
const record = (id: string, over: Record<string, unknown> = {}) => ({
  external_case_id: `${run}-${id}`, type: 'contract', status: 'filed', title: `Synthetic case ${id}`, description: `Synthetic description of ${id}`,
  organization_id: institution.organizationId, filed_date: '2026-01-10', ...over });
type Source = ReturnType<typeof record>;
const ingest = (system: string, records: Source[], over: Record<string, unknown> = {}, who: Person = 'administrator'): Promise<Answer> =>
  institution.post(who, '/api/admin/ingest', { source_system: system, records, ...over });
const declare = async (system: string, records: Source[], documents = 0): Promise<string> =>
  (await institution.must('administrator', '/api/admin/ingest/manifests', { source_system: system, case_ids: records.map((row) => row.external_case_id), expected_document_count: documents }, 200)).manifestId;
/** An import against what its source declared it holds. */
const imported = async (system: string, records: Source[], over: Record<string, unknown> = {}, documents = 0) =>
  (await ingest(system, records, { source_manifest_id: await declare(system, records, documents), ...over })).data;
const batch = async (id: string) => (await institution.get('administrator', `/api/admin/ingest/batches/${id}`)).data;
const held = async (id: string) => (await institution.get('administrator', `/api/admin/ingest/reconciliation?batch_id=${id}`)).data.items as { id: string; externalCaseId: string; state: string; reasonCode?: string }[];
const failedChecks = (answer: { verification: { checks: { check: string }[] } }) => answer.verification.checks.map((check) => check.check);
/** Someone who may read these cases, on a mandate that covers exactly them. */
const oversee = (caseIds: string[], who: Person = 'officer') =>
  institution.mandate(who, 'supervisory', ['read', 'read_internal', 'transition'], 'treasurer', { sourceInstrument: `Synthetic import ${randomUUID().slice(0, 8)}`, scope: { resourceIds: caseIds } });
const read = async (caseId: string, who: Person = 'officer') => (await institution.get(who, `/api/grievances/${caseId}`)).data;

test.describe.configure({ mode: 'default', timeout: 180_000 });
test.beforeAll(async () => {
  test.setTimeout(180_000);
  await institution.adoptRule('supervisory', 'issue', { allowedPowers: ['read', 'assign', 'read_internal', 'transition'] });
});
test.afterAll(async () => {
  test.setTimeout(180_000);
  await institution.close();
});

test('imported-cases: a trial run plans everything and writes nothing', async () => {
  const system = source('plan');
  const plan = await ingest(system, [record('plan')], { dry_run: true });
  expect(plan.data, `MIG-10 ${plan.code}`).toMatchObject({ status: 'planned', dryRun: true, batchId: '', succeeded: 0, plan: { persisted: false, counts: { insert: 1 } } });
  expect((await ingest(system, [record('plan')], { dry_run: true })).data.plan.counts, 'still nothing there').toMatchObject({ insert: 1, update: 0 });
  await imported(system, [record('plan')]);
  expect((await ingest(system, [record('plan', { title: 'Synthetic retitled' })], { dry_run: true })).data.plan.counts, 'now it is').toMatchObject({ insert: 0, update: 1 });
  expect((await ingest(system, [record('plan')], {}, 'officer')).status).toBe(403);
});

test('imported-cases: a date or a step the source does not give is refused, never supplied', async () => {
  const system = source('dates');
  for (const [id, over, why] of [
    ['undated', { filed_date: undefined }, 'MIG-01 no filed date'], ['nonsense', { filed_date: 'last spring' }, 'MIG-01 not a date'],
    ['history', { timeline: [{ date: '', action: 'acknowledged' }] }, 'MIG-03 an event without its date'],
    ['step', { step: 'second_level_hearing' }, 'MIG-02 an unknown step'], ['priority', { priority: 'source-high' }, 'MIG-02 an unknown priority'],
  ] as const) {
    const refused = await ingest(system, [record(id, over)]);
    expect(refused.data, why).toMatchObject({ status: 'failed', batchId: '', succeeded: 0 });
  }
  const accepted = await imported(system, [record('mapped', { priority: 'source-high', step: 'hearing two', timeline: [{ date: '2026-01-12', action: 'acknowledged' }] })],
    { value_mapping: { priority: { 'source-high': 'high' }, step: { 'hearing two': 'step_2' } } });
  expect(accepted, 'MIG-02 with its mapping').toMatchObject({ status: 'completed', succeeded: 1 });
  const [row] = (await batch(accepted.batchId)).records;
  await oversee([row.resolvedId]);
  const { grievance, ...rest } = await read(row.resolvedId);
  const stored = grievance ?? rest;
  expect(String(stored.filedDate ?? stored.filed_date), 'MIG-01, MIG-03 the source’s day, not the day of the import').toContain('2026-01-10');
  expect(stored.priority).toBe('high');
});

test('imported-cases: a batch is accepted only against what its source declared, and is no one else’s', async () => {
  const system = source('declared');
  const [first, second, other] = [record('one'), record('two'), record('three')];
  const undeclared = (await ingest(system, [first])).data;
  expect(undeclared.verification.passed, 'MIG-07 nothing was declared').toBe(false);
  expect(failedChecks(undeclared)).toContain('source_manifest_missing');
  const manifest = await declare(system, [first, second]);
  const short = (await ingest(system, [first, other], { source_manifest_id: manifest })).data;
  expect(short, 'MIG-08 the records arrived').toMatchObject({ status: 'completed', succeeded: 2 });
  expect(short.verification.passed, 'MIG-08 which is not acceptance').toBe(false);
  expect(failedChecks(short)).toEqual(expect.arrayContaining(['source_manifest_missing_cases', 'source_manifest_unexpected_cases']));
  const clean = await imported(source('clean'), [record('clean')]);
  expect(clean.verification, 'MIG-08').toMatchObject({ passed: true });
  expect((await ingest(system, [record('elsewhere', { organization_id: randomUUID() })])).status, 'MIG-07 another organization’s record').toBe(403);
  expect([403, 404]).toContain((await institution.get('foreigner', `/api/admin/ingest/batches/${clean.batchId}`)).status);
  expect((await institution.get('administrator', `/api/admin/ingest/batches/${randomUUID()}`)).status).toBe(404);
});

test('imported-cases: records are told apart by everything they hold', async () => {
  const long = 'Synthetic paragraph. '.repeat(400);
  const [same, again, differs] = await Promise.all([record('long', { description: `${long}A` }), record('long', { description: `${long}A` }), record('long', { description: `${long}B` })]
    .map(async (row, index) => (await batch((await imported(source(`digest-${index}`), [row])).batchId)).records[0].fingerprint as string));
  expect(same, 'MIG-09').toMatch(/^[0-9a-f]{32,}$/);
  expect(again, 'the same record').toBe(same);
  expect(differs, 'one letter at the end').not.toBe(same);
});

test('imported-cases: what the import does not understand waits for an administrator who did not run it', async () => {
  const system = source('held');
  const result = await imported(system, [
    record('field', { legacy_score: 7 }), record('undated', { historical: { deadlines: [{ name: 'Undated reply' }] } }), record('label', { confidentiality_label: 'SECRET-UNKNOWN' }),
    record('family', { historical: { surveys: [{ taken_at: '2025-01-01' }] } }), record('person', { grievant_external_id: 'nobody-known' }),
    record('whole', { historical: {
      deadlines: [{ name: 'Step 2 reply', due_at: '2025-03-01', status: 'missed' }], decisions: [{ decision: 'Referred', decided_at: '2025-04-02', decided_by: 'Former executive' }],
      consents: [{ purpose: 'Disclosure', given_at: '2025-02-01' }], signatures: [{ signer: 'Former member', signed_at: '2025-01-20', document_ref: 'D-1', method: 'ink' }] } }),
  ]);
  expect(result, 'MIG-12 the complete one is in, the rest are held').toMatchObject({ status: 'partial', succeeded: 1, failed: 5 });
  expect(failedChecks(result)).toContain('reconciliation_unresolved');
  const items = await held(result.batchId);
  const item = (id: string) => items.find((row) => row.externalCaseId === `${run}-${id}`)!.id;
  expect(items).toHaveLength(5);
  const decide = (who: Person, id: string, decision: string, mapping?: unknown, operation_id = randomUUID()) =>
    institution.post(who, `/api/admin/ingest/reconciliation/${item(id)}`, { decision, reason: 'Synthetic review', operation_id, ...(mapping ? { mapping } : {}) });
  const own = await decide('administrator', 'field', 'replay', { documentary_fields: ['legacy_score'] });
  expect(own.status, `MIG-04 not by whoever imported it: ${JSON.stringify(own.data).slice(0, 300)} ${JSON.stringify(items)}`).toBe(403);
  expect((await decide('secondAdministrator', 'undated', 'replay')).status, 'nothing dates it').toBe(409);
  const operation = randomUUID();
  expect((await decide('secondAdministrator', 'field', 'replay', { documentary_fields: ['legacy_score'] }, operation)).status).toBe(200);
  expect((await decide('secondAdministrator', 'field', 'replay', { documentary_fields: ['legacy_score'] }, operation)).data.replayed, 'the same decision again').toBe(true);
  expect((await decide('secondAdministrator', 'field', 'reject')).status, 'decided once').toBe(409);
  expect((await decide('secondAdministrator', 'label', 'replay', { confidentiality: { 'SECRET-UNKNOWN': 'case_restricted' } })).status).toBe(200);
  for (const id of ['undated', 'family', 'person']) expect((await decide('secondAdministrator', id, 'reject')).status, id).toBe(200);
  const again = () => institution.post('secondAdministrator', `/api/admin/ingest/batches/${result.batchId}/replay`, { source_system: system });
  expect((await again()).data, 'MIG-12').toMatchObject({ status: 'completed', succeeded: 2, failed: 0 });
  expect((await again()).status, 'nothing is left').toBe(409);
  expect((await held(result.batchId)).every((row) => row.state === 'resolved')).toBe(true);
});

test('imported-cases: a person is found only through a declared identity, and two answers are no answer', async () => {
  const system = source('people');
  const known = (external: string, who: Person) => institution.must('administrator', '/api/admin/ingest/person-crosswalk', { source_system: system, external_person_id: external, user_id: PEOPLE[who].userId }, 200);
  await known('P-1', 'member');
  await known('P-2', 'member');
  await known('P-2', 'otherMember');
  const result = await imported(system, [record('found', { grievant_external_id: 'P-1' }), record('two', { grievant_external_id: 'P-2' }), record('named', { grievant_name: 'Synthetic Member' }), record('steward', { assigned_to: 'Synthetic Steward' })]);
  const rows = (await batch(result.batchId)).records as { externalId: string; resolvedId: string | null }[];
  const caseOf = (id: string) => rows.find((row) => row.externalId === `${run}-${id}`)?.resolvedId ?? null;
  expect((await held(result.batchId)).map((row) => row.externalCaseId), 'MIG-06 the ambiguous one waits, and so does a bare name for a representative').toEqual([`${run}-two`, `${run}-steward`]);
  expect((await institution.get('member', `/api/grievances/${caseOf('found')}`)).status, 'MIG-06 the member reads their case').toBe(200);
  expect((await institution.get('member', `/api/grievances/${caseOf('named')}`)).status, 'a name gives it to nobody').not.toBe(200);
});

test('imported-cases: a document is content only once its bytes are what the source declared, received and scanned', async () => {
  const system = source('documents');
  const documents = ['true', 'altered'].map((name) => ({ external_id: `${run}-${name}`, name: `Synthetic ${name}.pdf`, file_type: 'pdf', file_url: 'https://files.example.test/synthetic.pdf', sha256: sha(`${name} bytes`) }));
  const result = await imported(system, [record('papers', { documents: [...documents, { external_id: `${run}-plain`, name: 'Synthetic plain.pdf', file_type: 'pdf' }] })], {}, 3);
  expect(result.verification.passed, 'MIG-05 a reference is not a document').toBe(false);
  expect(failedChecks(result)).toContain('document_content_unverified');
  const caseId = (await batch(result.batchId)).records[0].resolvedId as string;
  await oversee([caseId]);
  const listed = (await read(caseId)) as { documents: { id: string; name: string }[] };
  const idOf = (name: string) => listed.documents.find((row) => row.name === `Synthetic ${name}.pdf`)!.id;
  const verify = (name: string, text: string, who: Person = 'administrator') => institution.post(who, `/api/admin/ingest/documents/${idOf(name)}/verify`, { content_base64: Buffer.from(text).toString('base64') });
  expect((await verify('true', 'true bytes', 'officer')).status).toBe(403);
  expect((await verify('true', 'true bytes')).data).toMatchObject({ status: 'verified' });
  expect((await verify('true', 'other bytes')).status, 'decided once').toBe(409);
  expect((await verify('altered', 'other bytes')).data, 'MIG-05').toMatchObject({ status: 'mismatch' });
  expect((await verify('plain', 'plain bytes')).status, 'nothing was declared to compare with').toBe(409);
  // Matching bytes are still not content: none of the three can be opened.
  for (const name of ['true', 'altered', 'plain']) expect((await institution.get('officer', `/api/documents/${idOf(name)}/content`)).status, name).not.toBe(200);
});

test('imported-cases: work done here is never overwritten, and a reversal puts back only what the import changed', async () => {
  const system = source('reversal');
  const start = await imported(system, [record('kept'), record('worked')]);
  const ids = Object.fromEntries(((await batch(start.batchId)).records as { externalId: string; resolvedId: string }[]).map((row) => [row.externalId.slice(run.length + 1), row.resolvedId]));
  await oversee(Object.values(ids));
  const title = async (id: string) => { const answer = await read(ids[id]); return (answer.grievance ?? answer).title as string; };
  const subject = await imported(system, [record('kept', { title: 'Synthetic retitled' }), record('new')]);
  expect(subject).toMatchObject({ status: 'completed', succeeded: 2 });
  expect(await title('kept')).toBe('Synthetic retitled');
  const priority = await institution.post('officer', `/api/grievances/${ids.worked}/priority-override`, { newPriority: 'urgent', reason: 'Synthetic work done here' });
  expect(priority.status, `a change made here: ${priority.code}`).toBe(200);
  const conflict = await imported(system, [record('worked', { title: 'Synthetic from the source' })]);
  expect(conflict, 'MIG-04').toMatchObject({ succeeded: 0, failed: 1 });
  expect(await title('worked')).toBe('Synthetic case worked');
  const [item] = await held(conflict.batchId);
  expect((await institution.post('secondAdministrator', `/api/admin/ingest/reconciliation/${item.id}`, { decision: 'keep_platform', reason: 'Synthetic review', operation_id: randomUUID() })).status).toBe(200);
  const reverse = (who: Person) => institution.post(who, `/api/admin/ingest/batches/${subject.batchId}/reverse`, { reason: 'Synthetic wrong extract' });
  expect((await reverse('administrator')).status, 'MIG-11 not by whoever imported it').toBe(403);
  const reversed = await reverse('secondAdministrator');
  expect(reversed.data, 'MIG-11').toMatchObject({ restored: [`${run}-kept`], refused: [{ externalCaseId: `${run}-new`, reason: 'CASE_TRANSITION_AUTHORITY_REQUIRED' }] });
  expect(await title('kept'), 'as it was before').toBe('Synthetic case kept');
  expect((await reverse('secondAdministrator')).status, 'once').toBe(409);
});
