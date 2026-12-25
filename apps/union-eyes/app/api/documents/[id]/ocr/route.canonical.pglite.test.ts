// POST /api/documents/[id]/ocr (Contract 3) against real PostgreSQL semantics (PGlite): the processing authority is
// resolved from the kernel, the document's classification and its grants; the extraction is read from the exact bytes
// the version hash names; and the machine revision commits with its audit record or not at all. The case kernel, the
// blob store and the text extractor are stood in for; this is not a substitute for real OCR bytes on a deployment.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';

const ORG = '11111111-1111-4111-8111-111111111111';
const OTHER_ORG = '22222222-2222-4222-8222-222222222222';
const DOC = '00000000-0000-4000-8000-000000000001';
const CASE = '00000000-0000-4000-8000-0000000000c1';
const UPLOADER = 'member-uploader';
const PEER = 'member-peer';

type Kernel = { isPrimaryOwner: boolean; canViewCase: boolean; canViewPrivateDocuments: boolean; canProcessOcr: boolean; canModifyDocuments: boolean; canUploadDocuments: boolean };
const NO_KERNEL: Kernel = { isPrimaryOwner: false, canViewCase: false, canViewPrivateDocuments: false, canProcessOcr: false, canModifyDocuments: false, canUploadDocuments: false };

const state = vi.hoisted(() => ({
  db: null as unknown,
  blobs: new Map<string, Buffer>(),
  kernel: null as unknown,
  extractor: null as null | (() => Promise<unknown>),
  extractCalls: 0,
  canonicalReadOverride: null as null | boolean,
}));
state.kernel = NO_KERNEL;

vi.mock('@/lib/api/framework', async () => (await import('@/app/api/__tests__/support/with-api-stub')).frameworkModule);
vi.mock('@/lib/api-auth-guard', () => ({ hasMinRole: async (role: string) => role === 'member' }));
vi.mock('@/db/db', () => ({ db: new Proxy({}, { get: (_t, p) => { const d = state.db as Record<PropertyKey, unknown> | null; const v = d?.[p]; return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(d) : v; } }) }));
vi.mock('@/lib/db/with-rls-context', () => ({
  withRLSContext: async (_c: unknown, work: (tx: unknown) => Promise<unknown>) => (state.db as { transaction: (f: (t: unknown) => Promise<unknown>) => Promise<unknown> }).transaction((t) => work(t)),
}));
vi.mock('@/lib/services/case-access-service', () => ({ getEffectiveCaseAccess: async () => state.kernel, kernelCaseAccess: async () => state.kernel }));
// The native cohort owns the real canonical read decision. This route component
// uses its declared kernel port for the separate source-read prerequisite too.
vi.mock('@/lib/authority/store/enforce', () => ({ enforceDocumentRead: async () => ({
  effect: (state.canonicalReadOverride ?? (state.kernel as { canViewCase?: boolean })?.canViewCase) ? 'allow' : 'deny',
}) }));
// This component fixture does not implement PostgreSQL advisory locks or real
// canonical sessions. The separately owned native cohort exercises that fence.
vi.mock('@/lib/authority/store/read-lock', () => ({ lockAuthorityReadSet: async () => ({}) }));
vi.mock('@/lib/blob-client', () => ({
  downloadBuffer: async (_container: string, path: string) => { const b = state.blobs.get(path); if (!b) throw new Error('BlobNotFound'); return b; },
  computeSha256: (buffer: Buffer) => createHash('sha256').update(buffer).digest('hex'),
}));
vi.mock('@/lib/documents/ocr-extract', () => ({
  extractTextFromBytes: async (bytes: Buffer) => {
    state.extractCalls += 1;
    if (state.extractor) return state.extractor();
    return { text: `text of ${bytes.toString()}`, confidence: 0.9, language: 'en', engine: 'test-engine', engineVersion: '1', metadata: {} };
  },
}));

const { createDocumentDatabase, resetDocumentDatabase } = await import('@/lib/documents/test-support/pglite-document-database');
const { POST: ocr } = await import('@/app/api/documents/[id]/ocr/route');
const stub = await import('@/app/api/__tests__/support/with-api-stub');

