// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import en from '@/messages/en-CA.json'
import fr from '@/messages/fr-CA.json'
import { ImportIntake } from '../import-intake'
import { ImportReview, type ReviewedBatch } from '../import-review'

vi.mock('@/i18n/navigation', () => ({ Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }))

const ORG = '11111111-1111-4111-8111-111111111111'
const BATCH = '22222222-2222-4222-8222-222222222222'
const NEXT = '33333333-3333-4333-8333-333333333333'
const ITEM = '44444444-4444-4444-8444-444444444444'
const MANIFEST = '55555555-5555-4555-8555-555555555555'

type Answer = { status?: number; body: unknown }
let routes: Record<string, (body: any) => Answer>
let sent: { key: string; body: any }[]
const wrap = (data: unknown): Answer => ({ body: { success: true, data } })
beforeEach(() => {
  sent = []
  routes = {}
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${url}`
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    sent.push({ key, body })
    const answer = routes[key]?.(body) ?? { status: 404, body: { success: false, error: 'missing' } }
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200, headers: { 'content-type': 'application/json' } })
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const show = (node: React.ReactNode, locale: 'en-CA' | 'fr-CA' = 'en-CA') => render(<NextIntlClientProvider locale={locale} messages={locale === 'fr-CA' ? fr : en}>{node}</NextIntlClientProvider>)
const verification = { batchId: NEXT, passed: false, checks: [{ check: 'source_manifest_missing', severity: 'error', message: 'No expected source manifest' }] }
const result = (over: Record<string, unknown> = {}) => ({
  batchId: NEXT, status: 'completed', validation: { valid: true, errors: [], warnings: [], recordCount: 1 }, totalRecords: 1, succeeded: 1, failed: 0, skipped: 0,
  errors: [], dryRun: false, durationMs: 3, verification: null, ...over,
})
const plan = { persisted: false, counts: { insert: 1, update: 0, refuse: 0, quarantine: 1 }, records: [
  { index: 0, externalId: 'C-1', operation: 'insert', reasons: [] }, { index: 1, externalId: 'C-2', operation: 'quarantine', reasons: ['member:PERSON_UNRESOLVED'] },
], manifest: { manifestId: null } }
const file = (content: unknown) => new File([typeof content === 'string' ? content : JSON.stringify(content)], 'source.json', { type: 'application/json' })
const source = { source_system: 'legacy', records: [{ external_case_id: 'C-1' }, { external_case_id: 'C-2' }] }

describe('importing a file', () => {
  const choose = (content: unknown) => fireEvent.change(screen.getByLabelText(/Source file|Fichier source/), { target: { files: [file(content)] } })

  it('opens the import only after a trial run of the same file, names what would be held, and sends this organization on every record', async () => {
    const imported = vi.fn()
    routes['POST /api/admin/ingest'] = (body) => wrap(body.dry_run ? result({ batchId: 'dry-run', status: 'planned', dryRun: true, plan }) : result({ verification }))
    show(<ImportIntake organizationId={ORG} onImported={imported} />)
    expect(screen.getByRole('button', { name: 'Import' })).toBeDisabled()
    choose(source)
    await screen.findByText(/records: 2/)
    expect(screen.getByRole('button', { name: 'Import' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Trial run' }))
    const outcome = await screen.findByTestId('import-outcome')
    expect(outcome).toHaveTextContent('nothing was saved')
    expect(outcome).toHaveTextContent('C-2: The person named in the source is not matched to an account')
    expect(outcome).not.toHaveTextContent('PERSON_UNRESOLVED')
    expect(imported).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Import' }))
    await waitFor(() => expect(imported).toHaveBeenCalledOnce())
    expect(sent.map(({ body }) => body.dry_run)).toEqual([true, false])
    expect(sent[1].body.records.every((record: any) => record.organization_id === ORG)).toBe(true)
    expect(screen.getByTestId('import-outcome')).toHaveTextContent('What the source should hold was never declared')
    expect(screen.getByRole('button', { name: 'Import' })).toBeDisabled()
  })

  it.each([
    ['not json', 'This file is not valid JSON'],
    [{ source_system: 'legacy', records: [] }, 'The file must hold'],
    [{ source_system: 'legacy', records: [{ organization_id: NEXT }] }, 'A record belongs to another organization'],
  ])('refuses a file it cannot send (%j) and sends nothing', async (content, words) => {
    show(<ImportIntake organizationId={ORG} onImported={vi.fn()} />)
    choose(content)
    expect(await screen.findByRole('alert')).toHaveTextContent(words)
    expect(sent).toEqual([])
    expect(screen.getByRole('button', { name: 'Trial run' })).toBeDisabled()
  })

  it('declares the expected content, uses its reference, and records a person match', async () => {
    routes['POST /api/admin/ingest/manifests'] = () => wrap({ manifestId: MANIFEST, digest: 'a'.repeat(64) })
    routes['POST /api/admin/ingest/person-crosswalk'] = () => wrap({ declared: true })
    show(<ImportIntake organizationId={ORG} onImported={vi.fn()} />)
    const declare = screen.getByRole('button', { name: 'Declare the expected content' }).closest('form')!
    fireEvent.change(within(declare).getByLabelText('Source system'), { target: { value: 'legacy' } })
    fireEvent.change(within(declare).getByLabelText('Case identifiers, one per line'), { target: { value: 'C-1\n\n C-2 \n' } })
    fireEvent.change(within(declare).getByLabelText('Number of documents'), { target: { value: '3' } })
    fireEvent.submit(declare)
    await waitFor(() => expect(screen.getByLabelText(/Expected content reference/)).toHaveValue(MANIFEST))
    expect(sent[0].body).toEqual({ source_system: 'legacy', case_ids: ['C-1', 'C-2'], expected_document_count: 3 })
    const match = screen.getByRole('button', { name: 'Record the match' }).closest('form')!
    fireEvent.change(within(match).getByLabelText('Source system'), { target: { value: 'legacy' } })
    fireEvent.change(within(match).getByLabelText('Identifier of the person in the source'), { target: { value: 'P-9' } })
    fireEvent.change(within(match).getByLabelText('Account here'), { target: { value: 'member-9' } })
    fireEvent.submit(match)
    expect(await screen.findByText('The match is recorded.')).toBeInTheDocument()
    expect(sent[1].body).toEqual({ source_system: 'legacy', external_person_id: 'P-9', user_id: 'member-9' })
  })
})

describe('the records of a batch', () => {
  const batch: ReviewedBatch = { id: BATCH, sourceSystem: 'legacy', createdBy: 'importer', status: 'partial' }
  const holds = [{ reason: 'UNSUPPORTED_FIELD', detail: { fields: ['old_ref'] } }, { reason: 'CONFIDENTIALITY_UNMAPPED', detail: { labels: ['Secret'] } }]
  const item = (over: Record<string, unknown> = {}) => ({
    id: ITEM, batchId: BATCH, recordIndex: 1, externalCaseId: 'C-2', reasonCode: 'UNSUPPORTED_FIELD', detail: { holds }, state: 'open', decision: null, decidedBy: null,
    decidedAt: null, receiptDigest: null, replayBatchId: null, createdAt: '2026-01-01T00:00:00Z', ...over,
  })
  const LIST = `GET /api/admin/ingest/reconciliation?batch_id=${BATCH}`
  const OPEN = `GET /api/admin/ingest/reconciliation/${ITEM}`
  const DECIDE = `POST /api/admin/ingest/reconciliation/${ITEM}`
  const review = (userId = 'reviewer', locale: 'en-CA' | 'fr-CA' = 'en-CA', over: Partial<ReviewedBatch> = {}) => show(<ImportReview batch={{ ...batch, ...over }} userId={userId} organizationId={ORG} onChanged={vi.fn()} />, locale)

  it('decides a held record with its reasons in words, reads the decision back, then imports the decided records again', async () => {
    let state: any = item()
    routes[LIST] = () => wrap({ items: [state] })
    routes[OPEN] = () => wrap({ ...item(), sourcePayload: { external_case_id: 'C-2' }, sourceExpiredAt: null })
    routes[DECIDE] = () => { state = item({ state: 'decided', decision: 'replay', receiptDigest: 'r1' }); return wrap({ itemId: ITEM, state: 'decided', receiptDigest: 'r1', replayed: false }) }
    routes[`POST /api/admin/ingest/batches/${BATCH}/replay`] = () => { state = item({ state: 'resolved', decision: 'replay', receiptDigest: 'r1' }); return wrap({ ...result({ verification }), resolvedItems: [ITEM] }) }
    review()
    fireEvent.click(await screen.findByRole('button', { name: 'Open the source of C-2' }))
    const opened = (await screen.findByRole('heading', { name: 'C-2' })).closest('section')!
    expect(within(opened).getByText('A confidentiality label in the source has no equivalent yet')).toBeInTheDocument()
    // Keeping what is recorded here applies only to a case that was changed here.
    expect(within(opened).queryByRole('option', { name: 'Keep what is recorded here' })).toBeNull()
    fireEvent.change(within(opened).getByLabelText('Decision'), { target: { value: 'replay' } })
    fireEvent.click(within(opened).getByLabelText(/Keep these fields beside the case as history: old_ref/))
    fireEvent.change(within(opened).getByLabelText(/Who may read what the source labels/), { target: { value: 'privileged' } })
    fireEvent.change(within(opened).getByLabelText(/Reason/), { target: { value: 'Checked with the local' } })
    fireEvent.submit(within(opened).getByRole('button', { name: 'Record the decision' }).closest('form')!)
    expect(await screen.findByText('The decision is recorded.')).toBeInTheDocument()
    expect(sent.find(({ key }) => key === DECIDE)!.body).toMatchObject({ decision: 'replay', reason: 'Checked with the local', mapping: { documentary_fields: ['old_ref'], confidentiality: { Secret: 'privileged' } } })
    fireEvent.click(screen.getByRole('button', { name: /Import the decided records again/ }))
    expect(await screen.findByTestId('import-outcome')).toHaveTextContent('Every record was imported.')
    expect(sent.find(({ key }) => key.endsWith('/replay'))!.body).toEqual({ source_system: 'legacy' })
  })

  it('does not say a decision is recorded when the queue does not hold it', async () => {
    routes[LIST] = () => wrap({ items: [item()] })
    routes[OPEN] = () => wrap({ ...item(), sourcePayload: {}, sourceExpiredAt: null })
    routes[DECIDE] = () => wrap({ itemId: ITEM, state: 'resolved', receiptDigest: 'r1', replayed: false })
    review()
    fireEvent.click(await screen.findByRole('button', { name: 'Open the source of C-2' }))
    fireEvent.change(await screen.findByLabelText('Decision'), { target: { value: 'reject' } })
    fireEvent.change(document.querySelector('textarea[name="reason"]')!, { target: { value: 'Not ours' } })
    fireEvent.submit(screen.getByRole('button', { name: 'Record the decision' }).closest('form')!)
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.queryByText('The decision is recorded.')).toBeNull()
  })

  it('tells the person who ran the import that another administrator decides, and offers them neither decision, replay nor reversal', async () => {
    routes[LIST] = () => wrap({ items: [item({ state: 'decided', decision: 'replay' })] })
    review('importer')
    await screen.findByRole('button', { name: 'Open the source of C-2' })
    expect(screen.getByText(/Another administrator decides its held records/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Import the decided records again/ })).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Reverse this batch' })).toBeNull()
  })

  it('reverses a batch only once its effect was acknowledged, and names what was left as it is', async () => {
    routes[LIST] = () => wrap({ items: [] })
    routes[`POST /api/admin/ingest/batches/${BATCH}/reverse`] = () => wrap({
      batchId: NEXT, subjectBatchId: BATCH, withdrawn: ['C-1'], restored: [], retained: ['C-3'], refused: [{ externalCaseId: 'C-4', reason: 'PRIMARY_CASE_HANDLER_REQUIRED' }],
      documentsRetired: 2, documentsRestored: 0, documentsRetained: [], historyKept: [],
    })
    review()
    const form = (await screen.findByRole('button', { name: 'Reverse the batch' })).closest('form')!
    fireEvent.change(within(form).getByLabelText(/Reason/), { target: { value: 'Wrong extract' } })
    fireEvent.submit(form)
    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing was sent')
    expect(sent.some(({ key }) => key.endsWith('/reverse'))).toBe(false)
    fireEvent.click(within(form).getByLabelText(/I have read/))
    fireEvent.submit(form)
    const outcome = await screen.findByTestId('reversal-outcome')
    expect(outcome).toHaveTextContent('Withdrawn: C-1')
    expect(outcome).toHaveTextContent('changed since the import: C-3')
    expect(outcome).toHaveTextContent('C-4: Only the person responsible for this case may change its status')
  })

  it('states a coded refusal in French, never the code', async () => {
    routes[LIST] = () => wrap({ items: [] })
    routes[`POST /api/admin/ingest/batches/${BATCH}/resume`] = () => ({ status: 409, body: { success: false, error: 'INGESTION_RESUME_RECORDS_MISMATCH', code: 'CONFLICT' } })
    review('reviewer', 'fr-CA')
    fireEvent.change(await screen.findByLabelText('Fichier source (JSON)'), { target: { files: [file(source)] } })
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Ce n’est pas le fichier qui a servi à ce lot.')
    expect(alert).not.toHaveTextContent('INGESTION')
  })

  it('removes retained sources and says how many, or that none was due', async () => {
    routes[LIST] = () => wrap({ items: [] })
    let expired = 0
    routes[`POST /api/admin/ingest/batches/${BATCH}/retention`] = () => wrap({ expired, retentionDays: 180 })
    review()
    fireEvent.click(await screen.findByRole('button', { name: 'Remove sources past their period' }))
    expect(await screen.findByText(/Nothing was removed/)).toBeInTheDocument()
    expired = 2
    fireEvent.click(screen.getByRole('button', { name: 'Remove sources past their period' }))
    expect(await screen.findByText('Sources removed: 2. Retention period: 180 days.')).toBeInTheDocument()
  })

  it('offers no continuation for a batch that left nothing out', async () => {
    routes[LIST] = () => wrap({ items: [] })
    review('reviewer', 'en-CA', { status: 'completed' })
    await screen.findByText('No record of this batch was held.')
    expect(screen.queryByRole('heading', { name: 'Import the records that were left out' })).toBeNull()
  })
})
