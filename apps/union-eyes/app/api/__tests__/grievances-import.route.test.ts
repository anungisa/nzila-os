import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const TEST_USER_ID = 'user_test_001'
const TEST_ORG_ID = '00000000-0000-0000-0000-000000000001'
const SESSION_ID = '00000000-0000-0000-0000-000000000999'

const m = vi.hoisted(() => {
  const state = {
    selectQueue: [] as unknown[][],
    insertQueue: [] as unknown[][],
    executeQueue: [] as unknown[][],
    updates: [] as Array<Record<string, unknown>>,
  }

  const nextSelect = () => Promise.resolve((state.selectQueue.shift() ?? []) as unknown[])
  const nextInsert = () =>
    Promise.resolve((state.insertQueue.shift() ?? [{ id: 'fallback-id' }]) as unknown[])

  const createSelectChain = () => {
    const chain = {
      from: vi.fn(() => chain),
      innerJoin: vi.fn(() => chain),
      where: vi.fn(() => chain),
      orderBy: vi.fn(() => chain),
      limit: vi.fn(() => chain),
      then: (resolve: (value: unknown[]) => unknown) => nextSelect().then(resolve),
    }
    return chain
  }

  const createInsertChain = () => ({
    values: vi.fn(() => ({
      returning: vi.fn(() => nextInsert()),
    })),
  })

  const createUpdateChain = () => ({
    set: vi.fn((values: Record<string, unknown>) => {
      state.updates.push(values)
      return { where: vi.fn(async () => []) }
    }),
  })

  return {
    state,
    queueSelect: (...results: unknown[][]) => state.selectQueue.push(...results),
    queueInsert: (...results: unknown[][]) => state.insertQueue.push(...results),
    queueExecute: (...results: unknown[][]) => state.executeQueue.push(...results),
    resetQueues: () => {
      state.selectQueue = []
      state.insertQueue = []
      state.executeQueue = []
      state.updates = []
    },
    hasCaseFilingCapacity: vi.fn(),
    persistAtomicAudit: vi.fn(),
    auditLog: vi.fn(),
    trackPilotEvent: vi.fn(),
    withRLSContext: vi.fn(),
    createSelectChain,
    createInsertChain,
    createUpdateChain,
  }
})

const mockDb = {
  select: vi.fn(() => m.createSelectChain()),
  insert: vi.fn(() => m.createInsertChain()),
  update: vi.fn(() => m.createUpdateChain()),
  execute: vi.fn(() => m.state.executeQueue.shift() ?? Promise.resolve([])),
}

vi.mock(
  '@/lib/api/framework',
  async () => (await import('./support/with-api-stub')).frameworkModule,
)
vi.mock('@/db/db', () => ({ db: mockDb }))
vi.mock('@/lib/cases/case-authorization', () => ({
  hasCaseFilingCapacity: m.hasCaseFilingCapacity,
}))
vi.mock('@/lib/audit/atomic-audit', () => ({ persistAtomicAudit: m.persistAtomicAudit }))
vi.mock('@/lib/audit-logger', () => ({
  auditLog: m.auditLog,
  AuditEventType: {
    DATA_CREATE: 'data.create',
  },
  AuditSeverity: {
    MEDIUM: 'medium',
    HIGH: 'high',
  },
}))
vi.mock('@/lib/services/pilot-tracking', () => ({
  trackPilotEvent: m.trackPilotEvent,
}))
vi.mock('@/lib/db/with-rls-context', () => ({
  withRLSContext: m.withRLSContext,
}))

const resolveMember = vi.hoisted(() => vi.fn())
vi.mock('@/lib/authority/store/inbound-member-identity', () => ({ resolveInboundCanonicalMember: resolveMember }))

const { caller, declared, resetCaller } = await import('./support/with-api-stub')

async function loadRoute() {
  return import('../grievances/import/route')
}

const importRequest = (body: unknown, raw = false) =>
  new NextRequest('http://localhost/api/grievances/import', {
    method: 'POST',
    body: raw ? (body as string) : JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  })
const validRow = {
  type: 'individual',
  title: 'Valid grievance title',
  description: 'Valid grievance description with sufficient details for schema checks.',
  filedDate: '2019-04-02',
  createOfficialCase: true,
}