let pg: PGlite;
const q = (text: string, params: unknown[] = []) => pg.query(text, params);
const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const KEY = `documents/${ORG}/file-1`;
const run = (userId = PEER, docId = DOC, organizationId = ORG) => {
  // The wrapper resolves the caller (a member of the organization) and the route params.
  stub.resetCaller();
  stub.caller.organizationId = organizationId;
  stub.caller.userId = userId;
  stub.caller.role = 'member';
  return ocr(new Request(`https://t.test/api/documents/${docId}/ocr`, { method: 'POST' }) as never, { params: { id: docId } });
};
const revisionCount = async () => (await q('SELECT 1 FROM document_transcript_revisions')).rows.length;
const audits = async () => (await q('SELECT action FROM audit_security.audit_logs')).rows.map((r) => (r as { action: string }).action);

async function seed(opts: { label?: string; linked?: boolean; linkType?: string; bytes?: string; hashOf?: string; org?: string } = {}) {
  const bytes = opts.bytes ?? 'scan';
  state.blobs.set(KEY, Buffer.from(bytes));
  await q(`INSERT INTO documents (id, organization_id, title, name, filename, file_url, file_type, mime_type, privacy_label, uploaded_by, status)
           VALUES ($1, $2, 'T', 'T', 'f.pdf', 'https://x', 'pdf', 'application/pdf', $3, $4, 'active')`, [DOC, opts.org ?? ORG, opts.label ?? 'team_confidential', UPLOADER]);
  await q(`INSERT INTO document_versions (id, organization_id, document_id, version_no, storage_key, content_hash, uploaded_by)
           VALUES (gen_random_uuid(), $1, $2, 1, $3, $4, $5)`, [opts.org ?? ORG, DOC, KEY, sha(opts.hashOf ?? bytes), UPLOADER]);
  if (opts.linked) {
    // The case the link names exists in this organization, in the model the spelling names.
    await q((opts.linkType ?? 'grievance') === 'case' ? 'INSERT INTO claims (claim_id, organization_id) VALUES ($1, $2)' : 'INSERT INTO grievances (id, organization_id) VALUES ($1, $2)', [CASE, ORG]);
    await q(`INSERT INTO document_links (id, organization_id, document_id, linked_entity_type, linked_entity_id, linked_by) VALUES (gen_random_uuid(), $1, $2, $5, $3, $4)`, [ORG, DOC, CASE, UPLOADER, opts.linkType ?? 'grievance']);
  }
}

async function grant(userId: string, over: { canProcessOcr?: boolean; status?: string; expired?: boolean; revoked?: boolean } = {}) {
  await q(`INSERT INTO document_access_grants (id, organization_id, document_id, user_id, status, can_view, can_download, can_process_ocr, revoked_at, expires_at, granted_by)
           VALUES (gen_random_uuid(), $1, $2, $3, $4, true, true, $5, $6, $7, 'staff-1')`,
    [ORG, DOC, userId, over.status ?? 'active', over.canProcessOcr ?? false, over.revoked ? new Date().toISOString() : null, over.expired ? new Date(Date.now() - 60_000).toISOString() : null]);
}

beforeAll(async () => { process.env.AZURE_STORAGE_ACCOUNT_NAME = 'uestore'; pg = await createDocumentDatabase(); state.db = drizzle(pg); });
afterAll(async () => { await pg.close(); });
beforeEach(async () => { await resetDocumentDatabase(pg); state.blobs.clear(); state.kernel = NO_KERNEL; state.extractor = null; state.extractCalls = 0; state.canonicalReadOverride = null; });

