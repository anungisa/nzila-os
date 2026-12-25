/**
 * The batch ingestion on real PostgreSQL, as the tenant runtime role (UE-CONV-H-014).
 *
 * lib/ingestion/batch-ingest.ts and post-import-verification.ts (POST /api/admin/ingest) were written against columns the database never had (a case's external id,
 * its source system, its import batch; a document's source, external id and case) and cast to enum types that are plain varchar, so every record failed on its first
 * statement and nothing noticed: the unit tests mock db.execute. The mismatch census (scripts/runtime/mismatch-census.ts) found it. Platform 0077 adds the columns;
 * this runs the real import over the real tables, inside a tenant transaction as union_eyes_runtime under FORCE row-level security, as the route does. What it holds:
 *   - an import writes the case, its timeline and its documents; a document is the canonical set (a documents row, its first version when it has a file, and the
 *     document_links row that makes it the case's), and every row names its source system, its batch and when it was imported;
 *   - an import is idempotent: the same records again change the same rows (one case per organization, source system and external id; one document likewise, also
 *     when the source gave it no id) and add no copy;
 *   - the same external id from another source system, or from another organization, is another case, and one organization never sees the other's;
 *   - a record that fails leaves nothing behind and the records after it still import (each record runs in a savepoint: one failed statement would otherwise abort
 *     the whole tenant transaction);
 *   - the post-import verification counts the batch, and fails it for a document no case owns, a partial outcome, or a batch outside the organization's scope;
 *   - a re-import never overwrites a case changed in the platform after its last import, nor takes over a platform case with the same key: the record fails with a conflict;
 *   - a record without its historical filed date, with an undated timeline event, or with an unknown procedural stage is refused before anything is written;
 *   - the database refuses what the writer relies on being true: an external id with no source system, a second case with the same key.
 *
 * Skipped unless UE_AUTHORITY_COMBINED_URL points at an ADMIN connection to a disposable, fully bootstrapped database.
 */
import { createHash, randomUUID } from 'node:crypto'
import pg from 'pg'
import postgres from 'postgres'
import { drizzle } from 'drizzle-orm/postgres-js'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { serializeRawDates } from '@/db/driver-dates'
import { installNativeBusinessContext, withNativeCanonicalActor } from '../../scripts/runtime/native-canonical-fixture'
import { seedDeclaredCanonicalActor } from './native-declared-actor'
import type { RLSTx } from '@/lib/db/with-rls-context'
import type { IntakeStorage } from '@/lib/documents/intake-lifecycle'
import { documentVersions } from '@/db/schema/documents-schema'
import { persistAtomicAudit } from '@/lib/audit/atomic-audit'

const URL = process.env.UE_AUTHORITY_COMBINED_URL
// The platform PII encryption service runs for real with a deterministic local test key (deployed runtimes require Key Vault).
vi.hoisted(() => { process.env.TEST_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64') })
const state = vi.hoisted(() => ({ tx: null as unknown,
  run: null as null | ((organizationId: string, work: (tx: unknown) => Promise<unknown>) => Promise<unknown>),
  blobs: new Map<string, Buffer>(), scan: vi.fn(),
}))

// The ingestion modules use the ambient `db`: inside a tenant request that is the request's own transaction, which is what this binds it to.
vi.mock('@/db/db', () => ({
  db: new Proxy(
    {},
    {
      get: (_target, property) => {
        const bound = state.tx as Record<PropertyKey, unknown> | null
        if (!bound) throw new Error('no tenant transaction is bound')
        const value = bound[property]
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(bound) : value
      },
    },
  ),
}))
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))
// Database-scope admission proof: transaction binding remains the real canonical actor;
// scanner and object storage are controlled ports. Real ClamAV and route/case decisions have separate qualification.
vi.mock('@/lib/db/with-rls-context', () => ({ withRLSContext: async (
  context: { organizationId: string }, work: (tx: unknown) => Promise<unknown>,
) => {
  if (!state.run) throw new Error('No native transaction runner')
  return state.run(context.organizationId, work)
} }))
vi.mock('@/lib/security/clamav', () => ({ scanBufferWithClamAV: state.scan }))


const ingest = URL ? await import('@/lib/ingestion/batch-ingest') : null
const verification = URL ? await import('@/lib/ingestion/post-import-verification') : null
const manifests = URL ? await import('@/lib/ingestion/source-manifest') : null
const evidence = URL ? await import('@/lib/ingestion/document-evidence') : null
const identity = URL ? await import('@/lib/ingestion/person-identity') : null
const intakeLifecycle = URL ? await import('@/lib/documents/intake-lifecycle') : null
const admission = URL ? await import('@/lib/ingestion/document-admission') : null
const reconciliation = URL ? await import('@/lib/ingestion/reconciliation') : null
const storage: IntakeStorage = {
  put: async (key, bytes) => { if (state.blobs.has(key)) throw new Error('Immutable object key exists'); state.blobs.set(key, Buffer.from(bytes)) },
  read: async (key, max) => { const bytes = state.blobs.get(key); if (!bytes || bytes.length > max) throw new Error('Bounded storage read refused'); return Buffer.from(bytes) },
  remove: async key => { state.blobs.delete(key) },
}

const SOURCE = 'legacy-case-system'
const IMPORTER = 'importer-1'

function codeOf(error: unknown): string | undefined {
  let current = error as { code?: unknown; cause?: unknown } | undefined
  for (let depth = 0; current && depth < 5; depth += 1) {
    if (typeof current.code === 'string' && /^[0-9A-Z]{5}$/.test(current.code)) return current.code
    current = current.cause as typeof current
  }
  return undefined
}

