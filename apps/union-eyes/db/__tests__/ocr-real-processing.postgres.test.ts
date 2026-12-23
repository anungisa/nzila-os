/** Actual canonical sessions/kernel, PostgreSQL and Tesseract on declared
 * synthetic source bytes. Only request/transaction and object transport use
 * the existing native fixture adapters. The CPU barrier calls the REAL
 * extractor after admission; no permission, identity or OCR result is mocked.
 * One genuine bridge is deliberately held across both short transactions. Real
 * HTTP middleware may rebind a second bridge from the original parent cookie;
 * these native refusal statuses do not qualify that served session lifecycle.
 * Not served HTTP, Azure, or institutional qualification.
 */
import { createHash, randomUUID } from 'node:crypto'
import pg from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { syntheticOcrDocument } from '../../tests/fixtures/ocr-documents'
import { drizzleExecutor } from '@/lib/authority/store/route-adapter'
import { activeMembershipSource } from '@/lib/authority/store/active-membership-source'
import { assignCase, revokeCaseAssignment } from '@/lib/authority/store/lifecycle'
import { DEFAULT_ISSUANCE_TEMPLATES } from '@/lib/authority/issuance'
import { adoptGuardedIssuanceRule, type GuardedWithin } from '../../scripts/bootstrap-v2/runtime-guarded-case-fixtures'
import { establishNativeCaseAssignment } from './native-case-authority-fixture'
import { currentCanonicalRequest } from '@/lib/auth/canonical-request-scope'
import { withCanonicalTenantScope } from '@/lib/db/canonical-transaction-scope'
import { installNativeBusinessContext, nativeActionUrl } from '../../scripts/runtime/native-canonical-fixture'
import { sanitizedBindingError } from '@/lib/db/binding-error'
import { revokeSession } from '@nzila/platform-auth/password'
import { loadCurrentDocumentAuthorityContextIn, resolveCurrentOcrAuthorityIn } from '@/lib/documents/ocr-authority'
import { kernelCaseAccess } from '@/lib/services/case-access-service'
import { decideTranscriptAccess, saveHumanRevision, publishTranscriptAsEvidence } from '@/lib/documents/transcripts'
import { caseDocumentReadDecisionsIn } from '@/lib/documents/case-document-read'
import { createNativeOcrModelFixture, NATIVE_OCR_MODEL_SPECIFIERS } from './native-ocr-model-fixture'

