import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  auth: vi.fn(),
  getOrganizationIdForUser: vi.fn(),
  requireEntitlement: vi.fn(),
  requireCaseFilingCapacity: vi.fn(),
  withRLSContext: vi.fn(),
  txLog: [] as string[],
  createClaim: vi.fn(),
  persistAtomicAudit: vi.fn(),
  logger: { error: vi.fn(), info: vi.fn() },
  existingQueue: [] as unknown[][],
  resolveMember: vi.fn(),
}));

const MEMBER_1 = '11111111-1111-4111-8111-111111111111';
const MEMBER_2 = '22222222-2222-4222-8222-222222222222';

vi.mock('@nzila/platform-auth/entra/server', () => ({ auth: m.auth }));
vi.mock('@/lib/organization-utils', () => ({ getOrganizationIdForUser: m.getOrganizationIdForUser }));
vi.mock('@/services/platform-economics/entitlement-guard', () => ({ requireEntitlement: m.requireEntitlement }));
vi.mock('@/lib/cases/case-authorization', async (original) => ({
  ...(await original<typeof import('@/lib/cases/case-authorization')>()),
  requireCaseFilingCapacity: m.requireCaseFilingCapacity,
}));
vi.mock('@/db/queries/claims-queries', () => ({ createClaim: m.createClaim }));
vi.mock('@/lib/audit/atomic-audit', () => ({ persistAtomicAudit: m.persistAtomicAudit }));
vi.mock('@/lib/authority/store/inbound-member-identity', () => ({ resolveInboundCanonicalMember: m.resolveMember }));
vi.mock('@/lib/logger', () => ({ logger: m.logger }));
vi.mock('@/lib/db/with-rls-context', () => ({ withRLSContext: m.withRLSContext }));
vi.mock('drizzle-orm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('drizzle-orm')>();
  return { ...actual, eq: vi.fn(() => 'eq'), and: vi.fn(() => 'and') };
});

async function loadRoute() {
  return import('../cases/bulk-import/route');
}

const importRequest = (cases: unknown[]) => new Request('http://localhost/api/cases/bulk-import', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cases }),
});

