// @vitest-environment jsdom
/** Controlled HTTP transport holding one member's consent and record the way the routes do; not native or served-browser evidence. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'

const m = vi.hoisted(() => ({ locale: 'en-CA' }))
vi.mock('next-intl', () => ({ useLocale: () => m.locale }))
vi.mock('@/components/procedure/member-account', () => ({
  MemberAccount: ({ name, label }: { name: string; label: string }) => <label>{label}<input name={name} /></label>,
}))
import { EquityMonitoring } from '../equity-monitoring'
import { EquitySelfIdentification } from '../self-identification'

const NOTICE = '11111111-1111-4111-8111-111111111111'
const EARLIER = '22222222-2222-4222-8222-222222222222'
const CONSENT = '33333333-3333-4333-8333-333333333333'
const GRANT = '44444444-4444-4444-8444-444444444444'
let notice: { id: string; version: number; notice: Record<string, unknown>; retentionDays: number } | null
let consent: { id: string; noticeVersionId: string; grantedAt: string } | null
let shared: Record<string, unknown> | null
let grants: Array<Record<string, unknown>>
let totals: { status: number; body: unknown }
let writes: Array<{ url: string; method: string; body: any }>
let loseWrites: boolean
let reads: string[]

const ok = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { status: 200 })
const refuse = (status: number, code: string, message: string) => new Response(JSON.stringify({ success: false, error: { code, message } }), { status })

beforeEach(() => {
  m.locale = 'en-CA'
  notice = { id: NOTICE, version: 2, notice: { en: 'Reviewed notice text', fr: 'Texte de l’avis révisé' }, retentionDays: 365 }
  consent = null
  shared = null
  grants = []
  totals = { status: 200, body: { data: { totalMembers: 40, womenCount: 22, menCount: null }, suppression: { minimumCellSize: 10, fields: ['menCount'] } } }
  writes = []
  loseWrites = false
  reads = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (method === 'GET') {
      reads.push(url)
      if (url === '/api/equity/consent') return notice ? ok({ notice, consent }) : refuse(501, 'NOT_IMPLEMENTED', 'No reviewed equity consent notice is active')
      if (url === '/api/equity/self-identify') return ok(shared ? { data: shared, retentionUntil: '2027-12-01T12:00:00.000Z' } : { data: null })
      if (url === '/api/equity/disclosure-grants') return ok({ grants })
      if (url === '/api/equity/monitoring') return totals.status === 200 ? ok(totals.body) : refuse(totals.status, 'FORBIDDEN', String(totals.body))
      throw new Error(`unexpected read ${url}`)
    }
    const body = JSON.parse(String(init!.body))
    writes.push({ url, method, body })
    if (url === '/api/equity/consent' && method === 'POST') {
      const made = { id: CONSENT, noticeVersionId: body.noticeVersionId, grantedAt: '2026-12-24T12:00:00.000Z' }
      if (!loseWrites) consent = made
      return ok({ consent: made })
    }
    if (url === '/api/equity/consent') {
      if (!loseWrites) { consent = null; shared = null }
      return ok({ status: 'withdrawn', erasedRecords: 1 })
    }
    if (url === '/api/equity/self-identify') {
      if (!loseWrites) shared = body
      return ok({ status: 'stored', retentionUntil: '2027-12-01T12:00:00.000Z' })
    }
    if (method === 'POST') {
      const grant = { id: GRANT, granteeUserId: body.granteeUserId, minimumCellSize: body.minimumCellSize, grantedBy: 'admin-a', expiresAt: body.expiresAt, revokedAt: null, createdAt: '2026-12-24T12:00:00.000Z' }
      if (!loseWrites) grants = [grant, ...grants]
      return ok({ grant })
    }
    if (!loseWrites) grants = grants.map((g) => (g.id === body.grantId ? { ...g, revokedAt: '2026-12-24T13:00:00.000Z' } : g))
    return ok({ status: 'revoked' })
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('a member’s own equity information', () => {
  it('asks nothing until the member agrees, then stores only what was answered', async () => {
    render(<EquitySelfIdentification />)
    await screen.findByText('Reviewed notice text')
    expect(screen.queryByRole('button', { name: 'Save my answers' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'I agree' }))
    await screen.findByRole('button', { name: 'Save my answers' })
    expect(writes).toEqual([{ url: '/api/equity/consent', method: 'POST', body: { noticeVersionId: NOTICE, granted: true } }])

    fireEvent.click(screen.getByRole('button', { name: 'Save my answers' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Answer at least one question')
    expect(writes).toHaveLength(1)

    fireEvent.change(screen.getByLabelText('My gender'), { target: { value: 'two_spirit' } })
    fireEvent.click(screen.getByLabelText('Métis'))
    fireEvent.change(screen.getByLabelText('I am a person with a disability'), { target: { value: 'no' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save my answers' }))
    await screen.findByText('Saved and read back from the server.')
    // An unanswered question is left out; it is never stored as "no".
    expect(writes[1]!.body).toEqual({ genderIdentity: 'two_spirit', indigenousIdentity: ['metis'], personWithDisability: false })
    expect(screen.getByLabelText('My gender')).toHaveValue('two_spirit')
    expect(screen.getByLabelText('I am a racialized person')).toHaveValue('')
  })

  it('withdraws, erases, and says so only after reading that nothing is left', async () => {
    consent = { id: CONSENT, noticeVersionId: NOTICE, grantedAt: '2026-12-24T12:00:00.000Z' }
    shared = { racialized: true }
    render(<EquitySelfIdentification />)
    loseWrites = true
    fireEvent.click(await screen.findByRole('button', { name: 'Withdraw and erase' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be confirmed')
    expect(screen.queryByText(/Your answers were erased/)).toBeNull()
    loseWrites = false
    fireEvent.change(screen.getByLabelText('Reason (optional)'), { target: { value: 'I changed my mind' } })
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw and erase' }))
    await screen.findByText('Withdrawn. Your answers were erased.')
    expect(writes.at(-1)).toEqual({ url: '/api/equity/consent', method: 'DELETE', body: { reason: 'I changed my mind' } })
    expect(screen.queryByRole('button', { name: 'Save my answers' })).toBeNull()
  })

  it('asks again when the notice has changed since the member agreed', async () => {
    consent = { id: CONSENT, noticeVersionId: EARLIER, grantedAt: '2026-01-24T12:00:00.000Z' }
    render(<EquitySelfIdentification />)
    await screen.findByText(/You agreed to an earlier notice/)
    fireEvent.click(screen.getByRole('button', { name: 'I agree' }))
    await waitFor(() => expect(screen.queryByText(/You agreed to an earlier notice/)).toBeNull())
  })

  it('still lets a member read and erase earlier answers when no notice is in force', async () => {
    notice = null
    shared = { genderIdentity: 'woman', racialized: false }
    render(<EquitySelfIdentification />)
    await screen.findByText(/You can still read and erase what you shared earlier/)
    expect(screen.getByText(/My gender: Woman/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save my answers' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw and erase' }))
    await screen.findByText(/No answer of yours is kept/)
  })

  it('offers no agreement to a notice that is not written in the member’s language', async () => {
    m.locale = 'fr-CA'
    notice!.notice = { en: 'Reviewed notice text' }
    render(<EquitySelfIdentification />)
    await screen.findByText(/L’avis n’est pas offert en français/)
    expect(screen.queryByRole('button', { name: 'J’accepte' })).toBeNull()
  })
})

describe('equity totals and the grants that open them', () => {
  it('reads totals only on request and names what is withheld', async () => {
    render(<EquityMonitoring organizationId="org-a" administers={false} />)
    expect(reads).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Read the totals' }))
    const list = within(await screen.findByTestId('equity-totals-list'))
    expect(list.getByText('Women').nextSibling).toHaveTextContent('22')
    expect(list.getByText('Men').nextSibling).toHaveTextContent('Withheld: fewer than 10')
    expect(screen.queryByText('Who may read the totals')).toBeNull()
  })

  it('shows the refusal, and no figure, to someone without a grant', async () => {
    m.locale = 'fr-CA'
    totals = { status: 403, body: 'An active aggregate-only equity disclosure grant is required' }
    render(<EquityMonitoring organizationId="org-a" administers={false} />)
    fireEvent.click(screen.getByRole('button', { name: 'Lire les totaux' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Une autorisation en vigueur de consulter les totaux sur l’équité est requise.')
    expect(screen.queryByTestId('equity-totals-list')).toBeNull()
  })

  it('makes a bounded grant and revokes it, reading both back', async () => {
    render(<EquityMonitoring organizationId="org-a" administers />)
    await screen.findByText('No grant has been made.')
    const until = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
    fireEvent.change(screen.getByLabelText('Person'), { target: { value: 'officer-b' } })
    fireEvent.change(screen.getByLabelText('Until (at most one year)'), { target: { value: until } })
    fireEvent.change(screen.getByLabelText(/Smallest group shown/), { target: { value: '15' } })
    fireEvent.click(screen.getByRole('button', { name: 'Grant access to the totals' }))
    await screen.findByText(/officer-b/)
    expect(writes[0]).toMatchObject({ method: 'POST', body: { granteeUserId: 'officer-b', aggregateOnly: true, minimumCellSize: 15 } })
    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }))
    await screen.findByText(/revoked/)
    expect(writes[1]).toEqual({ url: '/api/equity/disclosure-grants', method: 'DELETE', body: { grantId: GRANT } })
    expect(screen.queryByRole('button', { name: 'Revoke' })).toBeNull()
  })
})
