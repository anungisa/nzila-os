// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PROTOCOL_OFFICER_LED, PROTOCOL_STEWARD_LED } from '@/lib/representation/protocol-types'
import { MemberImport } from '../member-import'
vi.mock('@/i18n/navigation', () => ({ Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }))
import { KnowledgeSourcesConsole } from '../knowledge-sources-console'
import { RepresentationProtocolConsole } from '../representation-protocol-console'
import { TriageConsole } from '../triage-console'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
type Answer = { status?: number; body: unknown }
let routes: Record<string, (body: any) => Answer>
let sent: { key: string; body: any }[]
beforeEach(() => {
  sent = []
  routes = {}
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${url}`
    const body = init?.body instanceof FormData ? init.body : init?.body ? JSON.parse(String(init.body)) : undefined
    sent.push({ key, body })
    const answer = routes[key]?.(body) ?? { status: 503, body: {} }
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 })
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const show = (node: React.ReactNode, locale = 'en-CA') => render(<NextIntlClientProvider locale={locale} messages={{}}>{node}</NextIntlClientProvider>)
const writes = () => sent.filter(({ key }) => !key.startsWith('GET'))

describe('the representation protocol', () => {
  const URL = '/api/admin/representation-protocol'
  const pending = (configuredBy: string, versionId = B) => ({ versionId, version: 2, configuredBy, configuredAt: '2026-05-01T00:00:00Z', protocol: PROTOCOL_OFFICER_LED })
  const state = (over: Record<string, unknown> = {}) => ({
    protocol: PROTOCOL_STEWARD_LED, execution: { status: 'approved', executable: true, reason: null, approval: null },
    versions: { current: { versionId: A, version: 1, approvedBy: 'someone', approvedAt: '2026-04-01T00:00:00Z' }, pending: [], versions: 1 }, ...over,
  })

  it('saves a version from a model for someone else to approve, and leaves what is in force as it is', async () => {
    let now: any = state()
    routes[`GET ${URL}`] = () => ({ body: now })
    routes[`PUT ${URL}`] = () => { now = state({ versions: { ...now.versions, pending: [pending('me')] } }); return { body: { ok: true, version: { versionId: B, version: 2 } } } }
    show(<RepresentationProtocolConsole userId="me" />)
    fireEvent.change(await screen.findByLabelText('Start from a model (optional)'), { target: { value: 'officer' } })
    fireEvent.submit(screen.getByRole('button', { name: 'Save for approval' }).closest('form')!)
    expect(await screen.findByRole('status')).toHaveTextContent('awaits approval by another administrator')
    expect(writes()[0].body.protocol).toMatchObject({ version: 1, primaryRepresentative: 'officer', minimumFilingRole: 'officer', stewardPermissions: { canFileGrievance: false, canBeAssigned: true } })
    expect(writes()[0].body.protocol).not.toHaveProperty('approval')
    expect(within(screen.getByRole('heading', { name: 'In force' }).closest('section')!).getByText(/Stewards \(Steward\)/)).toBeInTheDocument()
    // The author reads their own version, and is not offered to approve it.
    const waiting = screen.getByTestId('pending-protocol')
    expect(waiting).toHaveTextContent('Another administrator must approve the version you proposed.')
    expect(within(waiting).queryByRole('button')).toBeNull()
  })

  it('approves the version another administrator proposed and that was read here, by its identity', async () => {
    let now: any = state({ versions: { current: null, pending: [pending('author')], versions: 1 }, protocol: PROTOCOL_OFFICER_LED, execution: { status: 'pending_approval', executable: false } })
    routes[`GET ${URL}`] = () => ({ body: now })
    routes[`POST ${URL}`] = () => { now = state({ protocol: PROTOCOL_OFFICER_LED, versions: { current: { versionId: B, version: 2, approvedBy: 'me', approvedAt: '2026-05-02T00:00:00Z' }, pending: [], versions: 1 } }); return { body: { ok: true } } }
    show(<RepresentationProtocolConsole userId="me" />)
    const waiting = await screen.findByTestId('pending-protocol')
    expect(waiting).toHaveTextContent('Union officers')
    expect(screen.getByText(/No protocol is approved/)).toBeInTheDocument()
    fireEvent.click(within(waiting).getByRole('button', { name: 'Approve this version' }))
    expect(await screen.findByRole('status')).toHaveTextContent('approved and in force')
    expect(writes()).toEqual([{ key: `POST ${URL}`, body: { action: 'approve', versionId: B } }])
  })

  it('says in French that a newer version replaced the one being approved', async () => {
    routes[`GET ${URL}`] = () => ({ body: state({ versions: { current: null, pending: [pending('author')], versions: 1 }, execution: { status: 'pending_approval', executable: false } }) })
    routes[`POST ${URL}`] = () => ({ status: 409, body: { error: 'NOT_PENDING', message: 'This protocol version is no longer awaiting approval.' } })
    show(<RepresentationProtocolConsole userId="me" />, 'fr-CA')
    fireEvent.click(await screen.findByRole('button', { name: 'Approuver cette version' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Cette version du protocole n’est plus en attente d’approbation.')
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('offers to submit an earlier protocol that has no recorded approval', async () => {
    let status = 'legacy_unapproved'
    routes[`GET ${URL}`] = () => ({ body: state({ execution: { status, executable: false }, versions: { current: null, pending: [], versions: 0 } }) })
    routes[`POST ${URL}`] = () => { status = 'pending_approval'; return { body: { ok: true } } }
    show(<RepresentationProtocolConsole userId="me" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Submit it for approval' }))
    expect(await screen.findByRole('status')).toBeInTheDocument()
    expect(writes()[0].body).toEqual({ action: 'submit_legacy' })
  })
})

describe('triage coordinators', () => {
  const URL = '/api/triage-designations'
  const TODAY = '2026-06-10T15:00:00.000Z'
  const row = (over: Record<string, unknown> = {}) => ({ id: A, scope: 'cases', userId: 'steward-1', grantedBy: 'admin', grantedAt: '2026-06-01T00:00:00Z', expiresAt: '2026-07-01T00:00:00Z', revokedAt: null, ...over })

  it('names the queue no one can see, designates a person until a date within 90 days, and reads it back', async () => {
    let rows: unknown[] = []
    routes[`GET ${URL}`] = () => ({ body: { success: true, data: { designations: rows } } })
    routes[`POST ${URL}`] = (body) => { const made = row({ id: B, userId: body.userId, expiresAt: body.expiresAt }); rows = [made]; return { status: 201, body: { data: made } } }
    show(<TriageConsole organizationId={A} today={TODAY} />)
    expect(await screen.findByText('No one can see the cases that have no handler.')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Person'), { target: { value: 'steward-1' } })
    fireEvent.change(screen.getByLabelText('What they may see and assign'), { target: { value: 'cases' } })
    const until = screen.getByLabelText('Ends on (within 90 days)')
    expect(until).toHaveAttribute('max', '2026-09-08')
    fireEvent.change(until, { target: { value: '2026-07-01' } })
    fireEvent.submit(screen.getByRole('button', { name: 'Designate' }).closest('form')!)
    expect(await screen.findByRole('status')).toHaveTextContent('Saved and read back')
    expect(writes()[0].body).toMatchObject({ scope: 'cases', userId: 'steward-1' })
    expect(screen.queryByText('No one can see the cases that have no handler.')).toBeNull()
    expect(screen.getByText('No one can see the conversations that have no handler.')).toBeInTheDocument()
  })

  it('revokes a live designation only, and does not claim it when the list still shows it', async () => {
    routes[`GET ${URL}`] = () => ({ body: { data: { designations: [row(), row({ id: B, userId: 'old', expiresAt: '2026-05-01T00:00:00Z' })] } } })
    routes[`DELETE ${URL}?designationId=${A}`] = () => ({ body: { data: { revoked: true } } })
    show(<TriageConsole organizationId={A} today={TODAY} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke the designation of steward-1' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be confirmed')
    expect(screen.queryByRole('button', { name: /of old/ })).toBeNull()
    expect(screen.getByText(/Expired on/)).toBeInTheDocument()
  })

  it('shows a failed read as a failure, never as no designation', async () => {
    show(<TriageConsole organizationId={A} today={TODAY} />, 'fr-CA')
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.queryByText(/Personne ne peut voir/)).toBeNull()
  })
})

describe('knowledge sources', () => {
  const source = (id: string, over: Record<string, unknown> = {}) => ({ id, title: `Source ${id[0]}`, documentType: 'union_policy', sourceUrl: null, version: '1', ...over })

  it('revokes a source with its reason and shows it is no longer listed; a parent’s source has no such control', async () => {
    let rows = [source(A), source(B, { sharedByParent: true })]
    routes['GET /api/knowledge-base'] = () => ({ body: { data: rows, total: rows.length, counts: [] } })
    routes[`POST /api/knowledge-base/${A}/revoke`] = () => { rows = rows.slice(1); return { body: { success: true, data: { id: A, revokedAt: 'x' } } } }
    show(<KnowledgeSourcesConsole />)
    const theirs = (await screen.findByRole('heading', { name: 'Source 2' })).closest('li')!
    expect(within(theirs).queryByRole('button')).toBeNull()
    const mine = screen.getByRole('heading', { name: 'Source 1' }).closest('li')!
    fireEvent.change(within(mine).getByLabelText(/Reason/), { target: { value: 'Superseded' } })
    fireEvent.submit(within(mine).getByText('Revoke this source').closest('form')!)
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Source 1' })).toBeNull())
    expect(screen.getByRole('status')).toHaveTextContent('The source is revoked')
    expect(writes()).toEqual([{ key: `POST /api/knowledge-base/${A}/revoke`, body: { reason: 'Superseded' } }])
  })

  it('keeps the source and says why when the server refuses, in French', async () => {
    routes['GET /api/knowledge-base'] = () => ({ body: { data: [source(A)] } })
    routes[`POST /api/knowledge-base/${A}/revoke`] = () => ({ status: 404, body: { error: 'Source not found or already revoked' } })
    show(<KnowledgeSourcesConsole />, 'fr-CA')
    fireEvent.change(await screen.findByLabelText(/Motif/), { target: { value: 'Remplacée' } })
    fireEvent.submit(screen.getByText('Révoquer cette source').closest('form')!)
    expect(await screen.findByRole('alert')).toHaveTextContent('Cette source est introuvable ou déjà révoquée.')
    expect(screen.getByRole('heading', { name: 'Source 1' })).toBeInTheDocument()
  })
})

describe('importing members', () => {
  const upload = () => {
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [new File(['email\na@example.org'], 'members.csv', { type: 'text/csv' })] } })
    fireEvent.submit(document.querySelector('form')!)
  }
  it('sends the file and its source, and names each row that was not imported with its reason, never the code', async () => {
    routes['POST /api/members/import'] = () => ({ body: { success: true, data: { job: { id: A }, processed: 3, bound: 1, skipped: 1, unresolved: [{ row: 4, reason: 'NO_DIRECTORY_IDENTITY' }, { row: 7, reason: 'NEW_CODE' }] } } })
    show(<MemberImport />)
    fireEvent.change(screen.getByLabelText(/System the external_member_id/), { target: { value: 'legacy' } })
    upload()
    const outcome = await screen.findByTestId('member-import-outcome')
    expect(outcome).toHaveTextContent('Members recorded: 3')
    expect(outcome).toHaveTextContent('Row 4: the sign-in directory has no account with this email')
    expect(outcome).toHaveTextContent('Row 7: it needs a review')
    expect(outcome).not.toHaveTextContent('CODE')
    expect((sent[0].body as FormData).get('source_system')).toBe('legacy')
    expect((sent[0].body as FormData).get('file')).toBeInstanceOf(File)
  })
  it('shows no outcome when the import could not be confirmed', async () => {
    show(<MemberImport />, 'fr-CA')
    upload()
    expect(await screen.findByRole('alert')).toHaveTextContent('n’a pas pu être confirmé')
    expect(screen.queryByTestId('member-import-outcome')).toBeNull()
  })
})