const state = vi.hoisted(() => ({
  bytes: new Map<string, Buffer>(),
  gate: null as null | { entered: () => void; continue: Promise<void> },
  actualResults: [] as string[],
  actualAttempts: 0,
  requestBridgeSha256: null as string | null,
  modelFixture: null as null | ReturnType<typeof createNativeOcrModelFixture>,
  tenant: null as null | ((context: { organizationId: string }, work: (tx: RLSTx) => Promise<unknown>) => Promise<unknown>),
}))
// The production helper resolves its models through process.getBuiltinModule, before any test body runs. Only that helper's two model
// resolutions use the owned installed fixture; every other module and specifier uses the genuine defaults.
vi.hoisted(() => {
  const genuine = process.getBuiltinModule.bind(process) as (id: string) => unknown
  process.getBuiltinModule = ((id: string) => {
    const builtin = genuine(id)
    if (id !== 'node:module') return builtin
    const actual = builtin as typeof import('node:module')
    return { ...actual, createRequire: (from: Parameters<typeof actual.createRequire>[0]) => {
      const require = actual.createRequire(from)
      if (String(from).endsWith('/lib/documents/ocr-language-data.ts')) {
        const resolve = require.resolve.bind(require)
        require.resolve = Object.assign((specifier: string, options?: Parameters<typeof resolve>[1]) =>
          state.modelFixture && NATIVE_OCR_MODEL_SPECIFIERS.includes(specifier)
            ? state.modelFixture.resolve(specifier) : resolve(specifier, options), { paths: require.resolve.paths })
      }
      return require
    } }
  }) as typeof process.getBuiltinModule
})
vi.mock('@/db/db', async () => ({ db: (await import('./native-route-harness')).ambientDb }))
vi.mock('@/lib/db/with-rls-context', () => ({ withRLSContext: (context: { organizationId: string }, work: (tx: RLSTx) => Promise<unknown>) => {
  if (!state.tenant) throw Error('ACTUAL_NATIVE_OCR_TRANSACTION_ADAPTER_REQUIRED')
  return state.tenant(context, work)
} }))
vi.mock('@/lib/api/with-api', async () => ({ withApi: (await import('./native-route-harness')).emulatedWithApi }))
vi.mock('@/lib/blob-client', () => ({
  computeSha256: (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex'),
  downloadBuffer: async (_container: string, key: string) => {
    const bytes = state.bytes.get(key)
    if (!bytes) throw Error('OWNED_SYNTHETIC_SOURCE_MISSING')
    return Buffer.from(bytes)
  },
}))
vi.mock('@/lib/documents/ocr-extract', async original => {
  const actual = await original<typeof import('@/lib/documents/ocr-extract')>()
  return { ...actual, extractTextFromBytes: async (...args: Parameters<typeof actual.extractTextFromBytes>) => {
    const gate = state.gate
    if (gate) {
      const request = currentCanonicalRequest()
      if (!request) throw Error('ACTUAL_ORIGINAL_OCR_REQUEST_REQUIRED')
      // Private in-memory hash only. Never retain or log its bearer.
      state.requestBridgeSha256 = createHash('sha256').update(request.binding.sessionToken).digest('hex')
      gate.entered(); await gate.continue
    }
    state.actualAttempts += 1
    try {
      const result = await actual.extractTextFromBytes(...args)
      state.actualResults.push(createHash('sha256').update(result.text).digest('hex'))
      return result
    } catch (error) { state.modelFixture?.observeFailure(error); throw error }
  } }
})
const { harness, RUNTIME_ROLE } = await import('./native-route-harness')
const { POST: processOcr } = await import('@/app/api/documents/[id]/ocr/route')
const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex')
let db: pg.Client
let runtimePool: pg.Pool
type Actor = { userId: string; organizationId: string }
const within: GuardedWithin = (actor, work) => harness.tenant(RUNTIME_ROLE, actor.organizationId, actor.userId,
  tx => work(tx as unknown as RLSTx, drizzleExecutor(tx as unknown as RLSTx)))
const call = (actor: Actor, documentId: string) => (processOcr as unknown as (ctx: unknown) => Promise<Response>)({
  ...actor, params: { id: documentId }, request: new Request('http://localhost/api/documents/' + documentId + '/ocr', { method: 'POST' }),
})
beforeAll(async () => {
  if (!process.env.UE_AUTHORITY_COMBINED_URL) throw Error('OWNED_NATIVE_OCR_DATABASE_REQUIRED_NO_SKIP')
  db = await harness.start(process.env.UE_AUTHORITY_COMBINED_URL)
  runtimePool = new pg.Pool({ connectionString: nativeActionUrl(RUNTIME_ROLE, process.env.UE_AUTHORITY_COMBINED_URL), max: 2 })
  state.tenant = async (context, work) => {
    const request = currentCanonicalRequest({ organizationId: context.organizationId })
    if (!request) throw Error('ORIGINAL_CANONICAL_REQUEST_REQUIRED')
    const client = await runtimePool.connect()
    try {
      return await drizzle(client).transaction(async transaction => {
        const tx = transaction as unknown as RLSTx
        await client.query('SET LOCAL ROLE union_eyes_runtime')
        await client.query('SET LOCAL search_path=pg_catalog,public,pg_temp')
        // Reinstall the SAME genuine original request binding; never mint a
        // replacement session after the processor barrier or a revocation.
        try { await installNativeBusinessContext(statement => tx.execute(statement), request.binding) }
        catch (error) { throw sanitizedBindingError(error) }
        return withCanonicalTenantScope(tx, request.binding, work)
      })
    } finally { client.release() }
  }
}, 120_000)
afterAll(async () => { state.gate = null; state.tenant = null; await runtimePool?.end(); await harness.stop(); await db?.end() })

async function fixture(locale: 'en-CA' | 'fr-CA' = 'en-CA', grantOnly = false, sourceBytes?: Buffer) {
  const organizationId = randomUUID(), caseId = randomUUID(), documentId = randomUUID(), versionId = randomUUID(), intakeId = randomUUID()
  await db.query(`INSERT INTO organizations(id,name,slug,organization_type,hierarchy_path,hierarchy_level,sectors,clc_affiliated,member_count,active_member_count,settings,features_enabled,status,created_at,updated_at,remittance_day)
    VALUES($1,'Synthetic real OCR',$2,'local','{}',0,'{}',false,0,0,'{}','{}','active',now(),now(),1)`, [organizationId, 'ocr-' + organizationId])
  const actor = async (role: string) => { const userId = randomUUID(); await harness.setRole(userId, organizationId, role); return { userId, organizationId } }
  const member = await actor('member'), handler = await actor('steward'), assigner = await actor('chief_steward')
  const executives: [Actor, Actor, Actor] = [await actor('president'), await actor('vice_president'), await actor('secretary_treasurer')]
  await db.query(`INSERT INTO grievances(id,organization_id,grievance_number,type,status,title,description,created_by,represented_member_user_id,is_group_grievance)
    VALUES($1,$2,$3,'individual','draft','Synthetic OCR source','No actual person or dispute',$4,$5,false)`, [caseId, organizationId, 'OCR-' + caseId, member.userId, member.userId])
  const caseOwner = grantOnly ? await actor('steward') : handler
  const relationshipId = await establishNativeCaseAssignment({ within, organizationId, executives, assigner, assignee: caseOwner, caseId })
  if (grantOnly) {
    await within(assigner, (_tx, exec) => assignCase(exec, { memberships: activeMembershipSource }, {
      organizationId, issuerUserId: assigner.userId, caseId, assigneeUserId: handler.userId,
      relation: 'collaborator', permissions: ['read', 'read_internal'], effectiveAt: new Date(Date.now() - 60_000),
    }))
    expect(await within(handler, tx => kernelCaseAccess(tx, { organizationId, grievanceId: caseId, userId: handler.userId })))
      .toMatchObject({ canViewCase: true, canProcessOcr: false, isPrimaryOwner: false })
  }
  const template = DEFAULT_ISSUANCE_TEMPLATES.find(row => row.domain === 'case_assignment' && row.operation === 'revoke')
  if (!template) throw Error('EXISTING_NATIVE_REVOCATION_RULE_REQUIRED')
  const { rationale: _rationale, ...rule } = template
  await adoptGuardedIssuanceRule(within, { organizationId, member, officer: assigner, handler, executives,
    classes: [member, handler, executives[0]] }, rule)
  const source = { ...await syntheticOcrDocument(locale, locale === 'fr-CA'),
    ...(sourceBytes ? { bytes: sourceBytes, extension: 'png', mimeType: 'image/png' } : {}) }
  const key = `documents/${organizationId}/intake/${intakeId}/synthetic.${source.extension}`
  state.bytes.set(key, source.bytes)
  await db.query(`INSERT INTO documents(id,organization_id,name,title,filename,file_url,file_type,mime_type,uploaded_by,status,privacy_label,sha256)
    VALUES($1,$2,'Synthetic OCR','Synthetic OCR',$3,'https://invalid.local/never-issued',$4,$5,$6,'active',$8,$7)`,
  [documentId, organizationId, 'synthetic.' + source.extension, source.extension, source.mimeType, handler.userId, hash(source.bytes), grantOnly ? 'team_confidential' : 'case_restricted'])
  await db.query(`INSERT INTO document_versions(id,organization_id,document_id,version_no,storage_key,content_hash,uploaded_by)
    VALUES($1,$2,$3,1,$4,$5,$6)`, [versionId, organizationId, documentId, key, hash(source.bytes), handler.userId])
  await db.query(`INSERT INTO document_intakes(id,organization_id,principal_user_id,operation,storage_key,original_filename,mime_type,size_bytes,content_hash,status,object_state,expires_at)
    VALUES($1,$2,$3,'create_document',$4,$5,$6,$7,$8,'open','present',now()+interval '1 hour')`,
  [intakeId, organizationId, handler.userId, key, 'synthetic.' + source.extension, source.mimeType, source.bytes.length, hash(source.bytes)])
  await db.query("UPDATE document_intakes SET status='accepted',object_state='attached',accepted_at=now(),accepted_document_id=$2,accepted_version_id=$3 WHERE id=$1", [intakeId, documentId, versionId])
  let processingGrantId: string | null = null
  await db.query("INSERT INTO document_links(organization_id,document_id,linked_entity_type,linked_entity_id,linked_by) VALUES($1,$2,'grievance',$3,$4)", [organizationId, documentId, caseId, handler.userId])
  if (grantOnly) {
    processingGrantId = randomUUID()
    // Declared document-grant input, not proof of its issuance workflow. The
    // actual governed live case relationship is read-only and has NO kernel
    // OCR power: this explicit grant is the sole processing basis.
    await db.query(`INSERT INTO document_access_grants(id,organization_id,document_id,user_id,status,can_view,can_download,can_process_ocr,granted_by,expires_at)
      VALUES($1,$2,$3,$4,'active',true,true,true,$5,now()+interval '1 hour')`, [processingGrantId, organizationId, documentId, handler.userId, assigner.userId])
    const admitted = await within(handler, tx => resolveCurrentOcrAuthorityIn(tx, { organizationId, userId: handler.userId, documentId }))
    expect(admitted?.decision).toEqual({ allowed: true, basis: 'explicit_processing_grant' })
  }
  return { organizationId, caseId, documentId, versionId, relationshipId, processingGrantId, handler, assigner, source, key }
}
const revisions = (documentId: string) => db.query('SELECT version_id::text,state,text,text_hash,source_content_hash,language FROM document_transcript_revisions WHERE document_id=$1', [documentId])

it.each(['en-CA', 'fr-CA'] as const)('commits actual %s raster OCR only as an audited unverified exact-version revision', async locale => {
  const f = await fixture(locale), response = await call(f.handler, f.documentId)
  expect(response.status).toBe(200)
  const body = (await response.json()).data
  expect(body).toMatchObject({ documentId: f.documentId, versionId: f.versionId, state: 'machine_extraction', authoritative: false, reviewRequired: true, language: 'en+fr' })
  for (const expected of f.source.expected) expect(String(body.text).normalize('NFC')).toContain(expected)
  expect((await revisions(f.documentId)).rows).toEqual([expect.objectContaining({ version_id: f.versionId, text: body.text, text_hash: hash(body.text), source_content_hash: hash(f.source.bytes), language: 'en+fr' })])
  expect((await db.query("SELECT id FROM audit_logs WHERE organization_id=$1 AND resource_id=$2 AND action='document.ocr.extract'", [f.organizationId, f.documentId])).rows).toHaveLength(1)
  expect((await db.query('SELECT content_text,sha256 FROM documents WHERE id=$1', [f.documentId])).rows).toEqual([{ content_text: null, sha256: hash(f.source.bytes) }])
  const again = await call(f.handler, f.documentId)
  expect(again.status).toBe(200)
  expect((await again.json()).data).toMatchObject({ versionId: f.versionId, created: false, revisionNo: 1, text: body.text })
  expect((await revisions(f.documentId)).rows).toHaveLength(1)
  expect((await db.query("SELECT id FROM audit_logs WHERE organization_id=$1 AND resource_id=$2 AND action='document.ocr.extract'", [f.organizationId, f.documentId])).rows).toHaveLength(1)
}, 180_000)

it('processes by an explicit document grant only above a real live read-only case relationship', async () => {
  const f = await fixture('en-CA', true), response = await call(f.handler, f.documentId)
  expect(response.status).toBe(200)
  const body = (await response.json()).data
  expect(body).toMatchObject({ documentId: f.documentId, versionId: f.versionId, state: 'machine_extraction', authoritative: false, reviewRequired: true })
  for (const expected of f.source.expected) expect(body.text).toContain(expected)
  expect((await revisions(f.documentId)).rows).toEqual([expect.objectContaining({ version_id: f.versionId, text: body.text, source_content_hash: hash(f.source.bytes) })])
  expect((await db.query("SELECT id FROM audit_logs WHERE organization_id=$1 AND resource_id=$2 AND action='document.ocr.extract'", [f.organizationId, f.documentId])).rows).toHaveLength(1)
}, 180_000)

it.each(['view-only-grant', 'privileged-primary-owner', 'uploader-without-policy', 'unlinked-processing-grant',
  'highly-sensitive-owner', 'legal-flag-owner', 'medical-flag-grantee', 'disciplinary-flag-grantee', 'member-pii-grantee', 'restricted-class-grantee'] as const)('refuses initial %s without recognizer IO, transcript or OCR audit', async reason => {
  const grantee = reason === 'view-only-grant' || reason === 'unlinked-processing-grant' || reason.endsWith('-grantee')
  const f = await fixture('en-CA', grantee)
  if (reason === 'view-only-grant') await db.query('UPDATE document_access_grants SET can_process_ocr=false WHERE id=$1', [f.processingGrantId])
  else if (reason === 'privileged-primary-owner') {
    expect(await within(f.handler, tx => kernelCaseAccess(tx, { organizationId: f.organizationId, grievanceId: f.caseId, userId: f.handler.userId }))).toMatchObject({ isPrimaryOwner: true, canProcessOcr: true })
    await db.query("UPDATE documents SET privacy_label='privileged' WHERE id=$1", [f.documentId])
  } else if (reason === 'highly-sensitive-owner') await db.query("UPDATE documents SET privacy_label='highly_sensitive' WHERE id=$1", [f.documentId])
  else if (reason === 'legal-flag-owner') await db.query('UPDATE documents SET contains_legal_privilege=true WHERE id=$1', [f.documentId])
  else if (reason === 'restricted-class-grantee') await db.query("UPDATE documents SET privacy_label='case_restricted' WHERE id=$1", [f.documentId])
  else if (reason === 'medical-flag-grantee') await db.query('UPDATE documents SET contains_medical_sensitive=true WHERE id=$1', [f.documentId])
  else if (reason === 'disciplinary-flag-grantee') await db.query('UPDATE documents SET disciplinary_sensitive=true WHERE id=$1', [f.documentId])
  else if (reason === 'member-pii-grantee') await db.query('UPDATE documents SET member_pii=true WHERE id=$1', [f.documentId])
  else await db.query('DELETE FROM document_links WHERE organization_id=$1 AND document_id=$2', [f.organizationId, f.documentId])
  if (reason.endsWith('-grantee')) {
    // This is the same actual projection used by case UI. The document-level
    // processing grant cannot widen a denied source read into derived text.
    expect((await within(f.handler, tx => caseDocumentReadDecisionsIn(tx, f.handler, [f.documentId]))).get(f.documentId)?.effect).toBe('deny')
  }
  const attempts = state.actualAttempts, response = await call(f.handler, f.documentId)
  expect(response.status).toBe(403)
  expect(state.actualAttempts).toBe(attempts)
  expect((await revisions(f.documentId)).rows).toHaveLength(0)
  expect((await db.query("SELECT id FROM audit_logs WHERE organization_id=$1 AND resource_id=$2 AND action='document.ocr.extract'", [f.organizationId, f.documentId])).rows).toHaveLength(0)
  expect((await db.query('SELECT content_text,sha256 FROM documents WHERE id=$1', [f.documentId])).rows).toEqual([{ content_text: null, sha256: hash(f.source.bytes) }])
}, 180_000)

it('withholds an existing machine transcript when the canonical source read becomes restricted', async () => {
  const f = await fixture('en-CA', true)
  expect((await call(f.handler, f.documentId)).status).toBe(200)
  const before = (await revisions(f.documentId)).rows
  await db.query('UPDATE documents SET contains_medical_sensitive=true WHERE id=$1', [f.documentId])
  const sourceRead = await within(f.handler, tx => caseDocumentReadDecisionsIn(tx, f.handler, [f.documentId]))
  expect(sourceRead.get(f.documentId)?.effect).toBe('deny')
  const context = await within(f.handler, tx => loadCurrentDocumentAuthorityContextIn(tx, { ...f.handler, documentId: f.documentId }))
  expect(context?.canonicalReadAllowed).toBe(false)
  expect(decideTranscriptAccess(context!, f.handler.userId)).toEqual({ canRead: false, canWrite: false, canPublish: false })
  expect((await revisions(f.documentId)).rows).toEqual(before)
  expect((await db.query("SELECT id FROM audit_logs WHERE organization_id=$1 AND resource_id=$2 AND action IN ('document.transcript.draft','document.transcript.review','document.transcript.publish_as_evidence')", [f.organizationId, f.documentId])).rows).toHaveLength(0)
}, 180_000)

it('holds a document with an unknown classification as privileged and extracts nothing from it', async () => {
  const f = await fixture(), attempts = state.actualAttempts
  // The canonical column accepts any text, so the refusal has to come from the authority decision.
  await db.query("UPDATE documents SET privacy_label='unknown_ocr_class' WHERE id=$1", [f.documentId])
  const read = await within(f.handler, tx => caseDocumentReadDecisionsIn(tx, f.handler, [f.documentId]))
  expect(read.get(f.documentId)?.effect).toBe('deny')
  const refused = await call(f.handler, f.documentId)
  expect(refused.status).toBe(403)
  expect((await db.query('SELECT privacy_label,content_text,sha256 FROM documents WHERE id=$1', [f.documentId])).rows).toEqual([{ privacy_label: 'unknown_ocr_class', content_text: null, sha256: hash(f.source.bytes) }])
  expect(state.actualAttempts).toBe(attempts)
  expect((await revisions(f.documentId)).rows).toHaveLength(0)
  expect((await db.query("SELECT id FROM audit_logs WHERE organization_id=$1 AND resource_id=$2 AND action='document.ocr.extract'", [f.organizationId, f.documentId])).rows).toHaveLength(0)
}, 180_000)

it('preserves the admitted document when the actual worker refuses exact invalid raster bytes', async () => {
  // Seed the exact source tuple BEFORE intake acceptance. Its accepted custody
  // fields remain immutable, including when the actual processor refuses it.
  const invalid = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]), f = await fixture('en-CA', false, invalid)
  const attempts = state.actualAttempts, results = state.actualResults.length, response = await call(f.handler, f.documentId)
  expect(response.status).toBe(502)
  expect(state.actualAttempts).toBe(attempts + 1)
  expect(state.actualResults).toHaveLength(results)
  expect(state.bytes.get(f.key)).toEqual(invalid)
  expect((await db.query('SELECT content_text,sha256 FROM documents WHERE id=$1', [f.documentId])).rows).toEqual([{ content_text: null, sha256: hash(invalid) }])
  expect((await db.query('SELECT id::text,storage_key,content_hash FROM document_versions WHERE document_id=$1', [f.documentId])).rows).toEqual([{ id: f.versionId, storage_key: f.key, content_hash: hash(invalid) }])
  expect((await revisions(f.documentId)).rows).toHaveLength(0)
  expect((await db.query("SELECT id FROM audit_logs WHERE organization_id=$1 AND resource_id=$2 AND action='document.ocr.extract'", [f.organizationId, f.documentId])).rows).toHaveLength(0)
}, 180_000)