describe('who may process', () => {
  it('denies a document’s own uploader until the institution adopts a member policy', async () => {
    await seed();
    expect((await run(UPLOADER)).status).toBe(403);
    expect(state.extractCalls).toBe(0);
    expect(await revisionCount()).toBe(0);
  });

  it('denies a peer with only a view grant, however it was obtained', async () => {
    await seed();
    await grant(PEER, { canProcessOcr: false });
    expect((await run()).status).toBe(403);
    expect(state.extractCalls).toBe(0);
  });

  it('allows a document processing grant above a live read-only case relationship, as a machine draft', async () => {
    await seed({ linked: true });
    state.kernel = { ...NO_KERNEL, canViewCase: true, canViewPrivateDocuments: true };
    await grant(PEER, { canProcessOcr: true });
    const response = await run();
    expect(response.status).toBe(200);
    const body = (await response.json()).data;
    expect(body).toMatchObject({ documentId: DOC, revisionNo: 1, state: 'machine_extraction', text: 'text of scan', authoritative: false, reviewRequired: true, created: true });
    expect(JSON.stringify(body)).not.toContain(KEY);
    expect(await revisionCount()).toBe(1);
    expect(await audits()).toEqual(['document.ocr.extract']);
    // The original is unchanged: its text column was never written.
    expect((await q('SELECT content_text FROM documents')).rows).toEqual([{ content_text: null }]);
  });

  it('refuses expired, revoked and inactive processing grants', async () => {
    await seed({ linked: true });
    state.kernel = { ...NO_KERNEL, canViewCase: true, canViewPrivateDocuments: true };
    await grant(PEER, { canProcessOcr: true, expired: true });
    await grant(PEER, { canProcessOcr: true, revoked: true });
    await grant(PEER, { canProcessOcr: true, status: 'revoked' });
    expect((await run()).status).toBe(403);
    expect(state.extractCalls).toBe(0);
  });

  it.each(['case', 'grievance'])('allows %s-linked processing only under the live case kernel', async (linkType) => {
    await seed({ linked: true, linkType });
    state.kernel = { ...NO_KERNEL, canViewCase: true, canViewPrivateDocuments: true, canProcessOcr: true };
    expect((await run()).status).toBe(200);
  });

  it.each(['case', 'grievance'])('refuses %s-linked processing after loss of case authority, even with a processing grant', async (linkType) => {
    await seed({ linked: true, linkType });
    state.kernel = { ...NO_KERNEL, canViewCase: true, canViewPrivateDocuments: true };
    expect((await run()).status).toBe(403);
    // Recusal, revocation or expiry remove canViewCase; a processing grant does not bring it back.
    await grant(PEER, { canProcessOcr: true });
    state.kernel = { ...NO_KERNEL, canViewCase: false, canProcessOcr: true };
    expect((await run()).status).toBe(403);
    expect(state.extractCalls).toBe(0);
  });

  it.each(['case', 'grievance'])('lets a processing grant work on a %s-linked case only with a live case relationship', async (linkType) => {
    await seed({ linked: true, linkType });
    await grant(PEER, { canProcessOcr: true });
    state.kernel = { ...NO_KERNEL, canViewCase: true, canViewPrivateDocuments: true };
    expect((await run()).status).toBe(200);
  });

  it('never widens visibility: a restricted classification stays closed without the access the policy requires', async () => {
    await seed({ label: 'highly_sensitive', linked: true });
    state.kernel = { ...NO_KERNEL, canViewCase: true, canProcessOcr: true };
    expect((await run()).status).toBe(403);
    expect(state.extractCalls).toBe(0);
  });

  it('does not reveal another organization’s document, and refuses a malformed identifier', async () => {
    await seed({ org: OTHER_ORG });
    expect((await run()).status).toBe(404);
    expect((await run(PEER, 'not-a-uuid')).status).toBe(400);
  });
  it.each(['privileged', 'highly_sensitive'])('refuses initially %s even for the primary case owner', async label => {
    await seed({ linked: true, label });
    state.kernel = { ...NO_KERNEL, canViewCase: true, canProcessOcr: true, isPrimaryOwner: true };
    expect((await run()).status).toBe(403); expect(state.extractCalls).toBe(0);
  });
  it('refuses a legal-privilege flag under an otherwise readable stored label', async () => {
    await seed({ linked: true }); await q('UPDATE documents SET contains_legal_privilege=true WHERE id=$1', [DOC]);
    state.kernel = { ...NO_KERNEL, canViewCase: true, canProcessOcr: true, isPrimaryOwner: true };
    expect((await run()).status).toBe(403); expect(state.extractCalls).toBe(0);
  });
  it('never lets processing authority or a document grant replace canonical source read', async () => {
    await seed({ linked: true }); await grant(PEER, { canProcessOcr: true });
    state.kernel = { ...NO_KERNEL, canViewCase: true, canProcessOcr: true, isPrimaryOwner: true };
    state.canonicalReadOverride = false;
    expect((await run()).status).toBe(403); expect(state.extractCalls).toBe(0);
  });
});

