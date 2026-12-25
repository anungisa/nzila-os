/**
 * Union Eyes — cases received from another system, over real HTTP.
 *
 * An administrator authorizes the source and its mapping, then submits deliveries as the operator route does. Each expectation is read from the persisted receipt, the
 * source's own overview or the case it made. The database faults, worker races and signed-credential executions of the same requirements need a hand inside the
 * process or its configuration; db/__tests__/inbound-integration-execution.postgres.test.ts holds them.
 */
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { ServedInstitution, type Answer } from '../helpers/served-institution';

test.describe.configure({ mode: 'default', timeout: 180_000 });

const ROOT = '/api/admin/integrations/inbound';
const field = (sourceField: string, targetField: string, required = true) => ({ sourceField, targetField, operation: 'rename', config: {}, required });
const RULE = { name: 'Synthetic legacy case', sourceEntityType: 'legacy_case', targetEntityType: 'case', fields: [field('id', 'externalCaseId'), field('subject', 'title'), field('body', 'description'),
  field('kind', 'type'), field('urgency', 'priority'), field('opened', 'filedDate'), field('member', 'memberExternalId', false)] };
const record = (id: string, over: Record<string, unknown> = {}) => ({ id, subject: `Synthetic case ${id}`, body: `Synthetic body ${id}`, kind: 'contract', urgency: 'high', opened: '2026-01-10', ...over });

let institution: ServedInstitution;
let source: string;
let first: { caseId: string; receiptId: string };

const admin = (path: string, body: unknown = {}) => institution.post('administrator', `${ROOT}${path}`, body);
const deliver = (key: string, payload: Record<string, unknown>, over: Record<string, unknown> = {}, into = source): Promise<Answer> =>
  admin(`/sources/${into}/deliveries`, { idempotency_key: `${into}-${key}`, source_schema_version: 'v1', payload, ...over });
const overview = async (name = source) => (await institution.get('administrator', `${ROOT}/sources/${name}/overview?limit=50`)).data;
/** Authorizes a source and adopts its first mapping. */
async function authorize(name: string): Promise<void> {
  expect((await admin('/sources', { source_key: name })).status).toBe(200);
  const mapping = await admin(`/sources/${name}/mappings`, { source_schema_version: 'v1', rule: RULE });
  expect(mapping.status).toBe(200);
  expect(mapping.data.version).toBe(1);
  // A published mapping carries nothing until an administrator adopts it.
  expect((await deliver('too-early', record('C-0'), {}, name)).status).toBe(409);
  expect((await admin(`/sources/${name}/mappings/1/adopt`)).status).toBe(200);
}

test.beforeAll(async () => {
  institution = new ServedInstitution();
  source = `synthetic-${institution.runId}`;
  await authorize(source);
});
test.afterAll(async () => { await institution?.close(); });

test('inbound-integration: a valid case is stored with its receipt, and the same event again changes nothing', async () => {
  const created = await deliver('evt-1', record('C-1'));
  expect(created.data, 'INT-01').toMatchObject({ kind: 'receipt', persisted: true, status: 'completed', effect: 'created', replayed: false });
  first = created.data;
  expect(first.caseId).toMatch(/^[0-9a-f-]{36}$/);
  // The same event is answered from its receipt; the same case under another event is matched, not copied (INT-03).
  expect((await deliver('evt-1', record('C-1'))).data).toMatchObject({ receiptId: first.receiptId, caseId: first.caseId, status: 'completed', replayed: true });
  expect((await deliver('evt-1b', record('C-1'))).data).toMatchObject({ status: 'completed', effect: 'existing', caseId: first.caseId });
  // A key that carried one case never carries another.
  expect((await deliver('evt-1', record('C-1', { subject: 'Changed' }))).status).toBe(409);
});

test('inbound-integration: retries sent at once make one case', async () => {
  const answers = await Promise.all(Array.from({ length: 5 }, () => deliver('evt-race', record('C-RACE'))));
  const settled = (await deliver('evt-race', record('C-RACE'))).data;
  expect(settled, 'INT-06, INT-16').toMatchObject({ status: 'completed', replayed: true });
  for (const { data } of answers) if (data.caseId) expect(data.caseId).toBe(settled.caseId);
  expect(answers.filter(({ data }) => data.effect === 'created' && data.replayed === false).length).toBeLessThanOrEqual(1);
});