it('preserves accepted source during genuine installed-model unavailability and recovers real OCR after exact restoration', async () => {
  const f = await fixture(), models = createNativeOcrModelFixture()
  const original = async () => ({
    document: (await db.query('SELECT to_jsonb(d) AS record FROM documents d WHERE id=$1', [f.documentId])).rows,
    versions: (await db.query('SELECT to_jsonb(v) AS record FROM document_versions v WHERE document_id=$1 ORDER BY version_no', [f.documentId])).rows,
    intake: (await db.query('SELECT to_jsonb(i) AS record FROM document_intakes i WHERE accepted_document_id=$1', [f.documentId])).rows,
  })
  const before = await original(), attempts = state.actualAttempts, results = state.actualResults.length
  state.modelFixture = models
  try {
    expect(models.sources).toEqual(expect.arrayContaining(['eng', 'fra'].map(code => expect.objectContaining({ code, packageVersion: '1.0.0', sha256: expect.stringMatching(/^[a-f0-9]{64}$/) }))))
    models.makeUnavailable()
    const failed = await call(f.handler, f.documentId)
    expect(failed.status).toBe(502)
    expect(state.actualAttempts).toBe(attempts + 1); expect(state.actualResults).toHaveLength(results)
    expect(models.failure()).toEqual({ code: expect.stringMatching(/^(ENOENT|MODULE_NOT_FOUND)$/), model: 'fra' })
    expect((await revisions(f.documentId)).rows).toHaveLength(0)
    expect((await db.query("SELECT id FROM audit_logs WHERE organization_id=$1 AND resource_id=$2 AND action='document.ocr.extract'", [f.organizationId, f.documentId])).rows).toHaveLength(0)
    expect(await original()).toEqual(before); expect(state.bytes.get(f.key)).toEqual(f.source.bytes)
    // Genuine same-source recovery, never a substituted recognizer result.
    models.restore()
    const recovered = await call(f.handler, f.documentId)
    expect(recovered.status).toBe(200)
    const body = (await recovered.json()).data
    expect(body).toMatchObject({ documentId: f.documentId, versionId: f.versionId, created: true, revisionNo: 1, state: 'machine_extraction', authoritative: false, reviewRequired: true })
    for (const expected of f.source.expected) expect(body.text).toContain(expected)
    expect(state.actualAttempts).toBe(attempts + 2); expect(state.actualResults).toHaveLength(results + 1)
    expect((await revisions(f.documentId)).rows).toEqual([expect.objectContaining({ version_id: f.versionId, text: body.text, source_content_hash: hash(f.source.bytes) })])
    expect((await db.query("SELECT id FROM audit_logs WHERE organization_id=$1 AND resource_id=$2 AND action='document.ocr.extract'", [f.organizationId, f.documentId])).rows).toHaveLength(1)
    expect(await original()).toEqual(before); expect(state.bytes.get(f.key)).toEqual(f.source.bytes)
  } finally {
    try { models.restore() } finally { state.modelFixture = null }
    models.dispose() // Unknown custody/restore failures preserve the owned tree.
  }
}, 180_000)