describe('cases/bulk-import route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.existingQueue = [];
    m.auth.mockResolvedValue({ userId: 'u1' });
    m.getOrganizationIdForUser.mockResolvedValue('org_1');
    m.requireEntitlement.mockResolvedValue(undefined);
    m.requireCaseFilingCapacity.mockResolvedValue(undefined);
    m.createClaim.mockResolvedValue({ claimId: 'c1', claimNumber: 'CLM-1' });
    m.persistAtomicAudit.mockResolvedValue(undefined);
    m.txLog.length = 0;
    m.resolveMember.mockImplementation(async (_exec: unknown, _org: string, id: string) => `account-of-${id}`);
    m.withRLSContext.mockImplementation(async (fn: any) => {
      const tx = {
        execute: vi.fn(async () => { m.txLog.push('lock'); return []; }),
        select: vi.fn(() => (m.txLog.push('select'), {
          from: vi.fn(() => ({
            where: vi.fn(() => ({
              limit: vi.fn(async () => (m.existingQueue.shift() ?? []) as unknown[]),
            })),
          })),
        })),
      };
      return fn(tx);
    });
  });

  it('returns 401 when unauthenticated', async () => {
    const { POST } = await loadRoute();
    m.auth.mockResolvedValueOnce({ userId: null });

    const response = await POST(new Request('http://localhost/api/cases/bulk-import', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cases: [] }),
    }));
    expect(response.status).toBe(401);
  });

  it('returns 403 and imports nothing when the canonical membership lacks bulk filing capacity', async () => {
    const { POST } = await loadRoute();
    const { ApiError } = await import('@/lib/api/errors');
    m.requireCaseFilingCapacity.mockRejectedValueOnce(ApiError.forbidden());

    const response = await POST(new Request('http://localhost/api/cases/bulk-import', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cases: [{ memberId: MEMBER_1, caseType: 'discipline', title: 'A title', description: 'Long enough desc', incidentDate: '2026-01-01' }] }),
    }));

    expect(response.status).toBe(403);
    expect((await response.json()).error).toBe('FORBIDDEN');
    expect(m.requireCaseFilingCapacity).toHaveBeenCalledWith(expect.anything(), { userId: 'u1', organizationId: 'org_1' }, 'bulk');
    expect(m.createClaim).not.toHaveBeenCalled();
    expect(m.persistAtomicAudit).not.toHaveBeenCalled();
  });

  it('returns 400 for invalid json body', async () => {
    const { POST } = await loadRoute();

    const response = await POST(new Request('http://localhost/api/cases/bulk-import', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad-json',
    }));
    expect(response.status).toBe(400);
  });

  it('imports created and duplicate records with summary', async () => {
    const { POST } = await loadRoute();
    const { bulkImportIdempotencyHash } = await import('@/lib/cases/claim-idempotency');
    const externalRow = { memberId: MEMBER_1, caseType: 'discipline', title: 'First title', description: 'Long enough desc', incidentDate: '2026-01-01', externalSourceId: 'ext-1' };
    m.existingQueue.push([{ claimId: 'dup1', claimNumber: 'CLM-DUP', idempotencyHash: bulkImportIdempotencyHash('org_1', externalRow), metadata: {} }], []);

    const response = await POST(new Request('http://localhost/api/cases/bulk-import', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        cases: [
          { memberId: MEMBER_1, caseType: 'discipline', title: 'First title', description: 'Long enough desc', incidentDate: '2026-01-01', externalSourceId: 'ext-1' },
          { memberId: MEMBER_2, caseType: 'harassment', title: 'Second title', description: 'Long enough desc', incidentDate: '2026-01-02' },
        ],
      }),
    }));

    expect(response.status).toBe(201);
    const json = await response.json();
    expect(json.summary.created).toBe(1);
    expect(json.summary.duplicates).toBe(1);
    // Each row takes its idempotency locks (an internal row also its legacy identity) before its duplicate lookup,
    // inside the same transaction as its creation.
    expect(m.txLog).toEqual(['lock', 'select', 'lock', 'lock', 'select']);
    expect(m.persistAtomicAudit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      action: 'case.bulk_import_row',
      resourceType: 'claims',
      resourceId: 'c1',
      organizationId: 'org_1',
      userId: 'u1',
    }));
    expect(m.persistAtomicAudit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      action: 'case.bulk_import',
      resourceType: 'claims',
      organizationId: 'org_1',
      userId: 'u1',
      details: expect.objectContaining({ event: 'BULK_IMPORT', created: 1, duplicates: 1, errors: 0 }),
    }));
  });

  it('identifies an internal row by every material field and records its payload identity', async () => {
    const { POST } = await loadRoute();
    const row = { memberId: MEMBER_1, caseType: 'discipline', title: 'First title', description: 'Long enough desc', incidentDate: '2026-01-01' };
    m.existingQueue.push([], []);
    await POST(importRequest([row, { ...row, description: 'A different account entirely' }]));
    const [first, second] = m.createClaim.mock.calls.map(([claim]) => claim);
    expect(first.idempotencyHash).not.toBe(second.idempotencyHash);
    expect(first.metadata).toMatchObject({ idempotency_version: 2, import_payload_sha256: expect.stringMatching(/^[a-f0-9]{64}$/) });
  });

  it('refuses an external source replay whose payload changed, and replays an identical one', async () => {
    const { POST } = await loadRoute();
    const { bulkImportIdempotencyHash, bulkImportPayloadHash } = await import('@/lib/cases/claim-idempotency');
    const row = { memberId: MEMBER_1, caseType: 'discipline', title: 'First title', description: 'Long enough desc', incidentDate: '2026-01-01', externalSourceId: 'ext-9', priority: 'medium' };
    const stored = { claimId: 'c9', claimNumber: 'CLM-9', idempotencyHash: bulkImportIdempotencyHash('org_1', row),
      metadata: { import_payload_sha256: bulkImportPayloadHash(row) } };
    m.existingQueue.push([stored], [stored]);
    const json = await (await POST(importRequest([{ ...row, description: 'Changed after the first import' }, row]))).json();
    expect(json.results[0]).toMatchObject({ status: 'error', error: 'IDEMPOTENCY_PAYLOAD_MISMATCH', claimId: 'c9' });
    expect(json.results[1]).toMatchObject({ status: 'duplicate', claimId: 'c9' });
    expect(m.createClaim).not.toHaveBeenCalled();
  });

  it('recognizes a version 1 claim only when the fields its hash omitted also match', async () => {
    const { POST } = await loadRoute();
    const { legacyBulkImportIdempotencyHash } = await import('@/lib/cases/claim-idempotency');
    const row = { memberId: MEMBER_1, caseType: 'discipline', title: 'First title', description: 'Long enough desc', incidentDate: '2026-01-01', location: 'Plant 2' };
    const legacy = { claimId: 'v1', claimNumber: 'CLM-V1', idempotencyHash: legacyBulkImportIdempotencyHash('org_1', row),
      metadata: {}, description: row.description, priority: 'medium', location: 'Plant 2', desiredOutcome: '' };
    m.existingQueue.push([legacy], [{ ...legacy, description: 'A materially different account' }]);
    const json = await (await POST(importRequest([row, row]))).json();
    expect(json.results[0]).toMatchObject({ status: 'duplicate', claimId: 'v1' });
    expect(json.results[1]).toMatchObject({ status: 'created', claimId: 'c1' });
    expect(m.createClaim).toHaveBeenCalledOnce();
  });

  it('withholds the import summary when the batch audit write fails', async () => {
    const { POST } = await loadRoute();
    m.existingQueue.push([]);
    m.persistAtomicAudit.mockImplementation(async (_tx: unknown, entry: { action?: string }) => {
      if (entry.action === 'case.bulk_import') throw new Error('audit failed');
    });

    const response = await POST(new Request('http://localhost/api/cases/bulk-import', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        cases: [
          { memberId: MEMBER_1, caseType: 'discipline', title: 'First title', description: 'Long enough desc', incidentDate: '2026-01-01' },
        ],
      }),
    }));

    expect(response.status).toBe(500);
    expect((await response.json()).error).toBe('INTERNAL_ERROR');
  });

  it('records a row as an error when its claim audit write fails', async () => {
    const { POST } = await loadRoute();
    m.existingQueue.push([]);
    m.persistAtomicAudit.mockImplementation(async (_tx: unknown, entry: { action?: string }) => {
      if (entry.action === 'case.bulk_import_row') throw new Error('row audit failed');
    });

    const response = await POST(new Request('http://localhost/api/cases/bulk-import', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        cases: [
          { memberId: MEMBER_1, caseType: 'discipline', title: 'First title', description: 'Long enough desc', incidentDate: '2026-01-01' },
        ],
      }),
    }));

    expect(response.status).toBe(207);
    const json = await response.json();
    expect(json.summary).toMatchObject({ created: 0, errors: 1 });
    expect(m.persistAtomicAudit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      action: 'case.bulk_import',
      details: expect.objectContaining({ created: 0, errors: 1 }),
    }));
  });

  it('returns 207 when all records error', async () => {
    const { POST } = await loadRoute();
    m.existingQueue.push([], []);
    m.createClaim.mockRejectedValueOnce(new Error('boom')).mockRejectedValueOnce(new Error('boom2'));

    const response = await POST(new Request('http://localhost/api/cases/bulk-import', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        cases: [
          { memberId: MEMBER_1, caseType: 'discipline', title: 'First title', description: 'Long enough desc', incidentDate: '2026-01-01' },
          { memberId: MEMBER_2, caseType: 'harassment', title: 'Second title', description: 'Long enough desc', incidentDate: '2026-01-02' },
        ],
      }),
    }));

    expect(response.status).toBe(207);
    const json = await response.json();
    expect(json.summary.errors).toBe(2);
  });

  const row = { memberId: MEMBER_1, caseType: 'discipline', title: 'MARKED TITLE', description: 'MARKED DESCRIPTION text', incidentDate: '2026-01-01', location: 'MARKED LOCATION', desiredOutcome: 'MARKED OUTCOME' };

  it('files the case under the account the member record identifies', async () => {
    const { POST } = await loadRoute();
    expect((await POST(importRequest([row]))).status).toBe(201);
    expect(m.resolveMember).toHaveBeenCalledWith(expect.anything(), 'org_1', MEMBER_1);
    expect(m.createClaim).toHaveBeenCalledWith(expect.objectContaining({ memberId: `account-of-${MEMBER_1}`, claimType: 'grievance_discipline' }), expect.anything());
  });

  it('refuses a row whose member is not an active member of the organization, and files nothing', async () => {
    const { POST } = await loadRoute();
    m.resolveMember.mockResolvedValue(null);
    const json = await (await POST(importRequest([row]))).json();
    expect(json.results).toEqual([{ index: 0, status: 'error', error: 'MEMBER_NOT_FOUND' }]);
    expect(m.createClaim).not.toHaveBeenCalled();
  });

  it.each([
    ['an unknown case type', { caseType: 'not_a_type' }],
    ['a historical field it would have to drop', { filedDate: '2019-04-02' }],
    ['a member named by anything but their record', { memberId: 'Jane Doe' }],
    ['a date that does not exist', { incidentDate: '2026-02-30' }],
  ])('refuses %s before any write', async (_label, over) => {
    const { POST } = await loadRoute();
    expect((await POST(importRequest([{ ...row, ...over }]))).status).toBe(400);
    expect(m.createClaim).not.toHaveBeenCalled();
    expect(m.persistAtomicAudit).not.toHaveBeenCalled();
  });

  // UEQ-SEC-06: a database error quotes the row it refused, and the row is the member's own account of what happened.
  it('puts none of the case text in the log or the answer when a row fails', async () => {
    const { POST } = await loadRoute();
    const cause = Object.assign(new Error('Failing row contains (MARKED DESCRIPTION text)'), { code: '22P02' });
    m.createClaim.mockRejectedValue(Object.assign(new Error('Failed query: insert into claims params: MARKED TITLE, MARKED LOCATION, MARKED OUTCOME'), { cause }));
    const response = await POST(importRequest([row]));
    const answer = JSON.stringify(await response.json());
    const logged = JSON.stringify(m.logger.error.mock.calls, (_key, value) => (value instanceof Error ? { message: value.message, stack: value.stack } : value));
    for (const text of [answer, logged]) expect(text).not.toContain('MARKED');
    expect(answer).toContain('IMPORT_FAILED');
    expect(m.logger.error).toHaveBeenCalledWith('Bulk import: record failed', undefined, { index: 0, reason: 'IMPORT_FAILED', kind: 'Error', databaseCode: '22P02' });
  });
});