describe('what is recorded, and when text is withheld', () => {
  beforeEach(async () => { await seed({ linked: true }); state.kernel = { ...NO_KERNEL, canViewCase: true, canViewPrivateDocuments: true }; await grant(PEER, { canProcessOcr: true }); });

  it('processes a version once: a repeat returns the recorded extraction and writes nothing more', async () => {
    await run();
    const again = await run();
    expect((await again.json()).data).toMatchObject({ created: false, revisionNo: 1 });
    expect(await revisionCount()).toBe(1);
    expect(await audits()).toEqual(['document.ocr.extract']);
  });

  it('withholds the text and records nothing when the mandatory audit cannot be written', async () => {
    await q(`INSERT INTO audit_fault_actions(action) VALUES ('document.ocr.extract')`);
    const response = await run();
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain('text of scan');
    expect(await revisionCount()).toBe(0);
  });

  it('refuses to extract from bytes that are not the version’s recorded content', async () => {
    state.blobs.set(KEY, Buffer.from('substituted'));
    const response = await run();
    expect(response.status).toBe(409);
    expect(state.extractCalls).toBe(0);
    expect(await revisionCount()).toBe(0);
  });

  it('hides processor and storage failures and reports unsupported types as not implemented', async () => {
    state.extractor = async () => { throw new Error('OCR_UNSUPPORTED'); };
    expect((await run()).status).toBe(501);
    state.extractor = async () => { throw new Error('engine crashed at documents/secret'); };
    const failed = await run();
    expect(failed.status).toBe(502);
    expect(JSON.stringify(await failed.json())).not.toContain('documents/secret');
    state.extractor = null;
    state.blobs.clear();
    expect((await run()).status).toBe(502);
    expect(await revisionCount()).toBe(0);
  });

  it('refuses a storage location outside the organization', async () => {
    await q(`UPDATE document_versions SET storage_key = 'documents/other-org/file'`);
    expect((await run()).status).toBe(502);
    expect(state.extractCalls).toBe(0);
  });

  it.each(['grant', 'classification', 'same-byte-version', 'legal-flag', 'medical-flag', 'disciplinary-flag', 'member-pii-flag', 'contains-pii-flag'] as const)('withholds extraction after a mid-processor %s change', async change => {
    state.extractor = async () => {
      if (change === 'grant') await q("UPDATE document_access_grants SET status='revoked',revoked_at=now() WHERE document_id=$1", [DOC]);
      if (change === 'classification') await q("UPDATE documents SET privacy_label='privileged' WHERE id=$1", [DOC]);
      const flags: Partial<Record<typeof change, string>> = { 'legal-flag': 'contains_legal_privilege', 'medical-flag': 'contains_medical_sensitive', 'disciplinary-flag': 'disciplinary_sensitive', 'member-pii-flag': 'member_pii', 'contains-pii-flag': 'contains_pii' };
      const flag = flags[change];
      if (flag) await q(`UPDATE documents SET ${flag}=true WHERE id=$1`, [DOC]);
      if (change === 'same-byte-version') await q(`INSERT INTO document_versions
        (id,organization_id,document_id,version_no,storage_key,content_hash,uploaded_by)
        SELECT gen_random_uuid(),organization_id,document_id,2,storage_key,content_hash,uploaded_by FROM document_versions WHERE document_id=$1 AND version_no=1`, [DOC]);
      return { text: 'private unverified processor result', confidence: 90, language: 'en+fr', engine: 'component-port', engineVersion: '1', metadata: {} };
    };
    const response = await run();
    expect(response.status).toBe(change === 'same-byte-version' ? 409 : 403);
    expect(state.extractCalls).toBe(1);
    expect(JSON.stringify(await response.json())).not.toContain('private unverified processor result');
    expect(await revisionCount()).toBe(0);
    expect(await audits()).toEqual([]);
  });
});