test('inbound-integration: a malformed or unmappable record makes no case and leaves a receipt that quotes none of it', async () => {
  const secret = `synthetic-private-${randomUUID()}`;
  for (const [key, payload] of [['bad-kind', record('C-BAD', { kind: secret })], ['bad-date', record('C-DATE', { opened: secret })], ['missing', { id: 'C-MISSING', body: secret }]] as const) {
    const { data } = await deliver(key, payload);
    expect(data, `INT-02 ${key}`).toMatchObject({ kind: 'receipt', persisted: true, status: 'rejected', caseId: null });
    expect(JSON.stringify(data), 'INT-13').not.toContain(secret);
  }
  expect(JSON.stringify(await overview())).not.toContain(secret);
  // A record written under a schema nobody mapped is drift, said as such (INT-11).
  const drift = await deliver('drift', record('C-DRIFT'), { source_schema_version: 'v9' });
  expect(drift.status === 409 || ['rejected', 'quarantined'].includes(drift.data.status)).toBe(true);
});

test('inbound-integration: a mapping is versioned, previewed before use and never applied unreviewed', async () => {
  const preview = await admin(`/sources/${source}/mappings/1/preview`, { source_record: record('C-PREVIEW', { kind: 'unknown-kind' }) });
  expect(preview.data).toMatchObject({ mappingVersion: 1, valid: false });
  const next = await admin(`/sources/${source}/mappings`, { source_schema_version: 'v2', rule: { ...RULE, name: 'Second mapping' } });
  expect(next.data.version).toBe(2);
  expect((await deliver('expects-other', record('C-V'), { expected_mapping_version: 2 })).status, 'INT-11').toBe(409);
  expect((await overview()).mappings.map((mapping: { version: number }) => mapping.version).sort()).toEqual([1, 2]);
});

test('inbound-integration: someone the organization does not recognize is held for a person to decide, once', async () => {
  const held = (await deliver('evt-member', record('C-MEMBER', { member: 'M-404' }))).data;
  expect(held, 'INT-04, INT-10').toMatchObject({ status: 'quarantined', reasonCode: 'MEMBER_IDENTITY_UNRESOLVED', caseId: null });
  const resolve = (body: object) => admin(`/quarantine/${held.receiptId}/resolve`, body);
  // Nobody links a case to a person who was never found.
  expect((await resolve({ decision: 'approved', reason: 'Synthetic', target_case_id: first.caseId, source_record: record('C-MEMBER', { member: 'M-404' }) })).status).toBe(409);
  expect((await resolve({ decision: 'rejected', reason: 'Not a member of this local' })).data).toMatchObject({ resolved: true, decision: 'rejected' });
  expect((await resolve({ decision: 'rejected', reason: 'Again' })).status).toBe(409);
  expect((await admin(`/receipts/${held.receiptId}/retry`, { source_record: record('C-MEMBER', { member: 'M-404' }) })).status, 'a decided receipt is not retried').toBe(409);
});

test('inbound-integration: another organization, a member and an unsigned machine are refused before anything is written', async () => {
  const body = { idempotency_key: 'foreign', source_schema_version: 'v1', payload: record('C-1') };
  expect([403, 404], 'INT-05').toContain((await institution.post('foreigner', `${ROOT}/sources/${source}/deliveries`, body)).status);
  expect((await institution.post('member', `${ROOT}/sources/${source}/deliveries`, body)).status).toBe(403);
  expect((await institution.get('steward', `${ROOT}/sources/${source}/overview`)).status).toBe(403);
  const signed = await institution.call('administrator', 'POST', '/api/integrations/inbound/webhooks', { source_key: source, ...body }, { 'x-ue-key-id': 'unknown', 'x-ue-timestamp': String(Math.floor(Date.now() / 1000)), 'x-ue-signature': 'sha256=00' });
  expect(signed.status).toBe(401);
  expect((await deliver('no-source', record('C-9'), {}, `unknown-${institution.runId}`)).status).toBe(404);
});

test('inbound-integration: nothing is published without an approved receiver, and the committed events wait', async () => {
  const before = await overview();
  const published = await admin(`/sources/${source}/events/publish`, { limit: 5 });
  // 501: this installation has no managed destination, and says so rather than reporting a delivery (INT-15).
  expect(published.status).toBe(501);
  expect(before.summary.pendingEvents).toBeGreaterThan(0);
  expect((await overview()).summary).toEqual(before.summary);
});

test('inbound-integration: a revoked source brings in nothing more and keeps what it brought', async () => {
  expect((await admin(`/sources/${source}/revoke`, { reason: 'Synthetic agreement ended' })).data).toMatchObject({ revoked: true });
  expect((await deliver('evt-after', record('C-NEW'))).status, 'INT-12').toBe(409);
  expect((await deliver('evt-1', record('C-1'))).data).toMatchObject({ status: 'completed', replayed: true, caseId: first.caseId });
  expect((await admin(`/sources/${source}/events/publish`, {})).status).toBe(409);
  expect((await overview()).source).toMatchObject({ status: 'revoked' });
});