describe.skipIf(!URL)('the batch ingestion over the real grievance, document and timeline tables', () => {
  const sfx = randomUUID().slice(0, 8)
  const ORG = randomUUID()
  const OTHER = randomUUID()
  let admin: pg.Client
  let client: ReturnType<typeof postgres>
  let run: <T>(organizationId: string, work: () => Promise<T>) => Promise<T>
  let runAs: <T>(userId: string, organizationId: string, work: () => Promise<T>) => Promise<T>

  const record = (organizationId: string, externalId: string, extra: Record<string, unknown> = {}) => ({
    external_case_id: externalId,
    type: 'contract',
    status: 'filed',
    title: `Case ${externalId}`,
    description: `Description of case ${externalId}`,
    organization_id: organizationId,
    grievant_name: 'Pat Member',
    filed_date: '2026-01-10',
    ...extra,
  })
  type Extra = { dryRun?: boolean; sourceManifestId?: string; valueMapping?: { priority?: Record<string, string>; step?: Record<string, string> } }
  const options = (organizationId: string, sourceSystem = SOURCE, extra: Extra = {}) => ({ organizationId, sourceSystem, createdBy: IMPORTER, continueOnError: true, ...extra })
  const importAs = (organizationId: string, records: Array<ReturnType<typeof record>>, sourceSystem = SOURCE, extra: Extra = {}) =>
    run(organizationId, () => ingest!.ingestGrievanceBatch(records as never, options(organizationId, sourceSystem, extra)))
  const sha = (text: string) => createHash('sha256').update(text).digest('hex')
  const rows = async (query: string, params: unknown[] = []) => (await admin.query(query, params)).rows

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: URL })
    await admin.connect()
    client = postgres(URL!, { max: 4, onnotice: () => undefined })
    const db = drizzle(client)
    serializeRawDates(client)
    // The importer is a live administrator of each organization, and the import runs in the importer's own verified business session,
    // as the route's tenant transaction does (canonical V2: ue_v2_verified_business_session).
    runAs = (userId, organizationId, work) =>
      withNativeCanonicalActor(userId, organizationId, (binding) => db.transaction(async (tx) => {
        await tx.execute(sql.raw('SET LOCAL ROLE union_eyes_runtime'))
        await tx.execute(sql`SELECT set_config('app.current_org_id', ${organizationId}, true), set_config('app.current_user_id', ${userId}, true)`)
        await installNativeBusinessContext((statement) => tx.execute(statement), binding)
        state.tx = tx
        try {
          return await work()
        } finally {
          state.tx = null
        }
      }))
    run = (organizationId, work) => runAs(IMPORTER, organizationId, work)
    state.run = (organizationId, work) => run(organizationId, () => work(state.tx))
    state.scan.mockResolvedValue({ status: 'clean', engine: 'clamav', scannedAt: '2026-11-29T20:00:00.000Z' })
    for (const [id, name] of [
      [ORG, 'Ingest Fixture Local'],
      [OTHER, 'Another Local'],
    ]) {
      await admin.query(
        `INSERT INTO organizations (id, name, slug, organization_type, hierarchy_path, hierarchy_level, sectors, clc_affiliated, member_count, active_member_count, settings, features_enabled, status, created_at, updated_at, remittance_day)
         VALUES ($1,$2,$3,'local','{}',0,'{}',false,0,0,'{}','{}','active',now(),now(),1)`,
        [id, name, `ing-${sfx}-${id.slice(0, 6)}`],
      )
      await seedDeclaredCanonicalActor(admin, IMPORTER, id, 'admin')
    }
  }, 120_000)

  afterAll(async () => {
    await client?.end({ timeout: 5 }).catch(() => undefined)
    await admin?.end().catch(() => undefined)
  })

  let firstBatch: string

  it('imports a case with its timeline and documents, and every row names where it came from', async () => {
    const result = await importAs(ORG, [
      record(ORG, 'C-1', {
        timeline: [{ date: '2026-01-11', action: 'acknowledged', actor: 'Steward', notes: 'Acknowledged by the steward' }],
        documents: [
          { external_id: 'D-1', name: 'Grievance form.pdf', file_type: 'pdf', file_url: 'https://files.example.test/form.pdf' },
          { name: 'Phone note', file_type: 'note' },
        ],
      }),
      record(ORG, 'C-2'),
    ])
    expect(result).toMatchObject({ status: 'completed', totalRecords: 2, succeeded: 2, failed: 0 })
    firstBatch = result.batchId
    expect(firstBatch).toMatch(/^[0-9a-f-]{36}$/)

    const cases = await rows(`SELECT id::text id, external_case_id, source_system, import_batch_id::text batch, length(import_fingerprint) fingerprint, imported_at IS NOT NULL imported, type, status, grievance_number, grievant_name FROM grievances WHERE organization_id = $1 ORDER BY external_case_id`, [ORG])
    expect(cases).toHaveLength(2)
    expect(cases[0]).toMatchObject({ external_case_id: 'C-1', source_system: SOURCE, batch: firstBatch, fingerprint: 64, imported: true, type: 'contract', status: 'filed', grievant_name: 'Pat Member' })
    expect(cases[0].grievance_number).toMatch(/^IMP-[0-9a-f]{10}-C-1$/)

    const events = await rows(`SELECT event_type, count(*)::int n FROM grievance_timeline_events WHERE organization_id = $1 AND import_batch_id = $2 GROUP BY event_type ORDER BY event_type`, [ORG, firstBatch])
    // Only the source's own history: the import writes no synthetic event into it (MIG-03).
    expect(events).toEqual([{ event_type: 'acknowledged', n: 1 }])

    const docs = await rows(`SELECT id::text id, name, file_type, document_type, source_system, external_document_id, import_batch_id::text batch, imported_at IS NOT NULL imported, uploaded_by, privacy_label FROM documents WHERE organization_id = $1 AND import_batch_id = $2 ORDER BY name`, [ORG, firstBatch])
    expect(docs.map((d) => d.name)).toEqual(['Grievance form.pdf', 'Phone note'])
    expect(docs[0]).toMatchObject({ source_system: SOURCE, external_document_id: 'D-1', batch: firstBatch, imported: true, uploaded_by: IMPORTER, privacy_label: 'team_confidential', file_type: 'pdf' })
    expect(docs[1].external_document_id).toMatch(/^derived:[0-9a-f]{32}$/)

    const versions = await rows(`SELECT document_id::text document_id, version_no, storage_key, content_hash FROM document_versions WHERE organization_id = $1 AND document_id = ANY($2::uuid[])`, [ORG, docs.map((d) => d.id)])
    expect(versions).toEqual([{ document_id: docs[0].id, version_no: 1, storage_key: 'https://files.example.test/form.pdf', content_hash: `unverified:${docs[0].id}` }])

    const links = await rows(`SELECT document_id::text document_id, linked_entity_type, linked_entity_id::text linked_entity_id, linked_by FROM document_links WHERE organization_id = $1 AND document_id = ANY($2::uuid[]) ORDER BY document_id`, [ORG, docs.map((d) => d.id)])
    expect(links).toHaveLength(2)
    for (const link of links) expect(link).toMatchObject({ linked_entity_type: 'grievance', linked_entity_id: cases[0].id, linked_by: IMPORTER })

    const tracked = await rows(`SELECT r.external_id, r.status, r.entity_id::text entity_id FROM ingestion_records r WHERE r.batch_id = $1 ORDER BY r.record_index`, [firstBatch])
    expect(tracked).toEqual([
      { external_id: 'C-1', status: 'succeeded', entity_id: cases[0].id },
      { external_id: 'C-2', status: 'succeeded', entity_id: cases[1].id },
    ])
    expect((await rows(`SELECT status, succeeded, failed FROM ingestion_batches WHERE id = $1`, [firstBatch]))[0]).toEqual({ status: 'completed', succeeded: 2, failed: 0 })
  })

  it('verifies the batch it wrote, as the same runtime role, and does not pass it without a source manifest or verified document content', async () => {
    const verified = await run(ORG, () => verification!.verifyImportBatch(firstBatch))
    expect(verified.passed).toBe(false)
    expect(verified.checks.map((c) => c.check)).toEqual(['source_manifest_missing', 'document_content_unverified'])
    expect(verified.summary).toEqual({
      grievancesImported: 2, timelineEventsCreated: 1, documentsLinked: 2, orphanDocuments: 0, stuckRecords: 0,
      documentsContentVerified: 0, documentsReferenceOnly: 2, quarantinedRecords: 0, sourceManifestId: null, predecessorBatchId: null, successorBatchId: null,
      reconciliation: { open: 0, decided: 0, resolved: 0 }, historicalArtefacts: 0,
    })
  })

  it('keeps the raw source values, their mapping and the import observation apart from the case history (MIG-02, MIG-03)', async () => {
    const provenance = await rows(`SELECT p.external_case_id, p.source_status_raw, p.source_priority_raw, p.source_step_raw, p.mapped_status, p.mapped_priority, p.mapped_step,
        p.observed_at = g.imported_at observed_at_import, length(p.record_fingerprint) fp, p.record_fingerprint = g.import_fingerprint same_fp
      FROM ue_ingestion_record_provenance p JOIN grievances g ON g.id = p.grievance_id WHERE p.batch_id = $1 ORDER BY 1`, [firstBatch])
    expect(provenance).toEqual([
      { external_case_id: 'C-1', source_status_raw: 'filed', source_priority_raw: null, source_step_raw: null, mapped_status: 'filed', mapped_priority: 'medium', mapped_step: null, observed_at_import: true, fp: 64, same_fp: true },
      { external_case_id: 'C-2', source_status_raw: 'filed', source_priority_raw: null, source_step_raw: null, mapped_status: 'filed', mapped_priority: 'medium', mapped_step: null, observed_at_import: true, fp: 64, same_fp: true },
    ])
    expect((await rows(`SELECT count(*)::int n FROM grievance_timeline_events WHERE organization_id = $1 AND event_type = 'imported'`, [ORG]))[0].n).toBe(0)
    // An unknown priority is refused before anything is written; an explicitly mapped one is stored with its raw value.
    expect(await importAs(ORG, [record(ORG, 'M-0', { priority: 'P1' })])).toMatchObject({ status: 'failed', batchId: '' })
    const mapped = await importAs(ORG, [record(ORG, 'M-1', { priority: 'P1', step: 'stage-two' })], SOURCE, { valueMapping: { priority: { P1: 'urgent' }, step: { 'stage-two': 'step_2' } } })
    expect(mapped).toMatchObject({ status: 'completed', succeeded: 1 })
    expect((await rows(`SELECT g.priority, g.step, p.source_priority_raw, p.source_step_raw FROM grievances g JOIN ue_ingestion_record_provenance p ON p.grievance_id = g.id WHERE g.organization_id = $1 AND g.external_case_id = 'M-1'`, [ORG]))[0])
      .toEqual({ priority: 'urgent', step: 'step_2', source_priority_raw: 'P1', source_step_raw: 'stage-two' })
    expect((await rows(`SELECT mapping_digest <> (SELECT mapping_digest FROM ue_ingestion_batch_manifests WHERE batch_id = $2) differs FROM ue_ingestion_batch_manifests WHERE batch_id = $1`, [mapped.batchId, firstBatch]))[0].differs).toBe(true)
    await expect(admin.query(`UPDATE ue_ingestion_record_provenance SET source_status_raw = 'x' WHERE batch_id = $1`, [firstBatch])).rejects.toThrow(/UE_INGESTION_RECORD_IMMUTABLE/)
  })

  it('is idempotent: the same records again change the same rows and add no copy', async () => {
    const before = await rows(`SELECT id::text id, grievance_number FROM grievances WHERE organization_id = $1 ORDER BY external_case_id`, [ORG])
    const documentsBefore = await rows(`SELECT id::text id FROM documents WHERE organization_id = $1 ORDER BY id`, [ORG])
    const corrected = (status: string) => record(ORG, 'C-1', {
      title: 'Case C-1, corrected',
      status,
      timeline: [{ date: '2026-01-11', action: 'acknowledged', actor: 'Steward', notes: 'Acknowledged by the steward' }],
      documents: [
        { external_id: 'D-1', name: 'Grievance form (signed).pdf', file_type: 'pdf', file_url: 'https://files.example.test/form.pdf' },
        { name: 'Phone note', file_type: 'note' },
      ],
    })

    // An import is not a case handler: canonical V2 lets only an actor with case:transition authority over the case change its status
    // (ue_guard_case_closure_write, CASE_TRANSITION_AUTHORITY_REQUIRED). A re-import that would move an existing case's status fails that
    // record and leaves nothing of it; the record after it still imports.
    const moved = await importAs(ORG, [corrected('investigating'), record(ORG, 'C-2')])
    expect(moved).toMatchObject({ status: 'partial', succeeded: 1, failed: 1 })
    expect(moved.errors.map((e) => e.externalId)).toEqual(['C-1'])
    const untouched = await rows(`SELECT id::text id, grievance_number, title, status, import_batch_id::text batch FROM grievances WHERE organization_id = $1 AND external_case_id = 'C-1'`, [ORG])
    expect(untouched).toEqual([{ id: before[0].id, grievance_number: before[0].grievance_number, title: 'Case C-1', status: 'filed', batch: firstBatch }])
    expect((await rows(`SELECT name FROM documents WHERE organization_id = $1 AND external_document_id = 'D-1'`, [ORG]))[0].name).toBe('Grievance form.pdf')

    const second = await importAs(ORG, [corrected('filed'), record(ORG, 'C-2')])
    expect(second).toMatchObject({ status: 'completed', succeeded: 2, failed: 0 })
    expect(second.batchId).not.toBe(firstBatch)

    const after = await rows(`SELECT id::text id, grievance_number, title, status, import_batch_id::text batch FROM grievances WHERE organization_id = $1 ORDER BY external_case_id`, [ORG])
    expect(after.map((r) => ({ id: r.id, grievance_number: r.grievance_number }))).toEqual(before)
    expect(after[0]).toMatchObject({ title: 'Case C-1, corrected', status: 'filed', batch: second.batchId })
    expect(await rows(`SELECT id::text id FROM documents WHERE organization_id = $1 ORDER BY id`, [ORG])).toEqual(documentsBefore)
    expect((await rows(`SELECT name FROM documents WHERE organization_id = $1 AND external_document_id = 'D-1'`, [ORG]))[0].name).toBe('Grievance form (signed).pdf')
    expect((await rows(`SELECT count(*)::int n FROM document_versions WHERE organization_id = $1`, [ORG]))[0].n).toBe(1)
    expect((await rows(`SELECT count(*)::int n FROM document_links WHERE organization_id = $1`, [ORG]))[0].n).toBe(2)
    // The acknowledged event is unchanged, so it is not copied.
    expect(await rows(`SELECT event_type, count(*)::int n FROM grievance_timeline_events WHERE grievance_id = $1 GROUP BY event_type ORDER BY event_type`, [before[0].id])).toEqual([
      { event_type: 'acknowledged', n: 1 },
    ])
    // Each batch is the successor of the one before it from this source: one chain, sealed and immutable (MIG-11).
    const chain = await rows(`SELECT batch_id::text batch, predecessor_batch_id::text predecessor, outcome, sealed_at IS NOT NULL sealed FROM ue_ingestion_batch_manifests WHERE batch_id = ANY($1::uuid[])`, [[moved.batchId, second.batchId]])
    expect(chain).toEqual(expect.arrayContaining([
      expect.objectContaining({ batch: second.batchId, predecessor: moved.batchId, outcome: 'completed', sealed: true }),
      expect.objectContaining({ batch: moved.batchId, outcome: 'partial', sealed: true }),
    ]))
    await expect(admin.query(`UPDATE ue_ingestion_batch_manifests SET outcome = 'completed' WHERE batch_id = $1`, [moved.batchId])).rejects.toThrow(/UE_INGESTION_BATCH_MANIFEST_IMMUTABLE/)
    await expect(admin.query(`DELETE FROM ue_ingestion_batch_manifests WHERE batch_id = $1`, [moved.batchId])).rejects.toThrow(/UE_INGESTION_BATCH_MANIFEST_RETAINED/)
    // A second successor of the same batch (a fork) is refused by the database.
    const forkBatch = (await admin.query(`INSERT INTO ingestion_batches (organization_id, source_system, status) VALUES ($1, $2, 'processing') RETURNING id::text`, [ORG, SOURCE])).rows[0].id
    await expect(admin.query(`INSERT INTO ue_ingestion_batch_manifests (batch_id, organization_id, source_system, predecessor_batch_id, record_count, record_digest, mapping_digest)
      VALUES ($1, $2, $3, $4, 0, $5, $5)`, [forkBatch, ORG, SOURCE, moved.batchId, sha('x')])).rejects.toSatisfy((error) => codeOf(error) === '23505')
  })

  it('treats the same external id from another source system, or another organization, as another case', async () => {
    const elsewhere = await importAs(ORG, [record(ORG, 'C-1')], 'second-system')
    expect(elsewhere).toMatchObject({ status: 'completed', succeeded: 1 })
    const mine = await rows(`SELECT source_system, grievance_number FROM grievances WHERE organization_id = $1 AND external_case_id = 'C-1' ORDER BY source_system`, [ORG])
    expect(mine.map((r) => r.source_system)).toEqual([SOURCE, 'second-system'])
    expect(new Set(mine.map((r) => r.grievance_number)).size).toBe(2)

    const theirs = await importAs(OTHER, [record(OTHER, 'C-1')])
    expect(theirs).toMatchObject({ status: 'completed', succeeded: 1 })
    expect((await rows(`SELECT count(*)::int n FROM grievances WHERE organization_id = $1`, [OTHER]))[0].n).toBe(1)
    // Row-level security: each organization's own session reads only its own cases.
    const seenByOther = await run(OTHER, async () => Array.from(await (state.tx as { execute: (q: unknown) => Promise<Iterable<{ organization_id: string }>> }).execute(sql`SELECT organization_id::text FROM grievances WHERE external_case_id = 'C-1'`)))
    expect(seenByOther.map((r) => r.organization_id)).toEqual([OTHER])
    const seenByOrg = await run(ORG, async () => Array.from(await (state.tx as { execute: (q: unknown) => Promise<Iterable<{ organization_id: string }>> }).execute(sql`SELECT organization_id::text FROM grievances WHERE external_case_id = 'C-1'`)))
    expect(seenByOrg.map((r) => r.organization_id).sort()).toEqual([ORG, ORG])
  })

  it('fails a record that names another organization, and imports the rest', async () => {
    const result = await importAs(ORG, [record(OTHER, 'X-1'), record(ORG, 'X-2')])
    expect(result).toMatchObject({ status: 'partial', succeeded: 1, failed: 1 })
    expect(result.errors[0]).toMatchObject({ externalId: 'X-1' })
    expect(result.errors[0].error).toMatch(/Organization mismatch/)
    expect((await rows(`SELECT count(*)::int n FROM grievances WHERE external_case_id = 'X-1'`))[0].n).toBe(0)
  })

  it('leaves nothing of a record that fails, and the records after it still import', async () => {
    // A case number from the source that another case already holds: the database refuses the second one (grievance_number is unique across organizations).
    const held = (await rows(`SELECT grievance_number FROM grievances WHERE organization_id = $1 AND external_case_id = 'C-2'`, [ORG]))[0].grievance_number as string
    const result = await importAs(ORG, [
      record(ORG, 'Y-1'),
      record(ORG, 'Y-2', { grievance_number: held, documents: [{ name: 'Left behind?', file_type: 'pdf', file_url: 'https://files.example.test/y2.pdf' }] }),
      record(ORG, 'Y-3'),
    ])
    expect(result).toMatchObject({ status: 'partial', totalRecords: 3, succeeded: 2, failed: 1 })
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0]).toMatchObject({ externalId: 'Y-2' })
    expect(result.errors[0].error).toMatch(/grievance_number|duplicate key/)
    expect((await rows(`SELECT external_case_id FROM grievances WHERE organization_id = $1 AND external_case_id LIKE 'Y-%' ORDER BY 1`, [ORG])).map((r) => r.external_case_id)).toEqual(['Y-1', 'Y-3'])
    expect((await rows(`SELECT count(*)::int n FROM documents WHERE organization_id = $1 AND name = 'Left behind?'`, [ORG]))[0].n).toBe(0)
    expect((await rows(`SELECT external_id, status FROM ingestion_records WHERE batch_id = $1 ORDER BY record_index`, [result.batchId]))).toEqual([
      { external_id: 'Y-1', status: 'succeeded' },
      { external_id: 'Y-2', status: 'failed' },
      { external_id: 'Y-3', status: 'succeeded' },
    ])
  })

  it('rejects a status a grievance cannot hold before it writes anything', async () => {
    const result = await importAs(ORG, [record(ORG, 'Z-1', { status: 'pending_documentation' })])
    expect(result).toMatchObject({ status: 'failed', succeeded: 0, batchId: '' })
    expect(result.errors[0].error).toMatch(/20 characters/)
    expect((await rows(`SELECT count(*)::int n FROM grievances WHERE external_case_id = 'Z-1'`))[0].n).toBe(0)
  })

  it('finds a document that no case owns', async () => {
    const orphan = (await rows(`SELECT d.id::text id FROM documents d WHERE d.organization_id = $1 AND d.external_document_id = 'D-1'`, [ORG]))[0].id as string
    await admin.query(`DELETE FROM document_links WHERE document_id = $1`, [orphan])
    const latest = (await rows(`SELECT import_batch_id::text batch FROM documents WHERE id = $1`, [orphan]))[0].batch as string
    const verified = await run(ORG, () => verification!.verifyImportBatch(latest))
    // An orphan document blocks: the batch does not pass verification.
    expect(verified.passed).toBe(false)
    expect(verified.checks).toEqual(expect.arrayContaining([expect.objectContaining({ check: 'orphan_documents', severity: 'error', count: 1 })]))
    expect(verified.summary.orphanDocuments).toBe(1)
  })

  it('does not overwrite a case changed in the platform after its last import: the record fails with a conflict and the change stays', async () => {
    const first = await importAs(ORG, [record(ORG, 'E-1')])
    expect(first).toMatchObject({ status: 'completed', succeeded: 1 })
    const stamped = (await rows(`SELECT updated_at = imported_at same FROM grievances WHERE organization_id = $1 AND external_case_id = 'E-1'`, [ORG]))[0]
    expect(stamped.same).toBe(true)

    // A platform write after the import (a handler's correction) moves updated_at past imported_at.
    await admin.query(`UPDATE grievances SET title = 'Corrected by the handler', updated_at = imported_at + interval '1 minute' WHERE organization_id = $1 AND external_case_id = 'E-1'`, [ORG])

    const again = await importAs(ORG, [record(ORG, 'E-1', { title: 'Source title' }), record(ORG, 'E-2')])
    expect(again).toMatchObject({ status: 'partial', succeeded: 1, failed: 1 })
    expect(again.errors[0]).toMatchObject({ externalId: 'E-1' })
    expect(again.errors[0].error).toMatch(/changed after its last import/)
    const kept = await rows(`SELECT title, import_batch_id::text batch FROM grievances WHERE organization_id = $1 AND external_case_id = 'E-1'`, [ORG])
    expect(kept).toEqual([{ title: 'Corrected by the handler', batch: first.batchId }])
    expect((await rows(`SELECT count(*)::int n FROM grievance_timeline_events WHERE import_batch_id = $1 AND grievance_id = (SELECT id FROM grievances WHERE organization_id = $2 AND external_case_id = 'E-1')`, [again.batchId, ORG]))[0].n).toBe(0)

    // The partial batch does not pass verification.
    const verified = await run(ORG, () => verification!.verifyImportBatch(again.batchId))
    expect(verified.passed).toBe(false)
    expect(verified.checks.map((c) => c.check)).toContain('batch_incomplete')
  })

  it('a case created in the platform with the same external key is never taken over by an import', async () => {
    await admin.query(
      `INSERT INTO grievances (id, created_at, updated_at, grievance_number, description, organization_id, title, type, status, priority, has_legal_implications, is_arbitration_eligible, is_confidential, is_group_grievance, external_case_id, source_system)
       VALUES (gen_random_uuid(), now(), now(), $1, 'd', $2, 'Platform case', 'individual', 'filed', 'medium', false, false, false, false, 'P-1', $3)`,
      [`KEY-${randomUUID().slice(0, 8)}`, ORG, SOURCE],
    )
    const result = await importAs(ORG, [record(ORG, 'P-1')])
    expect(result).toMatchObject({ status: 'failed', succeeded: 0, failed: 1 })
    expect(result.errors[0].error).toMatch(/changed after its last import/)
    expect((await rows(`SELECT title, import_batch_id FROM grievances WHERE organization_id = $1 AND external_case_id = 'P-1'`, [ORG]))).toEqual([{ title: 'Platform case', import_batch_id: null }])
  })

  it('refuses a record without a historical filed date, or with an undated or unknown-stage history, before it writes anything', async () => {
    for (const bad of [
      record(ORG, 'H-1', { filed_date: undefined }),
      record(ORG, 'H-2', { timeline: [{ date: '', action: 'acknowledged', actor: 'Steward' }] }),
      record(ORG, 'H-3', { step: 'second_level_hearing' }),
    ]) {
      const result = await importAs(ORG, [bad])
      expect(result).toMatchObject({ status: 'failed', succeeded: 0, batchId: '' })
    }
    expect((await rows(`SELECT count(*)::int n FROM grievances WHERE organization_id = $1 AND external_case_id LIKE 'H-%'`, [ORG]))[0].n).toBe(0)
  })

  it('verification fails for a batch the organization cannot see (another organization\'s, or none)', async () => {
    const theirs = (await rows(`SELECT id::text id FROM ingestion_batches WHERE organization_id = $1 LIMIT 1`, [OTHER]))[0].id as string
    for (const batchId of [theirs, randomUUID()]) {
      const verified = await run(ORG, () => verification!.verifyImportBatch(batchId))
      expect(verified.passed).toBe(false)
      expect(verified.checks.map((c) => c.check)).toContain('batch_not_found')
      expect(verified.summary.grievancesImported).toBe(0)
    }
  })

  it('the database refuses an external id with no source system, and a second case with the same key', async () => {
    const insert = (columns: string, values: unknown[]) =>
      admin.query(
        `INSERT INTO grievances (id, created_at, updated_at, grievance_number, description, organization_id, title, type, status, priority, has_legal_implications, is_arbitration_eligible, is_confidential, is_group_grievance, ${columns})
         VALUES (gen_random_uuid(), now(), now(), $1, 'd', $2, 't', 'individual', 'filed', 'medium', false, false, false, false, ${values.map((_, i) => `$${i + 3}`).join(', ')})`,
        [`KEY-${randomUUID().slice(0, 8)}`, ORG, ...values],
      )
    await expect(insert('external_case_id', ['NO-SOURCE'])).rejects.toSatisfy((error) => codeOf(error) === '23514')
    await expect(insert('external_case_id, source_system', ['C-2', SOURCE])).rejects.toSatisfy((error) => codeOf(error) === '23505')
    await expect(
      admin.query(
        `INSERT INTO documents (organization_id, name, file_url, file_type, uploaded_by, external_document_id) VALUES ($1, 'n', 'u', 'pdf', 'u', 'NO-SOURCE')`,
        [ORG],
      ),
    ).rejects.toSatisfy((error) => codeOf(error) === '23514')
    await expect(
      admin.query(
        `INSERT INTO documents (organization_id, name, file_url, file_type, uploaded_by, source_system, external_document_id) VALUES ($1, 'n', 'u', 'pdf', 'u', $2, 'D-1')`,
        [ORG, SOURCE],
      ),
    ).rejects.toSatisfy((error) => codeOf(error) === '23505')
  })

  it('does not overwrite a document changed in the platform, or swap the content a source declared for it (MIG-04, MIG-05)', async () => {
    const doc = { external_id: 'DD-1', name: 'Original.pdf', file_type: 'pdf', file_url: 'https://files.example.test/dd1.pdf', sha256: sha('dd1') }
    expect(await importAs(ORG, [record(ORG, 'DOC-1', { documents: [doc] })])).toMatchObject({ status: 'completed' })
    expect((await rows(`SELECT updated_at = imported_at same FROM documents WHERE organization_id = $1 AND external_document_id = 'DD-1'`, [ORG]))[0].same).toBe(true)
    // The same declaration again is a no-op re-import.
    expect(await importAs(ORG, [record(ORG, 'DOC-1', { documents: [doc] })])).toMatchObject({ status: 'completed' })
    const swapped = await importAs(ORG, [record(ORG, 'DOC-1', { documents: [{ ...doc, sha256: sha('other bytes') }] })])
    expect(swapped).toMatchObject({ status: 'failed', failed: 1 })
    expect(swapped.errors[0].error).toMatch(/different declared digest/)
    await admin.query(`UPDATE documents SET name = 'Renamed by a handler', updated_at = imported_at + interval '1 minute' WHERE organization_id = $1 AND external_document_id = 'DD-1'`, [ORG])
    const overwrite = await importAs(ORG, [record(ORG, 'DOC-1', { documents: [doc] })])
    expect(overwrite).toMatchObject({ status: 'failed', failed: 1 })
    expect(overwrite.errors[0].error).toMatch(/changed after its last import/)
    expect((await rows(`SELECT name FROM documents WHERE organization_id = $1 AND external_document_id = 'DD-1'`, [ORG]))[0].name).toBe('Renamed by a handler')
  })

  it('keeps digest-only documents unaccepted, then passes only after actual intake/version admission transactions (MIG-05, MIG-07)', async () => {
    const VERIFIED = 'verified-system'
    const declared = await run(ORG, () => manifests!.declareSourceManifest({ organizationId: ORG, sourceSystem: VERIFIED, caseIds: ['V-1'], expectedDocumentCount: 2, declaredBy: IMPORTER }))
    // The same declaration is the same manifest.
    expect((await run(ORG, () => manifests!.declareSourceManifest({ organizationId: ORG, sourceSystem: VERIFIED, caseIds: ['V-1'], expectedDocumentCount: 2, declaredBy: IMPORTER }))).manifestId).toBe(declared.manifestId)
    await expect(admin.query(`UPDATE ue_ingestion_source_manifests SET expected_document_count = 0 WHERE id = $1`, [declared.manifestId])).rejects.toThrow(/UE_INGESTION_RECORD_IMMUTABLE/)
    // The declaration is audited once, in its own transaction; repeating it records nothing new.
    expect((await rows(`SELECT count(*)::int n FROM public.audit_logs WHERE organization_id = $1 AND action = 'ingestion.source_manifest.declared' AND resource_id = $2`, [ORG, declared.manifestId]))[0].n).toBe(1)
    const result = await importAs(ORG, [record(ORG, 'V-1', { documents: [
      { external_id: 'VD-1', name: 'Form.pdf', file_type: 'pdf', file_url: 'https://files.example.test/v1.pdf', sha256: sha('form bytes') },
      { external_id: 'VD-2', name: 'Letter.pdf', file_type: 'pdf', file_url: 'https://files.example.test/v2.pdf', sha256: sha('letter bytes') },
    ] })], VERIFIED, { sourceManifestId: declared.manifestId })
    expect(result).toMatchObject({ status: 'completed', succeeded: 1 })
    const docIds = Object.fromEntries((await rows(`SELECT external_document_id, id::text id FROM documents WHERE organization_id = $1 AND source_system = $2`, [ORG, VERIFIED])).map((r) => [r.external_document_id, r.id]))

    let verified = await run(ORG, () => verification!.verifyImportBatch(result.batchId))
    expect(verified.checks.map((c) => c.check)).toEqual(['document_content_unverified'])
    expect(verified.summary).toMatchObject({ sourceManifestId: declared.manifestId, documentsReferenceOnly: 2, documentsContentVerified: 0 })

    const bytes = (text: string) => new TextEncoder().encode(text)
    expect(await run(ORG, () => evidence!.verifyImportedDocumentContent({ organizationId: ORG, documentId: docIds['VD-1'], bytes: bytes('form bytes'), verifiedBy: IMPORTER })))
      .toMatchObject({ status: 'verified', state: 'digest_verified', byteSize: 10 })
    expect((await rows(`SELECT count(*)::int n FROM public.audit_logs WHERE organization_id = $1 AND action = 'ingestion.document_content.verified' AND resource_id = $2`, [ORG, docIds['VD-1']]))[0].n).toBe(1)
    verified = await run(ORG, () => verification!.verifyImportBatch(result.batchId))
    expect(verified.checks.map((c) => c.check)).toEqual(['document_content_unverified', 'document_content_not_admitted'])
    expect(await run(ORG, () => evidence!.verifyImportedDocumentContent({ organizationId: ORG, documentId: docIds['VD-2'], bytes: bytes('letter bytes'), verifiedBy: IMPORTER })))
      .toMatchObject({ status: 'verified' })
    verified = await run(ORG, () => verification!.verifyImportBatch(result.batchId))
    expect(verified.passed).toBe(false)
    expect(verified.checks.map((c) => c.check)).toEqual(['document_content_not_admitted'])
    expect(verified.summary).toMatchObject({ documentsContentVerified: 0, documentsReferenceOnly: 0 })

    // Verified once: a second verification is refused, and the evidence cannot be rewritten. No scanner has passed it, so it is not available content.
    expect(await run(ORG, () => evidence!.verifyImportedDocumentContent({ organizationId: ORG, documentId: docIds['VD-1'], bytes: bytes('other'), verifiedBy: IMPORTER })))
      .toEqual({ status: 'refused', reason: 'ALREADY_DECIDED', state: 'digest_verified' })
    await expect(admin.query(`UPDATE ue_imported_document_evidence SET verification_state = 'reference_only', verified_digest = NULL, verified_at = NULL, byte_size = NULL WHERE document_id = $1`, [docIds['VD-1']])).rejects.toThrow(/UE_IMPORTED_DOCUMENT_EVIDENCE_IMMUTABLE/)
    expect(await run(ORG, () => evidence!.isImportedDocumentContentAvailable(ORG, docIds['VD-1']))).toBe(false)

    // Use the actual intake and admission primitives under the same verified actor and native RLS.
    // No scan-state or accepted-version metadata is fabricated in setup; the scanner/storage ports above are explicit limits.
    const admit = async (documentId: string, content: string) => {
      const opened = await intakeLifecycle!.openIntake({ organizationId: ORG, userId: IMPORTER, operation: 'append_version',
        targetDocumentId: documentId, filename: 'synthetic-source.pdf', mimeType: 'application/pdf', bytes: Buffer.from(content) }, storage)
      if (!opened.ok) throw new Error('Native intake was refused')
      const checked = await intakeLifecycle!.checkIntakeForAcceptance({ organizationId: ORG, userId: IMPORTER,
        intakeId: opened.intake.intakeId, operation: 'append_version', targetDocumentId: documentId }, storage)
      if (!checked.ok || checked.replay) throw new Error('Native intake did not remain open')
      const plan = await admission!.prepareImportedVersionAdmission({ organizationId: ORG, documentId, actorId: IMPORTER, intake: checked.intake }, storage)
      return run(ORG, async () => {
        const tx = state.tx as RLSTx
        await tx.execute(sql`SELECT id FROM documents WHERE id=${documentId}::uuid AND organization_id=${ORG}::uuid FOR UPDATE`)
        const latest = await tx.execute(sql`SELECT coalesce(max(version_no),0)::int AS n FROM document_versions
          WHERE document_id=${documentId}::uuid AND organization_id=${ORG}::uuid`)
        const versionNo = Number(Array.from(latest as unknown as Iterable<{ n: number }>)[0].n) + 1
        const [version] = await tx.insert(documentVersions).values({ organizationId: ORG, documentId, versionNo,
          storageKey: checked.intake.storageKey, contentHash: plan.contentHash, uploadedBy: IMPORTER,
          metadata: admission!.importedVersionMetadata(plan) }).returning({ id: documentVersions.id })
        await tx.execute(sql`UPDATE documents SET file_url=${`https://storage.example.test/${checked.intake.storageKey}`},updated_at=now()
          WHERE id=${documentId}::uuid AND organization_id=${ORG}::uuid`)
        await intakeLifecycle!.bindIntakeInTx(tx, { organizationId: ORG, userId: IMPORTER, intakeId: checked.intake.id,
          documentId, versionId: version.id })
        await admission!.commitImportedVersionAdmission(tx, plan, version.id)
        await persistAtomicAudit(tx, { organizationId: ORG, userId: IMPORTER, action: 'document.version_append',
          resourceType: 'documents', resourceId: documentId, details: { versionNo, contentHash: plan.contentHash } })
        return version.id
      })
    }
    await admit(docIds['VD-1'], 'form bytes')
    verified = await run(ORG, () => verification!.verifyImportBatch(result.batchId))
    expect(verified.passed).toBe(false)
    expect(verified.summary.documentsContentVerified).toBe(1)
    await admit(docIds['VD-2'], 'letter bytes')
    verified = await run(ORG, () => verification!.verifyImportBatch(result.batchId))
    expect(verified.passed).toBe(true)
    expect(verified.summary.documentsContentVerified).toBe(2)
    expect(state.scan).toHaveBeenCalledTimes(2)
    expect(await run(ORG, () => evidence!.isImportedDocumentContentAvailable(ORG, docIds['VD-1']))).toBe(true)
    expect((await rows(`SELECT count(*)::int AS n FROM public.audit_logs
      WHERE organization_id=$1 AND action='ingestion.document_content.admitted'`, [ORG]))[0].n).toBe(2)
  })

  it('fails a batch that does not reconcile with its manifest, and records mismatched bytes as a mismatch (MIG-05, MIG-07)', async () => {
    const SYS = 'reconcile-system'
    const declared = await run(ORG, () => manifests!.declareSourceManifest({ organizationId: ORG, sourceSystem: SYS, caseIds: ['R-1', 'R-2'], expectedDocumentCount: 1, declaredBy: IMPORTER }))
    const result = await importAs(ORG, [record(ORG, 'R-1', { documents: [{ external_id: 'RD-1', name: 'R.pdf', file_type: 'pdf', file_url: 'https://files.example.test/r.pdf', sha256: sha('r bytes') }] }), record(ORG, 'R-3')], SYS, { sourceManifestId: declared.manifestId })
    expect(result).toMatchObject({ status: 'completed', succeeded: 2 })
    const doc = (await rows(`SELECT id::text id FROM documents WHERE organization_id = $1 AND external_document_id = 'RD-1'`, [ORG]))[0].id
    expect(await run(ORG, () => evidence!.verifyImportedDocumentContent({ organizationId: ORG, documentId: doc, bytes: new TextEncoder().encode('tampered'), verifiedBy: IMPORTER })))
      .toMatchObject({ status: 'mismatch', state: 'digest_mismatch' })
    const verified = await run(ORG, () => verification!.verifyImportBatch(result.batchId))
    expect(verified.passed).toBe(false)
    expect(verified.checks.map((c) => c.check).sort()).toEqual(['document_digest_mismatch', 'source_manifest_missing_cases', 'source_manifest_unexpected_cases'])
    expect(verified.checks.find((c) => c.check === 'source_manifest_missing_cases')?.details).toEqual(['R-2'])
    expect(verified.checks.find((c) => c.check === 'source_manifest_unexpected_cases')?.details).toEqual(['R-3'])
    // A document without a declared digest can never be verified.
    const plain = (await rows(`SELECT id::text id FROM documents WHERE organization_id = $1 AND name = 'Phone note' LIMIT 1`, [ORG]))[0].id
    expect(await run(ORG, () => evidence!.verifyImportedDocumentContent({ organizationId: ORG, documentId: plain, bytes: new Uint8Array(), verifiedBy: IMPORTER })))
      .toMatchObject({ status: 'refused', reason: 'SOURCE_DIGEST_REQUIRED' })
  })

  it('binds a source manifest to its organization: another organization cannot import against it', async () => {
    const declared = await run(ORG, () => manifests!.declareSourceManifest({ organizationId: ORG, sourceSystem: 'bound-system', caseIds: ['B-1'], expectedDocumentCount: 0, declaredBy: IMPORTER }))
    await expect(importAs(OTHER, [record(OTHER, 'B-1')], 'bound-system', { sourceManifestId: declared.manifestId })).rejects.toBeDefined()
    expect((await rows(`SELECT count(*)::int n FROM grievances WHERE organization_id = $1 AND external_case_id = 'B-1'`, [OTHER]))[0].n).toBe(0)
  })

  // A steward appointment made as the product makes one: proposed, approved by a named approver through the kernel, activated.
  const PROPOSER = `president-${sfx}`
  const APPROVER = `vice-${sfx}`
  const appointSteward = async (steward: string, organizationId = ORG) => {
    const { proposeStewardAppointment, activateStewardAppointment } = await import('@/lib/authority/store/steward-appointment')
    const { recordApprovalDecision } = await import('@/lib/authority/store/mutations')
    const { drizzleExecutor, kernelDeps } = await import('@/lib/authority/store/route-adapter')
    const exec = () => drizzleExecutor(state.tx as RLSTx)
    const audit = (entry: Parameters<typeof persistAtomicAudit>[1]) => persistAtomicAudit(state.tx as RLSTx, entry)
    const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)
    const proposed = await runAs(PROPOSER, organizationId, () => proposeStewardAppointment(exec(), kernelDeps, {
      organizationId, proposerUserId: PROPOSER, stewardUserId: steward, stewardType: 'steward', startDate: day(0), endDate: day(300), namedApproverIds: [APPROVER],
    }, audit))
    await runAs(APPROVER, organizationId, () => recordApprovalDecision(exec(), kernelDeps, { organizationId, approvalRequestId: proposed.approvalRequestId, approverUserId: APPROVER, decision: 'approved' }))
    await runAs(PROPOSER, organizationId, () => activateStewardAppointment(exec(), kernelDeps, { organizationId, actorUserId: PROPOSER, assignmentId: proposed.assignmentId }, audit))
    return proposed.assignmentId
  }

  it('resolves people only through governed identity and quarantines anyone who does not resolve to exactly one active member (MIG-06)', async () => {
    const ID_SYS = 'identity-system'
    const STEWARD = `steward-${sfx}`
    const MEMBER = `member-${sfx}`
    await seedDeclaredCanonicalActor(admin, STEWARD, ORG, 'steward')
    await seedDeclaredCanonicalActor(admin, MEMBER, ORG, 'member')
    await seedDeclaredCanonicalActor(admin, PROPOSER, ORG, 'president')
    await seedDeclaredCanonicalActor(admin, APPROVER, ORG, 'vice_president')
    const appointment = await appointSteward(STEWARD)
    const declare = (external: string, user: string) => run(ORG, () => identity!.declarePersonCrosswalk({ organizationId: ORG, sourceSystem: ID_SYS, externalPersonId: external, userId: user, declaredBy: IMPORTER }))
    expect(await declare('EXT-1', MEMBER)).toEqual({ declared: true })
    expect(await declare('EXT-1', MEMBER)).toEqual({ declared: false })
    await declare('EXT-2', MEMBER)
    await declare('EXT-2', STEWARD)
    expect((await rows(`SELECT count(*)::int n FROM public.audit_logs WHERE organization_id = $1 AND action = 'ingestion.person_crosswalk.declared'`, [ORG]))[0].n).toBe(3)

    const result = await importAs(ORG, [
      record(ORG, 'ID-1', { grievant_external_id: 'EXT-1' }),
      record(ORG, 'ID-2', { grievant_external_id: 'EXT-2' }),
      record(ORG, 'ID-3', { grievant_user_id: `nobody-${sfx}` }),
      record(ORG, 'ID-4', { assigned_to: 'Steward on the old system' }),
      record(ORG, 'ID-5', { grievant_user_id: STEWARD, grievant_external_id: 'EXT-1' }),
      record(ORG, 'ID-6', { grievant_user_id: MEMBER, grievant_external_id: 'EXT-1', representative_user_id: STEWARD }),
      record(ORG, 'ID-7', { representative_user_id: MEMBER }),
    ] as never, ID_SYS)
    expect(result).toMatchObject({ status: 'partial', succeeded: 2, failed: 5 })

    const linked = await rows(`SELECT g.external_case_id, g.represented_member_user_id member, g.grievant_name FROM grievances g WHERE g.organization_id = $1 AND g.source_system = $2 ORDER BY 1`, [ORG, ID_SYS])
    expect(linked).toEqual([
      { external_case_id: 'ID-1', member: MEMBER, grievant_name: 'Pat Member' },
      { external_case_id: 'ID-6', member: MEMBER, grievant_name: 'Pat Member' },
    ])
    expect(await rows(`SELECT external_case_id, person_role, user_id, method, authority_basis, authority_kind, authority_ref::text FROM ue_ingestion_person_resolutions WHERE batch_id = $1 ORDER BY 1, 2`, [result.batchId])).toEqual([
      { external_case_id: 'ID-1', person_role: 'member', user_id: MEMBER, method: 'crosswalk', authority_basis: null, authority_kind: null, authority_ref: null },
      { external_case_id: 'ID-6', person_role: 'member', user_id: MEMBER, method: 'directory', authority_basis: null, authority_kind: null, authority_ref: null },
      // The representative stands on the kernel-approved appointment the import names, not on a steward title.
      { external_case_id: 'ID-6', person_role: 'representative', user_id: STEWARD, method: 'directory', authority_basis: 'current_mandate', authority_kind: 'steward_appointment', authority_ref: appointment },
    ])
    // Ambiguous, unknown, conflicting, ungoverned and non-representative people are quarantined with the reason, never guessed.
    expect(await rows(`SELECT external_case_id, person_role, reason_code FROM ue_ingestion_quarantined_records WHERE batch_id = $1 ORDER BY 1, 2`, [result.batchId])).toEqual([
      { external_case_id: 'ID-2', person_role: 'member', reason_code: 'PERSON_AMBIGUOUS' },
      { external_case_id: 'ID-3', person_role: 'member', reason_code: 'PERSON_UNRESOLVED' },
      { external_case_id: 'ID-4', person_role: 'representative', reason_code: 'REPRESENTATIVE_UNGOVERNED' },
      { external_case_id: 'ID-5', person_role: 'member', reason_code: 'PERSON_CONFLICT' },
      { external_case_id: 'ID-7', person_role: 'representative', reason_code: 'NOT_A_REPRESENTATIVE' },
    ])
    expect((await rows(`SELECT count(*)::int n FROM grievances WHERE organization_id = $1 AND external_case_id IN ('ID-2','ID-3','ID-4','ID-5','ID-7')`, [ORG]))[0].n).toBe(0)
    const verified = await run(ORG, () => verification!.verifyImportBatch(result.batchId))
    expect(verified.checks.find((c) => c.check === 'records_quarantined')).toMatchObject({ severity: 'error', count: 5 })
    await expect(admin.query(`UPDATE ue_ingestion_person_crosswalk SET user_id = 'x' WHERE organization_id = $1`, [ORG])).rejects.toThrow(/UE_INGESTION_RECORD_IMMUTABLE/)
  })

  it('recognizes a representative only on a live governed instrument in the importing organization (MIG-06 C3; platform 0127)', async () => {
    const SYS = 'mandate-system'
    const TITLE_ONLY = `steward-title-${sfx}`
    const ENDED = `steward-ended-${sfx}`
    const STEWARD = `steward-${sfx}`
    await seedDeclaredCanonicalActor(admin, TITLE_ONLY, ORG, 'steward')
    await seedDeclaredCanonicalActor(admin, ENDED, ORG, 'steward')
    // The appointed steward of ORG is also a steward by title in OTHER, where nothing appoints them.
    await seedDeclaredCanonicalActor(admin, STEWARD, OTHER, 'steward')
    const endedAppointment = await appointSteward(ENDED)
    const { endStewardAppointment } = await import('@/lib/authority/store/steward-appointment')
    const { drizzleExecutor, kernelDeps } = await import('@/lib/authority/store/route-adapter')
    await runAs(ENDED, ORG, () => endStewardAppointment(drizzleExecutor(state.tx as RLSTx), kernelDeps, { organizationId: ORG, actorUserId: ENDED, assignmentId: endedAppointment, reason: 'Surrendered the appointment' },
      (entry) => persistAtomicAudit(state.tx as RLSTx, entry)))
    const before = await authoritySnapshot()

    const here = await importAs(ORG, [
      record(ORG, 'MD-1', { representative_user_id: TITLE_ONLY }),
      record(ORG, 'MD-2', { representative_user_id: ENDED }),
      record(ORG, 'MD-3', { representative_user_id: STEWARD }),
    ] as never, SYS)
    expect(here).toMatchObject({ succeeded: 1, failed: 2 })
    // A steward title alone, or an appointment that has ended, is not a current mandate.
    expect((await items(here.batchId)).map((i) => [i.external_case_id, i.reason_code])).toEqual([['MD-1', 'NOT_A_REPRESENTATIVE'], ['MD-2', 'NOT_A_REPRESENTATIVE']])
    // Another organization's appointment is never reused.
    const there = await importAs(OTHER, [record(OTHER, 'MD-4', { representative_user_id: STEWARD })] as never, SYS)
    expect(there).toMatchObject({ succeeded: 0, failed: 1 })
    expect((await items(there.batchId)).map((i) => [i.external_case_id, i.reason_code])).toEqual([['MD-4', 'NOT_A_REPRESENTATIVE']])
    // The import granted nothing: no mandate, appointment, assignment or delegation row was written.
    expect(await authoritySnapshot()).toEqual(before)

    // The storage guard holds the rule whoever writes: a current mandate naming no instrument, an ended or a foreign one is refused.
    const [md3] = await rows(`SELECT batch_id::text batch, grievance_id::text grievance FROM ue_ingestion_person_resolutions WHERE organization_id = $1 AND external_case_id = 'MD-3'`, [ORG])
    const insert = (kind: string | null, ref: string | null, organizationId = ORG) => runAs(IMPORTER, organizationId, () => (state.tx as RLSTx).execute(sql`
      INSERT INTO ue_ingestion_person_resolutions (organization_id, batch_id, grievance_id, external_case_id, person_role, user_id, method, authority_basis, authority_kind, authority_ref)
      VALUES (${organizationId}::uuid, ${md3.batch}::uuid, ${md3.grievance}::uuid, ${'MD-X-' + (kind ?? 'none')}, 'representative', ${STEWARD}, 'directory', 'current_mandate', ${kind}, ${ref}::uuid)`))
    await refusedBy(insert(null, null), 'UE_INGESTION_REPRESENTATIVE_AUTHORITY_REQUIRED')
    await refusedBy(insert('steward_appointment', endedAppointment), 'UE_INGESTION_REPRESENTATIVE_AUTHORITY_REQUIRED')
    await refusedBy(insert('office_mandate', endedAppointment), 'UE_INGESTION_REPRESENTATIVE_AUTHORITY_REQUIRED')
  })

  it('plans a dry run against what is stored and writes nothing at all (MIG-10)', async () => {
    const tables = ['grievances', 'grievance_timeline_events', 'documents', 'document_versions', 'document_links', 'ingestion_batches', 'ingestion_records',
      'ue_ingestion_batch_manifests', 'ue_ingestion_record_provenance', 'ue_imported_document_evidence', 'ue_ingestion_person_resolutions',
      'ue_ingestion_quarantined_records', 'ue_ingestion_source_manifests', 'ue_ingestion_historical_artefacts', 'ue_ingestion_reconciliation_items', 'public.audit_logs']
    const snapshot = async () => Object.fromEntries(await Promise.all(tables.map(async (t) => [t, (await rows(`SELECT count(*)::int n FROM ${t}`))[0].n])))
    const before = await snapshot()
    const declared = await run(ORG, () => manifests!.declareSourceManifest({ organizationId: ORG, sourceSystem: SOURCE, caseIds: ['C-1', 'DRY-NEW'], expectedDocumentCount: 0, declaredBy: IMPORTER }))
    const afterDeclare = await snapshot()
    const dry = await importAs(ORG, [
      record(ORG, 'DRY-NEW'),
      record(ORG, 'C-1', { title: 'Title only a dry run proposes', documents: [{ external_id: 'D-1', name: 'Grievance form (signed).pdf', file_type: 'pdf', file_url: 'https://files.example.test/form.pdf' }] }),
      record(ORG, 'E-1'),
      record(ORG, 'P-1'),
      record(ORG, 'DRY-Q', { grievant_user_id: `nobody-${sfx}` }),
    ], SOURCE, { sourceManifestId: declared.manifestId, dryRun: true })
    expect(dry).toMatchObject({ status: 'planned', dryRun: true, batchId: '', succeeded: 0 })
    expect(dry.plan).toMatchObject({ persisted: false, counts: { insert: 1, update: 1, refuse: 2, quarantine: 1 } })
    expect(dry.plan!.records.map((r) => [r.externalId, r.operation, r.reasons])).toEqual([
      ['DRY-NEW', 'insert', []],
      ['C-1', 'update', []],
      ['E-1', 'refuse', ['CASE_CHANGED_AFTER_IMPORT']],
      ['P-1', 'refuse', ['PLATFORM_CASE_WITH_SOURCE_KEY']],
      ['DRY-Q', 'quarantine', ['member:PERSON_UNRESOLVED']],
    ])
    expect(dry.plan!.manifest).toEqual({ manifestId: declared.manifestId, missing: [], unexpected: [] })
    // Nothing was written by the dry run: every count is what it was after the manifest declaration.
    expect(await snapshot()).toEqual(afterDeclare)
    expect(afterDeclare['ue_ingestion_source_manifests']).toBe(before['ue_ingestion_source_manifests'] + 1)
    expect((await rows(`SELECT title FROM grievances WHERE organization_id = $1 AND external_case_id = 'C-1' AND source_system = $2`, [ORG, SOURCE]))[0].title).not.toBe('Title only a dry run proposes')
  })

  // ─── Historical import accounting (MIG-04, MIG-06, MIG-11, MIG-12, INT-14; platform 0124) ───────────────────────────────────

  const REVIEWER = `reviewer-${sfx}`
  // Every table an import could misuse to manufacture a current deadline, consent, signature, mandate or authority.
  const authoritySnapshot = async () => {
    const tables = (await rows(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      AND table_name ~ '(deadline|consent|signature|mandate|delegation|authority|appointment|assignment|capacit)' AND table_name NOT LIKE 'ue_ingestion%' ORDER BY 1`)).map((r) => r.table_name as string)
    expect(tables.length).toBeGreaterThan(20)
    return Object.fromEntries(await Promise.all(tables.map(async (t) => [t, (await rows(`SELECT count(*)::int n FROM public.${t}`))[0].n])))
  }
  const decide = (itemId: string, decision: 'replay' | 'keep_platform' | 'reject', mapping?: Record<string, unknown>, operationId = randomUUID(), as = REVIEWER) =>
    runAs(as, ORG, () => reconciliation!.decideReconciliationItem({ organizationId: ORG, itemId, decision, reason: `Reviewed: ${decision}`, mapping: mapping as never, operationId, decidedBy: as }))
  // A refusal by a storage guard reaches the caller as the driver's failed query, with the guard's message on its cause.
  const refusedBy = async (work: Promise<unknown>, code: string) => {
    const error = await work.then(() => null, (e: unknown) => e as { message?: string; cause?: { message?: string } })
    expect(error, `expected ${code}`).not.toBeNull()
    expect(`${error!.message} ${error!.cause?.message ?? ''}`).toContain(code)
  }
  const items = async (batchId: string) => rows(`SELECT id::text id, external_case_id, reason_code, detail, state, decision, source_ciphertext, replay_batch_id::text replay_batch_id FROM ue_ingestion_reconciliation_items WHERE batch_id = $1 ORDER BY record_index`, [batchId])

  let heldBatch: string

  it('accounts for every element: canonical fields, documentary history, governed confidentiality, and holds the rest for review with the source retained', async () => {
    await seedDeclaredCanonicalActor(admin, REVIEWER, ORG, 'admin')
    const before = await authoritySnapshot()
    const historical = {
      deadlines: [{ name: 'Step 2 reply', due_at: '2025-03-01', status: 'missed', source_id: 'DL-9' }],
      decisions: [{ decision: 'Referred to arbitration', decided_at: '2025-04-02', decided_by: 'Former executive' }],
      consents: [{ purpose: 'Disclosure to employer', given_at: '2025-02-01', withdrawn_at: '2025-05-01' }],
      signatures: [{ signer: 'Pat Member', signed_at: '2025-01-20', document_ref: 'D-H1', method: 'wet ink' }],
      authority_instruments: [{ holder: 'Former steward', role: 'steward', effective_at: '2023-01-01', ended_at: '2024-12-31' }],
    }
    const result = await importAs(ORG, [
      record(ORG, 'H-1', { historical, confidentiality_label: 'CONF', documents: [{ external_id: 'DH-1', name: 'Medical note.pdf', file_type: 'pdf', confidentiality_label: 'PRIV' }] }),
      record(ORG, 'H-2', { legacy_score: 7 }),
      record(ORG, 'H-3', { historical: { deadlines: [{ name: 'Undated reply' }] } }),
      record(ORG, 'H-4', { confidentiality_label: 'SECRET-UNKNOWN' }),
      record(ORG, 'H-5', { historical: { surveys: [{ taken_at: '2025-01-01' }] } }),
    ] as never, 'history-system', { valueMapping: { confidentiality: { CONF: 'lro_confidential', PRIV: 'privileged' } } as never })
    heldBatch = result.batchId
    expect(result).toMatchObject({ status: 'partial', succeeded: 1, failed: 4 })

    // Canonical and governed: the case is restricted and its document privileged, through the operator's explicit mapping.
    const [h1] = await rows(`SELECT id::text id, is_confidential FROM grievances WHERE organization_id = $1 AND external_case_id = 'H-1'`, [ORG])
    expect(h1.is_confidential).toBe(true)
    expect(await rows(`SELECT privacy_label, contains_legal_privilege FROM documents WHERE organization_id = $1 AND external_document_id = 'DH-1'`, [ORG]))
      .toEqual([{ privacy_label: 'privileged', contains_legal_privilege: true }])
    // Documentary history, dated by the source, kept beside the case: five families and two governed transformations.
    const artefacts = await rows(`SELECT family, classification, source_occurred_at IS NOT NULL dated, source_value FROM ue_ingestion_historical_artefacts WHERE grievance_id = $1 ORDER BY family, source_value::text`, [h1.id])
    expect(artefacts.map((a) => [a.family, a.classification, a.dated])).toEqual([
      ['authority_instrument', 'documentary', true], ['confidentiality_label', 'governed_transformation', false], ['confidentiality_label', 'governed_transformation', false],
      ['consent', 'documentary', true], ['deadline', 'documentary', true], ['decision', 'documentary', true], ['signature', 'documentary', true],
    ])
    expect(artefacts.find((a) => a.family === 'deadline')!.source_value).toEqual(historical.deadlines[0])
    await expect(admin.query(`DELETE FROM ue_ingestion_historical_artefacts WHERE grievance_id = $1`, [h1.id])).rejects.toThrow(/UE_INGESTION_HISTORICAL_ARTEFACT_IMMUTABLE/)
    // Whoever takes the case over reads it: each element, dated by its source, with the name of the system it came from.
    const { readImportedHistory } = await import('@/lib/cases/imported-history')
    const history = await run(ORG, () => readImportedHistory(state.tx as never, ORG, h1.id))
    expect(history.map((entry) => entry.kind).sort()).toEqual(artefacts.map((a) => a.family).sort())
    expect(history[0]).toMatchObject({ kind: 'authority_instrument', occurredAt: '2023-01-01T00:00:00.000Z', value: historical.authority_instruments[0], sourceSystem: 'history-system', importReversedAt: null })
    // History confers nothing: no deadline, consent, signature, mandate, delegation or authority row was written anywhere.
    expect(await authoritySnapshot()).toEqual(before)
    await expect(admin.query(`UPDATE ue_ingestion_historical_artefacts SET source_value = '{}' WHERE grievance_id = $1`, [h1.id])).rejects.toThrow(/IMMUTABLE/)

    // Everything else is held, one item per record, with the reason, the element names and the source exactly as received.
    const held = await items(heldBatch)
    expect(held.map((i) => [i.external_case_id, i.reason_code, i.state])).toEqual([
      ['H-2', 'UNSUPPORTED_FIELD', 'open'], ['H-3', 'ARTEFACT_UNDATED', 'open'], ['H-4', 'CONFIDENTIALITY_UNMAPPED', 'open'], ['H-5', 'UNSUPPORTED_ARTEFACT', 'open'],
    ])
    expect(held[0].detail).toEqual({ holds: [{ reason: 'UNSUPPORTED_FIELD', detail: { fields: ['legacy_score'] } }] })
    expect(held[1].detail).toEqual({ holds: [{ reason: 'ARTEFACT_UNDATED', detail: { elements: ['deadlines[0]'] } }] })
    expect(held[2].detail).toEqual({ holds: [{ reason: 'CONFIDENTIALITY_UNMAPPED', detail: { labels: ['SECRET-UNKNOWN'] } }] })
    // The retained source is ciphertext: none of the record is readable from the database, not even by its owner role.
    for (const item of held) {
      expect(item.source_ciphertext).toMatch(/^[A-Za-z0-9+/=]+$/)
      for (const plain of ['legacy_score', 'Pat Member', 'Description of case', item.external_case_id]) expect(item.source_ciphertext).not.toContain(plain)
    }
    expect((await runAs(REVIEWER, ORG, () => reconciliation!.openReconciliationItemForReview({ organizationId: ORG, itemId: held[0].id, viewedBy: REVIEWER }))).sourcePayload)
      .toEqual(record(ORG, 'H-2', { legacy_score: 7 }))
    expect((await rows(`SELECT count(*)::int n FROM grievances WHERE organization_id = $1 AND external_case_id IN ('H-2','H-3','H-4','H-5')`, [ORG]))[0].n).toBe(0)

    const verified = await run(ORG, () => verification!.verifyImportBatch(heldBatch))
    expect(verified.checks.find((c) => c.check === 'reconciliation_unresolved')).toMatchObject({ severity: 'error', count: 4 })
    expect(verified.checks.find((c) => c.check === 'records_unaccounted')).toBeUndefined()
    expect(verified.checks.find((c) => c.check === 'batch_outcome_digest_mismatch')).toBeUndefined()
    expect(verified.summary).toMatchObject({ reconciliation: { open: 4, decided: 0, resolved: 0 }, historicalArtefacts: 7 })
    const [manifest] = await rows(`SELECT kind, subject_batch_id, outcome_digest FROM ue_ingestion_batch_manifests WHERE batch_id = $1`, [heldBatch])
    expect(manifest).toMatchObject({ kind: 'import', subject_batch_id: null })
    expect(manifest.outcome_digest).toMatch(/^[0-9a-f]{64}$/)
    // The retained source and its decision fields cannot be rewritten or erased.
    await expect(admin.query(`UPDATE ue_ingestion_reconciliation_items SET source_ciphertext = repeat('A', 64) WHERE batch_id = $1`, [heldBatch])).rejects.toThrow(/UE_INGESTION_RECONCILIATION_SOURCE_IMMUTABLE/)
    await expect(admin.query(`DELETE FROM ue_ingestion_reconciliation_items WHERE batch_id = $1`, [heldBatch])).rejects.toThrow(/UE_INGESTION_RECONCILIATION_RETAINED/)
  })

  it('has a reviewer who did not run the import decide each item once, and replays the decided items under the governed mapping', async () => {
    const [h2, h3, h4, h5] = await items(heldBatch)
    // The importer cannot decide its own import's items: the storage guard refuses it.
    await refusedBy(decide(h2.id, 'replay', { documentaryFields: ['legacy_score'] }, randomUUID(), IMPORTER), 'UE_INGESTION_RECONCILIATION_REVIEWER_REQUIRED')
    // A mapping may only resolve what the item was held for; a replay that would only recur is refused.
    await expect(decide(h2.id, 'replay', { documentaryFields: ['other_field'] })).rejects.toThrow('RECONCILIATION_MAPPING_FIELD_NOT_HELD')
    await expect(decide(h4.id, 'replay', { confidentiality: { 'SECRET-UNKNOWN': 'top_secret' } })).rejects.toThrow('RECONCILIATION_MAPPING_LABEL_INVALID')
    await expect(decide(h3.id, 'replay')).rejects.toThrow('RECONCILIATION_REPLAY_WOULD_RECUR')
    await expect(decide(h3.id, 'keep_platform')).rejects.toThrow('RECONCILIATION_DECISION_NOT_PERMITTED')

    const operation = randomUUID()
    // As the route sends it: every choice named, the ones not made undefined.
    const first = await decide(h2.id, 'replay', { documentaryFields: ['legacy_score'], confidentiality: undefined, representativeHistoricalOnly: undefined }, operation)
    expect(first).toMatchObject({ state: 'decided', replayed: false })
    expect(first.receiptDigest).toMatch(/^[0-9a-f]{64}$/)
    // Replay protection: the same operation returns the same receipt; any other decision of a decided item is refused.
    expect(await decide(h2.id, 'replay', { documentaryFields: ['legacy_score'] }, operation)).toEqual({ ...first, replayed: true })
    await expect(decide(h2.id, 'reject')).rejects.toThrow('RECONCILIATION_ALREADY_DECIDED')
    await decide(h4.id, 'replay', { confidentiality: { 'SECRET-UNKNOWN': 'case_restricted' } })
    expect(await decide(h3.id, 'reject')).toMatchObject({ state: 'resolved' })
    await decide(h5.id, 'reject')
    await expect(admin.query(`UPDATE ue_ingestion_reconciliation_items SET decision = 'reject' WHERE id = $1`, [h2.id])).rejects.toThrow(/UE_INGESTION_RECONCILIATION_DECIDED_ONCE/)

    const replay = await runAs(REVIEWER, ORG, () => reconciliation!.replayReconciliationItems({ organizationId: ORG, subjectBatchId: heldBatch, sourceSystem: 'history-system', replayedBy: REVIEWER }))
    expect(replay).toMatchObject({ status: 'completed', succeeded: 2, failed: 0 })
    expect(replay.resolvedItems.sort()).toEqual([h2.id, h4.id].sort())
    expect(await rows(`SELECT kind, subject_batch_id::text subject FROM ue_ingestion_batch_manifests WHERE batch_id = $1`, [replay.batchId])).toEqual([{ kind: 'replay', subject: heldBatch }])
    // The original indexes are kept, so each replayed record is traceable to the record it was held as.
    expect(await rows(`SELECT record_index, external_id, status FROM ingestion_records WHERE batch_id = $1 ORDER BY record_index`, [replay.batchId]))
      .toEqual([{ record_index: 1, external_id: 'H-2', status: 'succeeded' }, { record_index: 3, external_id: 'H-4', status: 'succeeded' }])
    expect((await items(heldBatch)).map((i) => [i.external_case_id, i.state, i.decision, i.replay_batch_id])).toEqual([
      ['H-2', 'resolved', 'replay', replay.batchId], ['H-3', 'resolved', 'reject', null], ['H-4', 'resolved', 'replay', replay.batchId], ['H-5', 'resolved', 'reject', null],
    ])
    const [h2Case] = await rows(`SELECT id::text id FROM grievances WHERE organization_id = $1 AND external_case_id = 'H-2'`, [ORG])
    expect(await rows(`SELECT family, source_value FROM ue_ingestion_historical_artefacts WHERE grievance_id = $1`, [h2Case.id]))
      .toEqual([{ family: 'source_field', source_value: { field: 'legacy_score', value: 7 } }])
    expect((await rows(`SELECT is_confidential FROM grievances WHERE organization_id = $1 AND external_case_id = 'H-4'`, [ORG]))[0].is_confidential).toBe(true)
    await expect(runAs(REVIEWER, ORG, () => reconciliation!.replayReconciliationItems({ organizationId: ORG, subjectBatchId: heldBatch, sourceSystem: 'history-system', replayedBy: REVIEWER })))
      .rejects.toThrow('RECONCILIATION_NOTHING_TO_REPLAY')

    const settledBatch = await run(ORG, () => verification!.verifyImportBatch(heldBatch))
    expect(settledBatch.checks.find((c) => c.check === 'reconciliation_unresolved')).toBeUndefined()
    expect(settledBatch.summary.reconciliation).toEqual({ open: 0, decided: 0, resolved: 4 })
    expect((await rows(`SELECT action, count(*)::int n FROM public.audit_logs WHERE organization_id = $1 AND action LIKE 'ingestion.reconciliation.%' GROUP BY action ORDER BY action`, [ORG])))
      .toEqual([{ action: 'ingestion.reconciliation.decided', n: 4 }, { action: 'ingestion.reconciliation.replayed', n: 1 }, { action: 'ingestion.reconciliation.source_viewed', n: 1 }])
    // Every decryption is audited atomically: the replay audit names each item it decrypted and imported.
    expect((await rows(`SELECT details->'items' items FROM public.audit_logs WHERE organization_id = $1 AND action = 'ingestion.reconciliation.replayed' AND resource_id = $2`, [ORG, replay.batchId]))[0].items.sort())
      .toEqual([h2.id, h4.id].sort())
  })

  it('expires a held source only once its item has been resolved for the retention period, keeping fingerprint, decision and receipt (AFP-10; platform 0126)', async () => {
    const [h2, h3] = await items(heldBatch)
    const expire = () => runAs(REVIEWER, ORG, () => reconciliation!.expireRetainedImportSources({ organizationId: ORG, batchId: heldBatch, actorId: REVIEWER }))
    // Nothing is due: every item was resolved moments ago.
    expect(await expire()).toEqual({ expired: 0, retentionDays: 180 })
    const asActor = async (statement: string, params: unknown[]) => {
      const client = new pg.Client({ connectionString: URL })
      await client.connect()
      try {
        await client.query('BEGIN')
        await client.query(`SELECT set_config('app.current_user_id', $1, true)`, [REVIEWER])
        await client.query(statement, params)
        await client.query('COMMIT')
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      } finally {
        await client.end()
      }
    }
    const expireDirectly = (id: string) => asActor(`UPDATE ue_ingestion_reconciliation_items SET source_ciphertext = 'expired:retention-v1', source_expired_at = clock_timestamp(), source_expired_by = $2 WHERE id = $1`, [id, REVIEWER])
    // The storage guard holds the period whoever writes: an early expiry is refused, and a resolution cannot be backdated to shorten it.
    await expect(expireDirectly(h3.id)).rejects.toThrow(/UE_INGESTION_RECONCILIATION_RETENTION_REFUSED/)
    const probe = randomUUID()
    await admin.query(`INSERT INTO ue_ingestion_reconciliation_items (id, organization_id, batch_id, record_index, external_case_id, reason_code, detail, source_ciphertext, record_fingerprint)
      VALUES ($1, $2, $3, 9999, 'PROBE', 'UNSUPPORTED_FIELD', '{}', repeat('A', 32), repeat('a', 64))`, [probe, ORG, heldBatch])
    await expect(asActor(`UPDATE ue_ingestion_reconciliation_items SET state = 'resolved', decision = 'reject', decision_reason = 'Backdated', decided_by = $2,
      decided_at = clock_timestamp(), operation_id = gen_random_uuid(), receipt_digest = repeat('a', 64), resolved_at = clock_timestamp() - interval '200 days' WHERE id = $1`, [probe, REVIEWER]))
      .rejects.toThrow(/UE_INGESTION_RECONCILIATION_REVIEWER_REQUIRED/)
    await admin.query('BEGIN')
    await admin.query(`SET LOCAL session_replication_role = replica`)
    await admin.query(`DELETE FROM ue_ingestion_reconciliation_items WHERE id = $1`, [probe])
    await admin.query('COMMIT')

    // Time passes for H-3 alone (the test moves its resolution back with the guards suspended for this one statement).
    const before = (await rows(`SELECT record_fingerprint, decision, receipt_digest, decided_by FROM ue_ingestion_reconciliation_items WHERE id = $1`, [h3.id]))[0]
    await admin.query('BEGIN')
    await admin.query(`SET LOCAL session_replication_role = replica`)
    await admin.query(`UPDATE ue_ingestion_reconciliation_items SET resolved_at = resolved_at - interval '181 days', decided_at = decided_at - interval '181 days' WHERE id = $1`, [h3.id])
    await admin.query('COMMIT')

    expect(await expire()).toEqual({ expired: 1, retentionDays: 180 })
    const [expired] = await rows(`SELECT source_ciphertext, source_expired_by, source_expired_at IS NOT NULL expired, record_fingerprint, decision, receipt_digest, decided_by FROM ue_ingestion_reconciliation_items WHERE id = $1`, [h3.id])
    expect(expired).toEqual({ source_ciphertext: 'expired:retention-v1', source_expired_by: REVIEWER, expired: true, ...before })
    expect((await rows(`SELECT source_expired_at FROM ue_ingestion_reconciliation_items WHERE id = $1`, [h2.id]))[0].source_expired_at).toBeNull()
    expect(await rows(`SELECT details FROM public.audit_logs WHERE organization_id = $1 AND action = 'ingestion.reconciliation.source_expired' AND resource_id = $2`, [ORG, heldBatch]))
      .toEqual([{ details: expect.objectContaining({ batchId: heldBatch, expired: 1, retentionDays: 180 }) }])
    // The reviewer still sees the item and its decision, without any source; nothing was decrypted, so no read is audited.
    const viewed = (await rows(`SELECT count(*)::int n FROM public.audit_logs WHERE organization_id = $1 AND action = 'ingestion.reconciliation.source_viewed' AND resource_id = $2`, [ORG, h3.id]))[0].n
    const opened = await runAs(REVIEWER, ORG, () => reconciliation!.openReconciliationItemForReview({ organizationId: ORG, itemId: h3.id, viewedBy: REVIEWER }))
    expect(opened).toMatchObject({ id: h3.id, decision: 'reject', sourcePayload: null, sourceExpiredAt: expect.any(String) })
    expect((await rows(`SELECT count(*)::int n FROM public.audit_logs WHERE organization_id = $1 AND action = 'ingestion.reconciliation.source_viewed' AND resource_id = $2`, [ORG, h3.id]))[0].n).toBe(viewed)
    // Expired once: the marker cannot be replaced, the expiry not undone, the item not deleted; a second run expires nothing.
    await expect(admin.query(`UPDATE ue_ingestion_reconciliation_items SET source_expired_at = NULL, source_expired_by = NULL, source_ciphertext = repeat('A', 64) WHERE id = $1`, [h3.id]))
      .rejects.toThrow(/UE_INGESTION_RECONCILIATION_SOURCE_IMMUTABLE/)
    await expect(admin.query(`DELETE FROM ue_ingestion_reconciliation_items WHERE id = $1`, [h3.id])).rejects.toThrow(/UE_INGESTION_RECONCILIATION_RETAINED/)
    expect(await expire()).toEqual({ expired: 0, retentionDays: 180 })

    // A legal hold over this batch's held sources suspends disposal whoever writes (platform 0128); releasing it, by another
    // administrator, lets the due source expire.
    const h5 = (await items(heldBatch))[3]
    expect(h5).toMatchObject({ external_case_id: 'H-5', state: 'resolved' })
    const { placeLegalHold, releaseLegalHold } = await import('@/lib/retention/legal-holds')
    await admin.query('BEGIN')
    await admin.query(`SET LOCAL session_replication_role = replica`)
    await admin.query(`UPDATE ue_ingestion_reconciliation_items SET resolved_at = resolved_at - interval '181 days', decided_at = decided_at - interval '181 days' WHERE id = $1`, [h5.id])
    await admin.query('COMMIT')
    const hold = await runAs(REVIEWER, ORG, () => placeLegalHold(state.tx as RLSTx, { organizationId: ORG, userId: REVIEWER }, {
      dataClasses: ['import_held_source'], resourceIds: [heldBatch], reason: 'Preserve the extract for a synthetic dispute', legalAuthority: 'Synthetic order' }))
    await expect(expireDirectly(h5.id)).rejects.toThrow(/UE_INGESTION_RECONCILIATION_RETENTION_REFUSED/)
    expect(await expire()).toEqual({ expired: 0, retentionDays: 180 })
    const { runRetention } = await import('@/lib/retention/disposition')
    const held = await runAs(REVIEWER, ORG, () => runRetention(state.tx as RLSTx, { organizationId: ORG, userId: REVIEWER }))
    expect(held.receipts.find((r) => r.dataClass === 'import_held_source')).toMatchObject({ eligible: 1, held: 1, disposed: 0 })
    await runAs(IMPORTER, ORG, () => releaseLegalHold(state.tx as RLSTx, { organizationId: ORG, userId: IMPORTER }, hold.id, { reason: 'The synthetic dispute was settled' }))
    const released = await runAs(REVIEWER, ORG, () => runRetention(state.tx as RLSTx, { organizationId: ORG, userId: REVIEWER }))
    expect(released.receipts.find((r) => r.dataClass === 'import_held_source')).toMatchObject({ eligible: 1, held: 0, disposed: 1 })
    expect((await rows(`SELECT source_ciphertext FROM ue_ingestion_reconciliation_items WHERE id = $1`, [h5.id]))[0].source_ciphertext).toBe('expired:retention-v1')
  })

  it('keeps a historical representative as history only by a reviewer decision, and an import never confers authority', async () => {
    const SYS = 'authority-history'
    const STEWARD = `steward-${sfx}`
    const MEMBER = `member-${sfx}`
    const before = await authoritySnapshot()
    const result = await importAs(ORG, [
      record(ORG, 'AH-1', { representative_user_id: STEWARD, historical: { authority_instruments: [{ holder: 'Earlier chief steward', role: 'chief_steward', effective_at: '2019-05-01', ended_at: '2022-05-01' }] } }),
      record(ORG, 'AH-2', { representative_user_id: MEMBER }),
      record(ORG, 'AH-3', { assigned_to: 'Steward on the old system' }),
    ] as never, SYS)
    expect(result).toMatchObject({ succeeded: 1, failed: 2 })
    const held = await items(result.batchId)
    expect(held.map((i) => [i.external_case_id, i.reason_code])).toEqual([['AH-2', 'NOT_A_REPRESENTATIVE'], ['AH-3', 'REPRESENTATIVE_UNGOVERNED']])
    for (const item of held) await decide(item.id, 'replay', { representativeHistoricalOnly: true })
    const replay = await runAs(REVIEWER, ORG, () => reconciliation!.replayReconciliationItems({ organizationId: ORG, subjectBatchId: result.batchId, sourceSystem: SYS, replayedBy: REVIEWER }))
    expect(replay).toMatchObject({ status: 'completed', succeeded: 2 })
    expect(await rows(`SELECT external_case_id, person_role, user_id, authority_basis FROM ue_ingestion_person_resolutions WHERE organization_id = $1 AND external_case_id LIKE 'AH-%' AND person_role = 'representative' ORDER BY 1`, [ORG]))
      .toEqual([
        { external_case_id: 'AH-1', person_role: 'representative', user_id: STEWARD, authority_basis: 'current_mandate' },
        { external_case_id: 'AH-2', person_role: 'representative', user_id: MEMBER, authority_basis: 'historical_only' },
      ])
    const [ah3] = await rows(`SELECT id::text id FROM grievances WHERE organization_id = $1 AND external_case_id = 'AH-3'`, [ORG])
    expect((await rows(`SELECT source_value FROM ue_ingestion_historical_artefacts WHERE grievance_id = $1`, [ah3.id]))[0].source_value)
      .toEqual({ field: 'assigned_to', value: 'Steward on the old system', disposition: 'historical_representative' })
    // Nobody was assigned, mandated or delegated anything: the cases have no handler and every authority table is as it was.
    expect(await rows(`SELECT count(*)::int n FROM grievances WHERE organization_id = $1 AND external_case_id LIKE 'AH-%' AND union_rep_id IS NOT NULL`, [ORG])).toEqual([{ n: 0 }])
    expect(await authoritySnapshot()).toEqual(before)
  })

  it('never moves a case status without case authority, adds nothing on a duplicate import, and holds a conflict with platform changes for review', async () => {
    const SYS = 'reimport-system'
    const first = await importAs(ORG, [record(ORG, 'S-1'), record(ORG, 'S-2')], SYS)
    expect(first.status).toBe('completed')
    const counts = async () => (await rows(`SELECT (SELECT count(*)::int FROM grievances WHERE organization_id = $1 AND source_system = $2) cases,
      (SELECT count(*)::int FROM grievance_timeline_events WHERE organization_id = $1 AND source_system = $2) events,
      (SELECT count(*)::int FROM ue_ingestion_historical_artefacts WHERE organization_id = $1 AND external_case_id LIKE 'S-%') artefacts`, [ORG, SYS]))[0]
    const once = await counts()
    // A duplicate import changes nothing it already holds.
    expect(await importAs(ORG, [record(ORG, 'S-1'), record(ORG, 'S-2')], SYS)).toMatchObject({ status: 'completed', succeeded: 2 })
    expect(await counts()).toEqual(once)

    // A status the source moved is a case transition: the importer holds no case authority for it, so the case-domain guard refuses
    // it and the record is held for review naming the status. Nothing of it is written; the case keeps its status and history.
    const moved = await importAs(ORG, [record(ORG, 'S-1', { status: 'investigating', title: 'Retitled with the move' })], SYS)
    expect(moved).toMatchObject({ status: 'failed', failed: 1 })
    const [s1] = await rows(`SELECT id::text id, status, title FROM grievances WHERE organization_id = $1 AND source_system = $2 AND external_case_id = 'S-1'`, [ORG, SYS])
    expect(s1).toMatchObject({ status: 'filed', title: 'Case S-1' })
    expect(await rows(`SELECT count(*)::int n FROM grievance_events WHERE grievance_id = $1`, [s1.id])).toEqual([{ n: 0 }])
    const [heldMove] = await items(moved.batchId)
    expect(heldMove).toMatchObject({ external_case_id: 'S-1', reason_code: 'REIMPORT_CONFLICT',
      detail: { holds: [{ reason: 'REIMPORT_CONFLICT', detail: { element: 'case', differences: ['status', 'title'], authority: 'CASE_TRANSITION_AUTHORITY_REQUIRED' } }] } })
    expect(await decide(heldMove.id, 'keep_platform')).toMatchObject({ state: 'resolved' })

    // The platform changes both cases after their import; a re-import of either is held, naming the source-owned fields it would change.
    await admin.query(`UPDATE grievances SET title = 'Platform title', updated_at = imported_at + interval '1 minute' WHERE organization_id = $1 AND source_system = $2`, [ORG, SYS])
    const conflict = await importAs(ORG, [record(ORG, 'S-1', { title: 'Source title' }), record(ORG, 'S-2', { title: 'Source title' })], SYS)
    expect(conflict).toMatchObject({ status: 'failed', failed: 2 })
    const [c1, c2] = await items(conflict.batchId)
    expect(c1).toMatchObject({ external_case_id: 'S-1', reason_code: 'REIMPORT_CONFLICT', detail: { holds: [{ reason: 'REIMPORT_CONFLICT', detail: { element: 'case', differences: ['title'] } }] } })
    expect(await decide(c1.id, 'keep_platform')).toMatchObject({ state: 'resolved' })
    await decide(c2.id, 'replay')
    const replay = await runAs(REVIEWER, ORG, () => reconciliation!.replayReconciliationItems({ organizationId: ORG, subjectBatchId: conflict.batchId, sourceSystem: SYS, replayedBy: REVIEWER }))
    expect(replay).toMatchObject({ status: 'completed', succeeded: 1 })
    expect(await rows(`SELECT external_case_id, title FROM grievances WHERE organization_id = $1 AND source_system = $2 ORDER BY 1`, [ORG, SYS]))
      .toEqual([{ external_case_id: 'S-1', title: 'Platform title' }, { external_case_id: 'S-2', title: 'Source title' }])
    // The values the reviewer's replay overwrote are kept: a reversal can restore them.
    expect((await rows(`SELECT prior_state FROM ue_ingestion_record_provenance WHERE batch_id = $1`, [replay.batchId]))[0].prior_state).toMatchObject({ title: 'Platform title' })
  })

  it('leaves nothing of an import that does not complete its transaction, and resumes an interrupted batch only for the records that never settled', async () => {
    const SYS = 'interrupted-system'
    await expect(run(ORG, async () => {
      await ingest!.ingestGrievanceBatch([record(ORG, 'X-1')] as never, options(ORG, SYS))
      throw new Error('process interrupted')
    })).rejects.toThrow('process interrupted')
    expect(await rows(`SELECT count(*)::int n FROM ingestion_batches WHERE organization_id = $1 AND source_system = $2`, [ORG, SYS])).toEqual([{ n: 0 }])
    expect(await rows(`SELECT count(*)::int n FROM grievances WHERE organization_id = $1 AND source_system = $2`, [ORG, SYS])).toEqual([{ n: 0 }])

    // A number already used elsewhere stops the batch at its second record; the third is never reached.
    expect(await importAs(OTHER, [record(OTHER, 'BLOCK-1', { grievance_number: `GN-INT-${sfx}` })], SYS)).toMatchObject({ succeeded: 1 })
    const source = [record(ORG, 'I-1'), record(ORG, 'I-2', { grievance_number: `GN-INT-${sfx}` }), record(ORG, 'I-3')]
    const interrupted = await run(ORG, () => ingest!.ingestGrievanceBatch(source as never, { ...options(ORG, SYS), continueOnError: false }))
    expect(interrupted).toMatchObject({ succeeded: 1, failed: 1 })
    const before = await run(ORG, () => verification!.verifyImportBatch(interrupted.batchId))
    expect(before.checks.find((c) => c.check === 'records_unaccounted')).toMatchObject({ count: 2 })

    await expect(run(ORG, () => reconciliation!.resumeIngestionBatch(interrupted.batchId, [record(ORG, 'I-1')] as never, options(ORG, SYS))))
      .rejects.toThrow('INGESTION_RESUME_RECORDS_MISMATCH')
    await admin.query(`UPDATE grievances SET grievance_number = grievance_number || '-moved' WHERE organization_id = $1 AND external_case_id = 'BLOCK-1'`, [OTHER])
    const resumed = await run(ORG, () => reconciliation!.resumeIngestionBatch(interrupted.batchId, source as never, options(ORG, SYS)))
    expect(resumed).toMatchObject({ status: 'completed', succeeded: 2, totalRecords: 2 })
    expect(await rows(`SELECT record_index, external_id FROM ingestion_records WHERE batch_id = $1 ORDER BY 1`, [resumed.batchId]))
      .toEqual([{ record_index: 1, external_id: 'I-2' }, { record_index: 2, external_id: 'I-3' }])
    expect(await rows(`SELECT kind, subject_batch_id::text subject FROM ue_ingestion_batch_manifests WHERE batch_id = $1`, [resumed.batchId])).toEqual([{ kind: 'resume', subject: interrupted.batchId }])
    const after = await run(ORG, () => verification!.verifyImportBatch(interrupted.batchId))
    expect(after.checks.find((c) => c.check === 'records_unaccounted')).toBeUndefined()
    await expect(run(ORG, () => reconciliation!.resumeIngestionBatch(interrupted.batchId, source as never, options(ORG, SYS)))).rejects.toThrow('INGESTION_RESUME_NOTHING_LEFT')
    expect(await rows(`SELECT count(*)::int n FROM grievances WHERE organization_id = $1 AND source_system = $2`, [ORG, SYS])).toEqual([{ n: 3 }])
  })

  it('reverses a batch once, by another administrator: restores what it changed, leaves platform changes alone, and never closes a case without case authority', async () => {
    const SYS = 'reversal-system'
    await importAs(ORG, [record(ORG, 'RV-3')], SYS)
    const subject = await importAs(ORG, [
      record(ORG, 'RV-1', { documents: [{ external_id: 'RVD-1', name: 'Imported letter.pdf', file_type: 'pdf' }] }),
      record(ORG, 'RV-3', { title: 'Retitled by the source', description: 'Redescribed by the source' }),
      record(ORG, 'RV-4'),
    ], SYS)
    expect(subject.errors).toEqual([])
    expect(subject).toMatchObject({ status: 'completed', succeeded: 3 })
    await admin.query(`UPDATE grievances SET title = 'Worked on in the platform', updated_at = imported_at + interval '1 minute' WHERE organization_id = $1 AND source_system = $2 AND external_case_id = 'RV-4'`, [ORG, SYS])

    await expect(run(ORG, () => reconciliation!.reverseIngestionBatch({ organizationId: ORG, subjectBatchId: subject.batchId, reason: 'Wrong extract', reversedBy: IMPORTER })))
      .rejects.toThrow('INGESTION_REVERSAL_REVIEWER_REQUIRED')
    const reversed = await runAs(REVIEWER, ORG, () => reconciliation!.reverseIngestionBatch({ organizationId: ORG, subjectBatchId: subject.batchId, reason: 'Wrong extract', reversedBy: REVIEWER }))
    // The case it updated is restored; the case the platform worked on is retained; withdrawing the case it created is a closure,
    // a transition that needs the case's own authority: the guard refuses the administrator and the case is reported, untouched.
    expect(reversed).toMatchObject({ withdrawn: [], restored: ['RV-3'], retained: ['RV-4'], refused: [{ externalCaseId: 'RV-1', reason: 'CASE_TRANSITION_AUTHORITY_REQUIRED' }], documentsRetired: 0 })
    const cases = await rows(`SELECT external_case_id, status, title, description FROM grievances WHERE organization_id = $1 AND source_system = $2 ORDER BY 1`, [ORG, SYS])
    expect(cases.map((c) => [c.external_case_id, c.status, c.title])).toEqual([
      ['RV-1', 'filed', 'Case RV-1'], ['RV-3', 'filed', 'Case RV-3'], ['RV-4', 'filed', 'Worked on in the platform'],
    ])
    expect(cases[1].description).toBe('Description of case RV-3')
    expect((await rows(`SELECT deleted_at IS NULL kept FROM documents WHERE organization_id = $1 AND external_document_id = 'RVD-1'`, [ORG]))[0].kept).toBe(true)
    expect(await rows(`SELECT record_index, external_id, status, error_message FROM ingestion_records WHERE batch_id = $1 ORDER BY 1`, [reversed.batchId])).toEqual([
      { record_index: 0, external_id: 'RV-1', status: 'skipped', error_message: 'CASE_TRANSITION_AUTHORITY_REQUIRED' },
      { record_index: 1, external_id: 'RV-3', status: 'succeeded', error_message: 'RESTORED' },
      { record_index: 2, external_id: 'RV-4', status: 'skipped', error_message: 'RETAINED_CHANGED_SINCE_IMPORT' },
    ])
    expect(await rows(`SELECT kind, subject_batch_id::text subject, outcome, outcome_digest IS NOT NULL digested FROM ue_ingestion_batch_manifests WHERE batch_id = $1`, [reversed.batchId]))
      .toEqual([{ kind: 'reversal', subject: subject.batchId, outcome: 'partial', digested: true }])
    await expect(runAs(REVIEWER, ORG, () => reconciliation!.reverseIngestionBatch({ organizationId: ORG, subjectBatchId: subject.batchId, reason: 'Again', reversedBy: REVIEWER })))
      .rejects.toThrow('INGESTION_ALREADY_REVERSED')
    // The reversal is not complete while the case it could not withdraw still stands: only its authorized handler can withdraw it.
    const reversalCheck = await run(ORG, () => verification!.verifyImportBatch(reversed.batchId))
    expect(reversalCheck.checks.find((c) => c.check === 'reversal_awaiting_case_authority')).toMatchObject({ severity: 'error', count: 1 })
    expect((await rows(`SELECT details FROM public.audit_logs WHERE organization_id = $1 AND action = 'ingestion.batch.reversed' AND resource_id = $2`, [ORG, subject.batchId]))[0].details)
      .toMatchObject({ reversalBatchId: reversed.batchId, withdrawn: 0, restored: 1, retained: ['RV-4'], refused: [{ externalCaseId: 'RV-1', reason: 'CASE_TRANSITION_AUTHORITY_REQUIRED' }] })
  })

  it('puts back the documents a re-import changed, retires the ones it added, and names the history that stays (MIG-11)', async () => {
    const SYS = 'reversal-documents'
    const LETTER = { external_id: 'RD-LETTER', name: 'Letter.pdf', file_type: 'pdf', file_url: 'source://letter-1', confidentiality_label: 'INTERNAL' }
    const mapping: Extra = { valueMapping: { confidentiality: { INTERNAL: 'team_confidential', SECRET: 'highly_sensitive' } } as never }
    const documents = () => rows(`SELECT external_document_id id, name, file_url, privacy_label, deleted_at IS NULL live FROM documents WHERE organization_id = $1 AND source_system = $2 ORDER BY 1`, [ORG, SYS])
    expect((await importAs(ORG, [record(ORG, 'RD-1', { documents: [LETTER] })], SYS, mapping)).errors).toEqual([])
    const original = await documents()
    expect(original).toEqual([expect.objectContaining({ id: 'RD-LETTER', name: 'Letter.pdf', file_url: 'source://letter-1', live: true })])

    const subject = await importAs(ORG, [record(ORG, 'RD-1', {
      title: 'Retitled',
      documents: [{ ...LETTER, name: 'Renamed.pdf', file_url: 'source://letter-2', confidentiality_label: 'SECRET' }, { external_id: 'RD-ADDED', name: 'Added.pdf', file_type: 'pdf', file_url: 'source://added' }],
      timeline: [{ date: '2026-01-12', action: 'meeting', actor: 'Source' }],
    })], SYS, mapping)
    expect(subject.errors).toEqual([])
    expect((await documents()).map((d) => [d.id, d.name, d.privacy_label, d.live])).toEqual([['RD-ADDED', 'Added.pdf', 'team_confidential', true], ['RD-LETTER', 'Renamed.pdf', 'highly_sensitive', true]])

    const reversed = await runAs(REVIEWER, ORG, () => reconciliation!.reverseIngestionBatch({ organizationId: ORG, subjectBatchId: subject.batchId, reason: 'Wrong extract', reversedBy: REVIEWER }))
    expect(reversed).toMatchObject({
      restored: ['RD-1'], documentsRestored: 1, documentsRetired: 1, documentsRetained: [],
      historyKept: [{ externalCaseId: 'RD-1', timelineEvents: 1, documentLinks: 0, documentVersions: 0 }],
    })
    const after = await documents()
    expect(after.find((d) => d.id === 'RD-LETTER')).toEqual(original[0])
    expect(after.find((d) => d.id === 'RD-ADDED')?.live).toBe(false)
    expect(await rows(`SELECT error_message FROM ingestion_records WHERE batch_id = $1`, [reversed.batchId])).toEqual([{ error_message: 'RESTORED_HISTORY_KEPT' }])
    const check = await run(ORG, () => verification!.verifyImportBatch(reversed.batchId))
    expect(check.checks.find((c) => c.check === 'reversal_history_kept')).toMatchObject({ severity: 'warning', count: 1, details: ['RD-1'] })
    // The event the reversed import added is still on file, and every reader is told that its import was reversed.
    const { readImportedHistory } = await import('@/lib/cases/imported-history')
    const [{ id: restored }] = await rows(`SELECT id::text id FROM grievances WHERE organization_id = $1 AND external_case_id = 'RD-1'`, [ORG])
    const history = await run(ORG, () => readImportedHistory(state.tx as never, ORG, restored))
    const added = history.filter((entry) => entry.importReversedAt !== null)
    expect(added.map((entry) => entry.kind).sort()).toEqual(['confidentiality_label', 'event'])
    expect(added.find((entry) => entry.kind === 'event')).toMatchObject({ value: { action: 'meeting', actor: 'Source', notes: 'meeting event' }, importReversedAt: expect.stringMatching(/^2\d{3}-/) })
    expect(history.filter((entry) => entry.importReversedAt === null).map((entry) => entry.value.mapped)).toEqual(['team_confidential'])
    expect((await rows(`SELECT details FROM public.audit_logs WHERE organization_id = $1 AND action = 'ingestion.batch.reversed' AND resource_id = $2`, [ORG, subject.batchId]))[0].details)
      .toMatchObject({ documentsRestored: 1, documentsRetired: 1, historyKept: [{ externalCaseId: 'RD-1' }] })
  })

  it('leaves alone a document changed since, or still carried by a case that was not reversed', async () => {
    const SYS = 'reversal-shared'
    const shared = { external_id: 'RS-SHARED', name: 'Shared.pdf', file_type: 'pdf', file_url: 'source://shared' }
    const own = { external_id: 'RS-OWN', name: 'Own.pdf', file_type: 'pdf', file_url: 'source://own' }
    await importAs(ORG, [record(ORG, 'RS-1'), record(ORG, 'RS-2')], SYS)
    const subject = await importAs(ORG, [record(ORG, 'RS-1', { title: 'One', documents: [shared, own] }), record(ORG, 'RS-2', { title: 'Two', documents: [shared] })], SYS)
    expect(subject.errors).toEqual([])
    await admin.query(`UPDATE grievances SET title = 'Worked on', updated_at = imported_at + interval '1 minute' WHERE organization_id = $1 AND source_system = $2 AND external_case_id = 'RS-2'`, [ORG, SYS])
    await admin.query(`UPDATE documents SET name = 'Corrected.pdf', updated_at = imported_at + interval '1 minute' WHERE organization_id = $1 AND external_document_id = 'RS-OWN'`, [ORG])
    const reversed = await runAs(REVIEWER, ORG, () => reconciliation!.reverseIngestionBatch({ organizationId: ORG, subjectBatchId: subject.batchId, reason: 'Wrong extract', reversedBy: REVIEWER }))
    expect(reversed).toMatchObject({ restored: ['RS-1'], retained: ['RS-2'], documentsRetired: 0, documentsRestored: 0 })
    expect([...reversed.documentsRetained].sort()).toEqual(['RS-OWN', 'RS-SHARED'])
    expect(await rows(`SELECT external_document_id id, name, deleted_at IS NULL live FROM documents WHERE organization_id = $1 AND source_system = $2 ORDER BY 1`, [ORG, SYS]))
      .toEqual([{ id: 'RS-OWN', name: 'Corrected.pdf', live: true }, { id: 'RS-SHARED', name: 'Shared.pdf', live: true }])
  })

  it('lets the case\'s assigned handler complete what an import and a reversal may not: the held status move, and the withdrawal (INT-14, MIG-04, MIG-11)', async () => {
    const SYS = 'authorized-lifecycle'
    const TREASURER = `treasurer-${sfx}`
    const ASSIGNER = `assigner-${sfx}`
    const HANDLER = `handler-${sfx}`
    await seedDeclaredCanonicalActor(admin, TREASURER, ORG, 'secretary_treasurer')
    await seedDeclaredCanonicalActor(admin, ASSIGNER, ORG, 'chief_steward')
    await seedDeclaredCanonicalActor(admin, HANDLER, ORG, 'steward')
    const { drizzleExecutor } = await import('@/lib/authority/store/route-adapter')
    const { activeMembershipSource } = await import('@/lib/authority/store/active-membership-source')
    const { requestIssuanceApproval, issueMandate, acceptInstrument, assignCase } = await import('@/lib/authority/store/lifecycle')
    const { recordApprovalDecision } = await import('@/lib/authority/store/mutations')
    const { adoptGuardedIssuanceRule } = await import('../../scripts/bootstrap-v2/runtime-guarded-case-fixtures')
    const { DEFAULT_ISSUANCE_TEMPLATES } = await import('@/lib/authority/issuance')
    const deps = { memberships: activeMembershipSource }
    const who = (userId: string) => ({ userId, organizationId: ORG })
    const within = <T,>(principal: { userId: string; organizationId: string }, operation: (tx: never, exec: never) => Promise<T>) =>
      runAs(principal.userId, principal.organizationId, () => operation(state.tx as never, drizzleExecutor(state.tx as RLSTx) as never)) as Promise<T>
    const executives = [PROPOSER, APPROVER, TREASURER]
    // The real case-authority ceremony: the issuance rules are adopted by the executives, a supervisory mandate over the case is
    // issued, approved and accepted by the assigner, who assigns the case to the handler.
    for (const [domain, operation] of [['supervisory', 'issue'], ['case_assignment', 'issue']] as const) {
      const { rationale: _rationale, ...template } = DEFAULT_ISSUANCE_TEMPLATES.find((t) => t.domain === domain && t.operation === operation)!
      await adoptGuardedIssuanceRule(within as never, { organizationId: ORG, executives: executives.map(who) } as never, template)
    }
    const assignHandler = async (caseId: string) => {
      const mandateId = randomUUID()
      const mandate = { id: mandateId, instrumentId: mandateId, organizationId: ORG, issuerUserId: PROPOSER, holderUserId: ASSIGNER, kind: 'supervisory' as const,
        powers: ['read', 'assign'], scope: { resourceIds: [caseId] }, sourceInstrument: `Import lifecycle proof ${mandateId}`,
        effectiveAt: new Date(Date.now() - 60_000), expiresAt: new Date(Date.now() + 86_400_000) }
      const approval = await within(who(PROPOSER), (_tx, exec) => requestIssuanceApproval(exec, deps as never, { ...mandate, namedApproverIds: [APPROVER] }))
      await within(who(APPROVER), (_tx, exec) => recordApprovalDecision(exec, deps as never, { organizationId: ORG, approvalRequestId: approval, approverUserId: APPROVER, decision: 'approved' }))
      await within(who(PROPOSER), (_tx, exec) => issueMandate(exec, deps as never, { ...mandate, approvalRequestId: approval }))
      await within(who(ASSIGNER), (_tx, exec) => acceptInstrument(exec, { organizationId: ORG, instrumentType: 'mandate', instrumentId: mandateId, holderUserId: ASSIGNER }))
      await within(who(ASSIGNER), (_tx, exec) => assignCase(exec, deps as never, { organizationId: ORG, issuerUserId: ASSIGNER, caseId, assigneeUserId: HANDLER, effectiveAt: new Date(Date.now() - 60_000) }))
    }
    // The handler moves the case as the status route does: the transition, its event and its audit, in the handler's own session.
    const transition = (userId: string, caseId: string, from: string, to: string) => runAs(userId, ORG, async () => {
      await (state.tx as RLSTx).execute(sql`UPDATE grievances SET status = ${to}, updated_at = now() WHERE id = ${caseId}::uuid AND organization_id = ${ORG}::uuid`)
      await ingest!.recordStatusTransition(state.tx as never, ORG, caseId, userId, from, to, { via: 'case_handler', dispositionBasis: 'ordinary' })
    })

    const created = await importAs(ORG, [record(ORG, 'AU-1'), record(ORG, 'AU-2')], SYS)
    expect(created).toMatchObject({ status: 'completed', succeeded: 2 })
    const caseOf = async (external: string) => (await rows(`SELECT id::text id, status FROM grievances WHERE organization_id = $1 AND source_system = $2 AND external_case_id = $3`, [ORG, SYS, external]))[0]
    const [au1, au2] = [await caseOf('AU-1'), await caseOf('AU-2')]

    // The re-import may not move AU-2's status; it is held. The administrator cannot move it either.
    const moved = await importAs(ORG, [record(ORG, 'AU-2', { status: 'investigating' })], SYS)
    expect(moved).toMatchObject({ status: 'failed', failed: 1 })
    await expect(transition(IMPORTER, au2.id, 'filed', 'investigating')).rejects.toThrow()
    await assignHandler(au2.id)
    await transition(HANDLER, au2.id, 'filed', 'investigating')
    expect((await caseOf('AU-2')).status).toBe('investigating')
    // The handler's move is a platform change since the import: the same re-import is held, now with nothing left to change, and
    // a reviewer settles it by keeping the platform's values. It writes nothing; the one status event is the handler's.
    const again = await importAs(ORG, [record(ORG, 'AU-2', { status: 'investigating' })], SYS)
    expect(again).toMatchObject({ status: 'failed', failed: 1 })
    const [settle] = await items(again.batchId)
    expect(settle).toMatchObject({ external_case_id: 'AU-2', reason_code: 'REIMPORT_CONFLICT', detail: { holds: [{ reason: 'REIMPORT_CONFLICT', detail: { element: 'case', differences: [] } }] } })
    expect(await decide(settle.id, 'keep_platform')).toMatchObject({ state: 'resolved' })
    expect((await caseOf('AU-2')).status).toBe('investigating')
    expect((await rows(`SELECT count(*)::int n FROM grievance_events WHERE grievance_id = $1 AND event_type = 'status_changed'`, [au2.id]))[0].n).toBe(1)

    // The reversal cannot withdraw AU-1 and is not complete; once the case's handler withdraws it, the reversal verifies.
    const reversed = await runAs(REVIEWER, ORG, () => reconciliation!.reverseIngestionBatch({ organizationId: ORG, subjectBatchId: created.batchId, reason: 'Wrong extract', reversedBy: REVIEWER }))
    expect(reversed.refused.map((r) => r.externalCaseId)).toContain('AU-1')
    expect((await run(ORG, () => verification!.verifyImportBatch(reversed.batchId))).checks.find((c) => c.check === 'reversal_awaiting_case_authority')).toBeDefined()
    await assignHandler(au1.id)
    await transition(HANDLER, au1.id, 'filed', 'withdrawn')
    expect((await run(ORG, () => verification!.verifyImportBatch(reversed.batchId))).checks.find((c) => c.check === 'reversal_awaiting_case_authority')).toBeUndefined()
    expect((await rows(`SELECT count(*)::int n FROM public.audit_logs WHERE organization_id = $1 AND action = 'grievance.status_change' AND resource_id = ANY($2::text[]) AND user_id = $3`, [ORG, [au1.id, au2.id], HANDLER]))[0].n).toBe(2)
  })

  it('refuses every reconciliation, replay, resume and reversal across organizations, and hides another organization\'s held records and history', async () => {
    const [anyItem] = await items(heldBatch)
    // The other organization lists only its own held records, never this organization's.
    const foreignList = await run(OTHER, () => reconciliation!.listReconciliationItems(OTHER))
    if (foreignList.length) expect(await rows(`SELECT DISTINCT organization_id::text org FROM ue_ingestion_reconciliation_items WHERE id = ANY($1::uuid[])`, [foreignList.map((i) => i.id)])).toEqual([{ org: OTHER }])
    expect(foreignList.some((i) => i.batchId === heldBatch)).toBe(false)
    await expect(run(OTHER, () => reconciliation!.openReconciliationItemForReview({ organizationId: OTHER, itemId: anyItem.id, viewedBy: IMPORTER }))).rejects.toThrow('RECONCILIATION_ITEM_NOT_FOUND')
    await expect(run(OTHER, () => reconciliation!.decideReconciliationItem({ organizationId: OTHER, itemId: anyItem.id, decision: 'reject', reason: 'Not ours', operationId: randomUUID(), decidedBy: IMPORTER })))
      .rejects.toThrow('RECONCILIATION_ITEM_NOT_FOUND')
    await expect(run(OTHER, () => reconciliation!.replayReconciliationItems({ organizationId: OTHER, subjectBatchId: heldBatch, sourceSystem: 'history-system', replayedBy: IMPORTER })))
      .rejects.toThrow('RECONCILIATION_NOTHING_TO_REPLAY')
    await expect(run(OTHER, () => reconciliation!.reverseIngestionBatch({ organizationId: OTHER, subjectBatchId: heldBatch, reason: 'Not ours', reversedBy: IMPORTER })))
      .rejects.toThrow('INGESTION_BATCH_NOT_FOUND')
    // Under the other organization's row-level security, this organization's items and artefacts do not exist, even by id.
    expect(await run(OTHER, async () => (await state.tx as { execute: (q: unknown) => Promise<unknown[]> }).execute(sql`SELECT
      (SELECT count(*)::int FROM ue_ingestion_reconciliation_items WHERE batch_id = ${heldBatch}::uuid) items,
      (SELECT count(*)::int FROM ue_ingestion_historical_artefacts WHERE batch_id = ${heldBatch}::uuid) artefacts`)))
      .toEqual([{ items: 0, artefacts: 0 }])
    // The owner's read of a retained source is audited.
    const opened = await runAs(REVIEWER, ORG, () => reconciliation!.openReconciliationItemForReview({ organizationId: ORG, itemId: anyItem.id, viewedBy: REVIEWER }))
    expect(opened.sourcePayload).toEqual(record(ORG, 'H-2', { legacy_score: 7 }))
    // Two audited reads of this item: the first test's and this one.
    expect((await rows(`SELECT count(*)::int n FROM public.audit_logs WHERE organization_id = $1 AND action = 'ingestion.reconciliation.source_viewed' AND resource_id = $2`, [ORG, anyItem.id]))[0].n).toBe(2)
    // A retained source whose ciphertext does not decrypt to the fingerprinted record is refused, never imported.
    const [other] = (await items(heldBatch)).filter((i) => i.id !== anyItem.id && i.source_ciphertext !== 'expired:retention-v1')
    await admin.query(`ALTER TABLE ue_ingestion_reconciliation_items DISABLE TRIGGER ue_ingestion_reconciliation_guard`)
    try {
      await admin.query(`UPDATE ue_ingestion_reconciliation_items SET source_ciphertext = $2 WHERE id = $1`, [other.id, anyItem.source_ciphertext])
    } finally {
      await admin.query(`ALTER TABLE ue_ingestion_reconciliation_items ENABLE TRIGGER ue_ingestion_reconciliation_guard`)
    }
    await expect(runAs(REVIEWER, ORG, () => reconciliation!.openReconciliationItemForReview({ organizationId: ORG, itemId: other.id, viewedBy: REVIEWER }))).rejects.toThrow('RECONCILIATION_SOURCE_INTEGRITY')
  })
})