it.each([false, true])('refuses stale displayed-version human intent despite equal revision numbers (review=%s)', async review => {
  const f = await fixture(), first = await call(f.handler, f.documentId)
  expect(first.status).toBe(200)
  expect((await first.json()).data).toMatchObject({ versionId: f.versionId, revisionNo: 1 })
  const replacement = randomUUID()
  await db.query(`INSERT INTO document_versions(id,organization_id,document_id,version_no,storage_key,content_hash,uploaded_by)
    SELECT $2,organization_id,document_id,2,storage_key,content_hash,uploaded_by FROM document_versions WHERE id=$1`, [f.versionId, replacement])
  const second = await call(f.handler, f.documentId)
  expect(second.status).toBe(200)
  expect((await second.json()).data).toMatchObject({ versionId: replacement, revisionNo: 1 })
  const before = (await revisions(f.documentId)).rows
  expect(await within(f.handler, tx => saveHumanRevision(tx, {
    organizationId: f.organizationId, userId: f.handler.userId, documentId: f.documentId,
    classification: 'case_restricted', expectedVersionId: f.versionId, expectedRevisionNo: 1,
    text: 'Synthetic stale correction from the previous displayed version', review,
  }))).toEqual({ ok: false, kind: 'version_changed' })
  expect((await revisions(f.documentId)).rows).toEqual(before)
  expect((await db.query("SELECT id FROM audit_logs WHERE organization_id=$1 AND resource_id=$2 AND action IN ('document.transcript.draft','document.transcript.review')", [f.organizationId, f.documentId])).rows).toHaveLength(0)
  expect((await db.query('SELECT content_text,sha256 FROM documents WHERE id=$1', [f.documentId])).rows).toEqual([{ content_text: null, sha256: hash(f.source.bytes) }])
}, 180_000)