describe('grievances/import route', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    m.resetQueues()
    resetCaller()
    caller.userId = TEST_USER_ID
    caller.organizationId = TEST_ORG_ID
    m.hasCaseFilingCapacity.mockResolvedValue(true)
    resolveMember.mockResolvedValue('account-1')
    m.persistAtomicAudit.mockResolvedValue(undefined)
    m.auditLog.mockResolvedValue(undefined)
    m.trackPilotEvent.mockResolvedValue(undefined)
    m.withRLSContext.mockImplementation(
      async (_context: unknown, fn: (tx: unknown) => Promise<unknown>) => fn(mockDb),
    )
    mockDb.execute.mockImplementation(() => m.state.executeQueue.shift() ?? Promise.resolve([]))
  })

  it('imports a quoted multiline CSV record without shifting the stable case ID or description', async () => {
    const { POST } = await loadRoute()
    m.queueInsert(
      [{ id: 'quoted-batch' }],
      [{ id: 'quoted-record' }],
      [{ id: 'quoted-case', grievanceNumber: 'GRV-QUOTED', status: 'filed' }],
    )
    const response = await POST(
      importRequest({
        format: 'csv',
        payload:
          '\uFEFFexternal_id,title,description\r\n000123,"Title, quoted","First line\r\nSecond ""quoted"" line"',
      }),
    )
    expect(response.status).toBe(200)
    expect((await response.json()).data).toMatchObject({
      importedRows: 1,
      rowProvenance: 'zero_based_logical_data_record',
    })
    const writes = mockDb.insert.mock.results.flatMap((result) =>
      result.value.values.mock.calls.map((args: unknown[]) => args[0]),
    )
    expect(writes).toContainEqual(expect.objectContaining({ externalId: '000123', recordIndex: 0 }))
    expect(writes).toContainEqual(
      expect.objectContaining({
        title: 'Title, quoted',
        description: 'First line\r\nSecond "quoted" line',
      }),
    )
  })

  it.each([
    'external_id,title,description\n000123,Valid title,Valid description\n000456,Shifted,extra,unexpected',
    'external_id,title,description\n000123,"unterminated,description',
    'externalId,external_id,title\n000123,000456,Valid title',
  ])(
    'rejects malformed/ambiguous CSV before creating a durable import batch: %s',
    async (payload) => {
      const { POST } = await loadRoute()
      const response = await POST(importRequest({ format: 'csv', payload }))
      expect(response.status).toBe(400)
      expect(mockDb.insert).not.toHaveBeenCalled()
      expect(m.persistAtomicAudit).not.toHaveBeenCalled()
      expect(m.withRLSContext).not.toHaveBeenCalled()
    },
  )

  it('declares what it asks of the wrapper: POST commits row by row in transactions of its own, GET reads in the tenant transaction', async () => {
    await loadRoute()
    const post = declared.find(
      (entry) => entry.openapi?.summary === 'Import grievances from CSV or JSON',
    )
    expect(post?.auth).toEqual({ required: true })
    expect(post?.entitlement).toBe('grievance_case_suite')
    expect(post?.requireOrg).toBe(false)
    expect(post?.rlsOrgContext).toBeUndefined()
    const get = declared.find(
      (entry) => entry.openapi?.summary === 'List import sessions or read one with its records',
    )
    expect(get?.auth).toEqual({ required: true })
    expect(get?.entitlement).toBe('grievance_case_suite')
    expect(get?.rlsOrgContext).toBe(true)
  })

  it('answers 403 when the caller has no organization, before reading the body', async () => {
    caller.organizationId = null
    const { POST } = await loadRoute()
    const response = await POST(importRequest({ format: 'json', payload: [validRow] }))
    expect(response.status).toBe(403)
    expect(m.hasCaseFilingCapacity).not.toHaveBeenCalled()
    expect(m.withRLSContext).not.toHaveBeenCalled()
  })

  it('returns forbidden and writes nothing when the membership lacks bulk filing capacity', async () => {
    const { POST } = await loadRoute()
    m.hasCaseFilingCapacity.mockResolvedValueOnce(false)

    const response = await POST(importRequest({ format: 'json', payload: [] }))

    expect(response.status).toBe(403)
    await expect(response.json()).resolves.toMatchObject({
      code: 'FORBIDDEN',
      message: 'Importing cases requires an officer or executive capacity',
    })
    expect(m.hasCaseFilingCapacity).toHaveBeenCalledWith(
      { userId: TEST_USER_ID, organizationId: TEST_ORG_ID },
      'bulk',
    )
    expect(mockDb.insert).not.toHaveBeenCalled()
    expect(m.persistAtomicAudit).not.toHaveBeenCalled()
  }, 60000)

  it('GET returns forbidden when the membership lacks bulk filing capacity', async () => {
    const { GET } = await loadRoute()
    m.hasCaseFilingCapacity.mockResolvedValueOnce(false)

    const response = await GET(new NextRequest('http://localhost/api/grievances/import'))

    expect(response.status).toBe(403)
    await expect(response.json()).resolves.toMatchObject({
      code: 'FORBIDDEN',
      message: 'Viewing import sessions requires an officer or executive capacity',
    })
    expect(m.hasCaseFilingCapacity).toHaveBeenCalledWith(
      { userId: TEST_USER_ID, organizationId: TEST_ORG_ID },
      'bulk',
    )
    expect(mockDb.select).not.toHaveBeenCalled()
  })

  it('returns validation error for malformed JSON payloads', async () => {
    const { POST } = await loadRoute()
    const response = await POST(importRequest('{bad-json', true))

    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'Invalid JSON request body',
    })
  })

  it('returns validation error when import payload has no rows', async () => {
    const { POST } = await loadRoute()
    const response = await POST(importRequest({ format: 'json', payload: [] }))

    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'No rows found in import payload',
    })
  })

  it('rejects an oversized authenticated import before creating a batch', async () => {
    const { POST } = await loadRoute()
    const response = await POST(
      importRequest({ format: 'csv', payload: 'x'.repeat(2 * 1024 * 1024) }),
    )
    expect(response.status).toBe(413)
    expect(await response.json()).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' })
    expect(mockDb.insert).not.toHaveBeenCalled()
    expect(m.persistAtomicAudit).not.toHaveBeenCalled()
  })

  it('rejects more than 500 rows without any database writes', async () => {
    const { POST } = await loadRoute()
    const response = await POST(
      importRequest({
        format: 'json',
        payload: Array.from({ length: 501 }, () => ({
          title: 'Valid title',
          description: 'Valid description',
        })),
      }),
    )
    expect(response.status).toBe(400)
    expect(mockDb.insert).not.toHaveBeenCalled()
    expect(m.persistAtomicAudit).not.toHaveBeenCalled()
  })

  it('rejects an oversized CSV row count before any batch is created', async () => {
    const { POST } = await loadRoute()
    const csv = [
      'title,description',
      ...Array.from({ length: 501 }, (_, i) => `Title ${i},Description sufficient for import`),
    ].join('\n')
    const response = await POST(importRequest({ format: 'csv', payload: csv }))
    expect(response.status).toBe(400)
    expect(mockDb.insert).not.toHaveBeenCalled()
    expect(m.persistAtomicAudit).not.toHaveBeenCalled()
  })

  it('rejects unknown import sessions when importSessionId is supplied', async () => {
    const { POST } = await loadRoute()
    m.queueSelect([])

    const response = await POST(
      importRequest({
        format: 'json',
        payload: [
          {
            title: 'Valid grievance title',
            description: 'Long enough grievance description value for validation.',
          },
        ],
        importSessionId: SESSION_ID,
      }),
    )

    expect(response.status).toBe(404)
    await expect(response.json()).resolves.toMatchObject({ code: 'NOT_FOUND' })
    expect(m.persistAtomicAudit).not.toHaveBeenCalled()
  })

  it('imports rows and returns a partial summary (the stored status fits ingestion_batches.status, varchar(20)) when one row fails validation', async () => {
    const { POST } = await loadRoute()
    m.queueInsert([
      { id: 'batch-1' },
      { id: 'record-1' },
      { id: 'grievance-1', grievanceNumber: 'GRV-IMP-1', status: 'filed' },
      { id: 'record-2' },
    ])
    m.queueExecute([], [])

    const response = await POST(
      importRequest({
        format: 'json',
        payload: [
          validRow,
          {
            type: 'individual',
            title: 'Bad',
            description: 'too short',
            createOfficialCase: false,
          },
        ],
        sourceSystem: 'test-suite-import',
      }),
    )
    const payload = await response.json()

    expect(response.status).toBe(200)
    expect(payload.success).toBe(true)
    expect(payload.data).toMatchObject({
      importSessionId: 'batch-1',
      status: 'partial',
      importedRows: 1,
      failedRows: 1,
    })
    expect(m.persistAtomicAudit).toHaveBeenCalledWith(
      mockDb,
      expect.objectContaining({
        action: 'grievance.import_row',
        organizationId: TEST_ORG_ID,
        userId: TEST_USER_ID,
      }),
    )
    expect(m.persistAtomicAudit).toHaveBeenCalledWith(
      mockDb,
      expect.objectContaining({
        action: 'grievance.import_batch',
        resourceType: 'ingestion_batches',
        resourceId: 'batch-1',
        organizationId: TEST_ORG_ID,
        userId: TEST_USER_ID,
      }),
    )
    expect(m.trackPilotEvent).toHaveBeenCalled()
    expect(m.auditLog).not.toHaveBeenCalled()
  })

  it('commits each unit of work in its own organization transaction: the session, every row, and the closing of the session', async () => {
    const { POST } = await loadRoute()
    m.queueInsert([{ id: 'batch-1' }])
    const response = await POST(
      importRequest({
        format: 'json',
        payload: [validRow, { ...validRow, title: 'Second valid grievance title' }],
        sourceSystem: 'test-suite-import',
      }),
    )
    expect(response.status).toBe(200)
    // One for the session, one per row, one to close the session; each names the caller's own organization.
    expect(m.withRLSContext).toHaveBeenCalledTimes(1 + 2 + 1)
    for (const call of m.withRLSContext.mock.calls)
      expect(call[0]).toEqual({ organizationId: TEST_ORG_ID })
    // Telemetry for a row is recorded on that row's transaction, not on the ambient handle.
    for (const call of m.trackPilotEvent.mock.calls) expect(call[1]).toBe(mockDb)
  })

  it('closes the session as failed, keeps what was imported and fails the request when a row hits an unexpected fault', async () => {
    const { POST } = await loadRoute()
    m.queueInsert([{ id: 'batch-1' }])
    m.persistAtomicAudit.mockImplementation(async (_tx: unknown, entry: { action?: string }) => {
      if (entry.action === 'grievance.import_row') throw new Error('audit sink unavailable')
    })

    const response = await POST(
      importRequest({ format: 'json', payload: [validRow], sourceSystem: 'test-suite-import' }),
    )

    expect(response.status).toBe(500)
    expect(m.state.updates.at(-1)).toMatchObject({ status: 'failed' })
    expect(m.persistAtomicAudit).toHaveBeenCalledWith(
      mockDb,
      expect.objectContaining({ action: 'grievance.import_batch', resourceId: 'batch-1' }),
    )
  })

  it('does not report a completed import when the batch audit write fails', async () => {
    const { POST } = await loadRoute()
    m.queueInsert([
      { id: 'batch-1' },
      { id: 'record-1' },
      { id: 'grievance-1', grievanceNumber: 'GRV-IMP-1', status: 'filed' },
    ])
    m.queueExecute([])
    m.persistAtomicAudit.mockImplementation(async (_tx: unknown, entry: { action?: string }) => {
      if (entry.action === 'grievance.import_batch') throw new Error('audit failed')
    })

    const response = await POST(
      importRequest({ format: 'json', payload: [validRow], sourceSystem: 'test-suite-import' }),
    )

    expect(response.status).toBe(500)
  })

  it('lists recent sessions when GET has no importSessionId', async () => {
    const { GET } = await loadRoute()
    m.queueSelect([
      {
        id: 'batch-1',
        status: 'completed',
        totalRecords: 2,
        createdAt: new Date('2026-06-11T00:00:00.000Z'),
      },
    ])

    const response = await GET(new NextRequest('http://localhost/api/grievances/import'))
    const payload = await response.json()

    expect(response.status).toBe(200)
    expect(payload.success).toBe(true)
    expect(payload.data.sessions).toHaveLength(1)
  })

  it('refuses an importSessionId that is not a uuid instead of sending it to the database', async () => {
    const { GET } = await loadRoute()
    const response = await GET(
      new NextRequest('http://localhost/api/grievances/import?importSessionId=batch-1'),
    )
    expect(response.status).toBe(400)
    expect(mockDb.select).not.toHaveBeenCalled()
  })

  it('returns a specific session with records on GET importSessionId lookup', async () => {
    const { GET } = await loadRoute()
    m.queueSelect(
      [{ id: SESSION_ID, status: 'completed_with_errors', organizationId: TEST_ORG_ID }],
      [{ id: 'record-1', status: 'succeeded', recordIndex: 0 }],
    )

    const response = await GET(
      new NextRequest(`http://localhost/api/grievances/import?importSessionId=${SESSION_ID}`),
    )
    const payload = await response.json()

    expect(response.status).toBe(200)
    expect(payload.success).toBe(true)
    expect(payload.data.session).toMatchObject({ id: SESSION_ID })
    expect(payload.data.records).toHaveLength(1)
  })

  it('answers 404 for a session of another organization', async () => {
    const { GET } = await loadRoute()
    m.queueSelect([])
    const response = await GET(
      new NextRequest(`http://localhost/api/grievances/import?importSessionId=${SESSION_ID}`),
    )
    expect(response.status).toBe(404)
  })

  describe('what it will not guess (UEQ-MIG-01, MIG-03, MIG-06)', () => {
    const MEMBER = '33333333-3333-4333-8333-333333333333'
    const written = () =>
      mockDb.insert.mock.results
        .flatMap((result) => result.value.values.mock.calls.map((args: unknown[]) => args[0] as Record<string, unknown>))
        .filter((values) => 'grievanceNumber' in values)
    const importOne = async (row: Record<string, unknown>) => {
      const { POST } = await loadRoute()
      const response = await POST(importRequest({ format: 'json', payload: [row], sourceSystem: 'test-suite-import' }))
      return { status: response.status, body: await response.json() }
    }

    it('keeps the date the case was filed, not the day of the import', async () => {
      await importOne({ ...validRow, memberId: MEMBER })
      expect(written()).toEqual([
        expect.objectContaining({ filedDate: new Date('2019-04-02T12:00:00.000Z'), grievantId: MEMBER, representedMemberUserId: 'account-1' }),
      ])
      expect(resolveMember).toHaveBeenCalledWith(expect.anything(), TEST_ORG_ID, MEMBER)
    })

    it.each([
      ['an official case with no filed date', { filedDate: undefined }, /filedDate: an official case needs the date it was filed/],
      ['a filed date that does not exist', { filedDate: '2019-02-30' }, /filedDate/],
      ['a filed date in the future', { filedDate: '2999-01-01' }, /filedDate: is in the future/],
      ['a filed date before the incident', { incidentDate: '2019-05-01' }, /filedDate: is before the incident date/],
      ['a type it does not know', { type: 'mobbing' }, /type/],
      ['a named grievant with no member record', { grievantEmail: 'someone@example.invalid' }, /memberId: an official case for a named person needs their member record/],
      ['a filed date on something that is not an official case', { createOfficialCase: false }, /filedDate: only an official case has a filed date/],
      ['an answer that is neither yes nor no', { createOfficialCase: 'maybe' }, /createOfficialCase/],
    ])('refuses %s and writes no case', async (_label, over, reason) => {
      const { body } = await importOne({ ...validRow, ...over })
      expect(body.data).toMatchObject({ importedRows: 0, failedRows: 1 })
      expect(body.data.failed[0].reason).toMatch(reason)
      expect(written()).toEqual([])
    })

    it('refuses a member who is not an active member of the organization, and writes no case', async () => {
      resolveMember.mockResolvedValue(null)
      const { body } = await importOne({ ...validRow, memberId: MEMBER })
      expect(body.data.failed).toEqual([{ rowIndex: 0, reason: 'memberId: is not an active member of this organization' }])
      expect(written()).toEqual([])
    })

    it.each([
      ['json', { format: 'json', payload: [{ ...validRow, arbitrator: 'x', decision_date: '2020-01-01' }] }],
      ['csv', { format: 'csv', payload: 'title,description,arbitrator,decision_date\nValid title,Valid description here,x,2020-01-01' }],
    ])('names the columns it does not know and imports nothing (%s)', async (_format, body) => {
      const { POST } = await loadRoute()
      const response = await POST(importRequest(body))
      expect(response.status).toBe(400)
      expect(JSON.stringify(await response.json())).toMatch(/arbitrator, decision_date/)
      expect(mockDb.insert).not.toHaveBeenCalled()
      expect(m.withRLSContext).not.toHaveBeenCalled()
    })

    it('reads yes and no from a spreadsheet', async () => {
      const { POST } = await loadRoute()
      await POST(importRequest({ format: 'csv', payload: 'title,description,filed_date,create_official_case\nValid title,Valid description here,2019-04-02,Yes' }))
      expect(written()).toEqual([expect.objectContaining({ status: 'filed', filedDate: new Date('2019-04-02T12:00:00.000Z') })])
    })
  })
})