it('refuses stale displayed-version publication despite equal reviewed revision numbers', async () => {
  const f = await fixture()
  expect((await call(f.handler, f.documentId)).status).toBe(200)
  const reviewVersion = (versionId: string) => within(f.handler, tx => saveHumanRevision(tx, {
    organizationId: f.organizationId, userId: f.handler.userId, documentId: f.documentId,
    classification: 'case_restricted', expectedVersionId: versionId, expectedRevisionNo: 1,
    text: 'Synthetic explicitly reviewed version ' + versionId, review: true,
  }))
  expect(await reviewVersion(f.versionId)).toMatchObject({ ok: true, versionId: f.versionId, revision: { revisionNo: 2, state: 'human_reviewed' } })
  const replacement = randomUUID()
  await db.query(`INSERT INTO document_versions(id,organization_id,document_id,version_no,storage_key,content_hash,uploaded_by)
    SELECT $2,organization_id,document_id,2,storage_key,content_hash,uploaded_by FROM document_versions WHERE id=$1`, [f.versionId, replacement])
  expect((await call(f.handler, f.documentId)).status).toBe(200)
  expect(await reviewVersion(replacement)).toMatchObject({ ok: true, versionId: replacement, revision: { revisionNo: 2, state: 'human_reviewed' } })
  const before = (await revisions(f.documentId)).rows
  expect(await within(f.handler, tx => publishTranscriptAsEvidence(tx, {
    organizationId: f.organizationId, userId: f.handler.userId, documentId: f.documentId,
    linkedCaseId: f.caseId, expectedVersionId: f.versionId, revisionNo: 2, purpose: 'Synthetic stale version intent',
  }))).toEqual({ ok: false, kind: 'version_changed' })
  expect((await revisions(f.documentId)).rows).toEqual(before)
  expect((await db.query('SELECT id FROM document_transcript_publications WHERE document_id=$1', [f.documentId])).rows).toHaveLength(0)
  expect((await db.query("SELECT id FROM audit_logs WHERE organization_id=$1 AND resource_id=$2 AND action='document.transcript.publish_as_evidence'", [f.organizationId, f.documentId])).rows).toHaveLength(0)
  expect((await db.query('SELECT content_text,sha256 FROM documents WHERE id=$1', [f.documentId])).rows).toEqual([{ content_text: null, sha256: hash(f.source.bytes) }])
}, 180_000)

it.each(['revocation', 'classification', 'same-byte-version', 'membership', 'original-session', 'sole-processing-grant',
  'legal-flag', 'medical-flag', 'disciplinary-flag', 'member-pii-flag', 'contains-pii-flag'] as const)('refuses a %s committed after actual admission while real OCR is paused', async change => {
  const f = await fixture('en-CA', change === 'sole-processing-grant'), beforeResults = state.actualResults.length
  let entered!: () => void, release!: () => void
  const admitted = new Promise<void>(resolve => { entered = resolve }), proceed = new Promise<void>(resolve => { release = resolve })
  state.gate = { entered, continue: proceed }
  const pending = call(f.handler, f.documentId)
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([admitted, pending.then(() => { throw Error('OCR_RETURNED_WITHOUT_REACHING_REAL_PROCESSOR_BARRIER') }),
      new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(Error('NATIVE_OCR_ADMISSION_DEADLINE')), 30000) })])
    if (change === 'revocation') {
      await within(f.assigner, (_tx, exec) => revokeCaseAssignment(exec, { memberships: activeMembershipSource }, {
        organizationId: f.organizationId, issuerUserId: f.assigner.userId, caseId: f.caseId, relationshipId: f.relationshipId,
      }))
      expect((await db.query('SELECT revoked_at FROM ue_authority_resource_relationships WHERE id=$1', [f.relationshipId])).rows[0]?.revoked_at).not.toBeNull()
    } else if (change === 'membership') {
      expect((await db.query('UPDATE user_management.organization_users SET is_active=false WHERE organization_id=$1 AND user_id=$2 RETURNING is_active', [f.organizationId, f.handler.userId])).rows).toEqual([{ is_active: false }])
    } else if (change === 'original-session') {
      expect(state.requestBridgeSha256).toMatch(/^[a-f0-9]{64}$/)
      const bridges = (await db.query("SELECT session_id::text,device_info->>'parentSessionId' AS parent_id FROM user_management.user_sessions WHERE organization_id=$1 AND user_id=$2 AND session_token_hash=$3 AND is_active", [f.organizationId, f.handler.userId, state.requestBridgeSha256])).rows
      expect(bridges).toHaveLength(1); expect(bridges[0].parent_id).toMatch(/^[a-f0-9-]{36}$/)
      const parents = (await db.query('SELECT session_id::text,is_active,device_info FROM user_management.user_sessions WHERE organization_id=$1 AND user_id=$2 AND session_id=$3', [f.organizationId, f.handler.userId, bridges[0].parent_id])).rows
      expect(parents).toHaveLength(1); expect(parents[0].is_active).toBe(true)
      expect(parents[0].device_info?.parentSessionId).toBeUndefined()
      await revokeSession(parents[0].session_id, drizzle(db) as unknown as Parameters<typeof revokeSession>[1])
      expect((await db.query('SELECT is_active FROM user_management.user_sessions WHERE session_id=$1', [parents[0].session_id])).rows).toEqual([{ is_active: false }])
      // The child remains active: refusal must observe the exact revoked parent,
      // not accidentally prove only direct child-session invalidation.
      expect((await db.query('SELECT is_active FROM user_management.user_sessions WHERE session_id=$1', [bridges[0].session_id])).rows).toEqual([{ is_active: true }])
    } else if (change === 'sole-processing-grant') {
      expect(f.processingGrantId).not.toBeNull()
      expect((await db.query("UPDATE document_access_grants SET status='revoked',revoked_at=now() WHERE id=$1 RETURNING status", [f.processingGrantId])).rows).toEqual([{ status: 'revoked' }])
    } else if (change === 'classification') {
      // An independently committed declared-source edit, not an authority grant.
      await db.query("UPDATE documents SET privacy_label='privileged' WHERE id=$1", [f.documentId])
    } else if (change === 'same-byte-version') {
      // The exact regression is a distinct version with IDENTICAL key/hash.
      await db.query(`INSERT INTO document_versions(id,organization_id,document_id,version_no,storage_key,content_hash,uploaded_by)
        SELECT $2,organization_id,document_id,2,storage_key,content_hash,uploaded_by FROM document_versions WHERE id=$1`, [f.versionId, randomUUID()])
    } else {
      const flags = { 'legal-flag': 'contains_legal_privilege', 'medical-flag': 'contains_medical_sensitive', 'disciplinary-flag': 'disciplinary_sensitive', 'member-pii-flag': 'member_pii', 'contains-pii-flag': 'contains_pii' } as const
      await db.query(`UPDATE documents SET ${flags[change]}=true WHERE id=$1`, [f.documentId])
    }
    release()
    const response = await pending
    expect(response.status).toBe(change === 'same-byte-version' ? 409 : 403)
    expect(state.actualResults.length).toBe(beforeResults + 1)
    expect(JSON.stringify(await response.json())).not.toContain(f.source.expected[0])
    expect((await revisions(f.documentId)).rows).toHaveLength(0)
    expect((await db.query("SELECT id FROM audit_logs WHERE organization_id=$1 AND resource_id=$2 AND action='document.ocr.extract'", [f.organizationId, f.documentId])).rows).toHaveLength(0)
    expect((await db.query('SELECT content_text,sha256 FROM documents WHERE id=$1', [f.documentId])).rows).toEqual([{ content_text: null, sha256: hash(f.source.bytes) }])
  } finally {
    release(); state.gate = null; if (timer) clearTimeout(timer)
    await pending.catch(() => undefined)
  }
}, 180_000)
