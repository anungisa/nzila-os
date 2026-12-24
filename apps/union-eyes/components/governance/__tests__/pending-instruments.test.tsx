// @vitest-environment jsdom
/** Controlled HTTP transport; not native or served-browser evidence. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'

const m = vi.hoisted(() => ({ locale: 'en-CA' }))
vi.mock('next-intl', () => ({ useLocale: () => m.locale }))
import { PendingInstruments } from '../pending-instruments'

const ORG = '11111111-1111-4111-8111-111111111111'
const ID = '22222222-2222-4222-8222-222222222222'
const instrument = (over: Record<string, unknown> = {}) => ({
  instrumentType: 'mandate', id: ID, kind: 'executive_office', status: 'active', role: 'holder', issuerUserId: 'user-a', holderUserId: 'user-b', powers: ['approve'],
  effectiveAt: '2026-05-01T16:00:00.000Z', expiresAt: '2027-05-01T16:00:00.000Z', revokedAt: null, effective: false, reasons: ['NOT_ACCEPTED'], ...over,
})
let rows: ReturnType<typeof instrument>[]
let posts: string[]
let recordsAcceptance: boolean

beforeEach(() => {
  m.locale = 'en-CA'
  rows = [instrument()]
  posts = []
  recordsAcceptance = true
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      posts.push(url)
      if (recordsAcceptance) rows = [instrument({ effective: true, reasons: [] })]
      return new Response(JSON.stringify({ success: true, data: {} }), { status: 200 })
    }
    return new Response(JSON.stringify({ success: true, data: rows }), { status: 200 })
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('what awaits the reader’s acceptance', () => {
  it('names the office and its powers in words, accepts it and says it is in force once read back', async () => {
    render(<PendingInstruments organizationId={ORG} />)
    expect(await screen.findByText('Mandate · Executive office')).toBeInTheDocument()
    expect(screen.getByText(/Approve/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }))
    expect(await screen.findByRole('status')).toHaveTextContent('Accepted. It is now in force.')
    expect(posts).toEqual([`/api/governance/authority/mandates/${ID}/accept`])
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull()
  })

  it('accepts a delegation at its own address, and is in French for a French reader', async () => {
    m.locale = 'fr-CA'
    rows = [instrument({ instrumentType: 'delegation', kind: 'delegation', powers: ['case:sign_on_behalf'] })]
    render(<PendingInstruments organizationId={ORG} />)
    expect(await screen.findByText(/Signer un document du dossier au nom du titulaire/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Accepter' }))
    await waitFor(() => expect(posts).toEqual([`/api/governance/authority/delegations/${ID}/accept`]))
  })

  it('does not claim an acceptance the record does not show', async () => {
    recordsAcceptance = false
    render(<PendingInstruments organizationId={ORG} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Accept' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be confirmed')
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('shows nothing when nothing waits: another person’s, one already in force, one suspended', async () => {
    rows = [instrument({ role: 'issuer' }), instrument({ effective: true, reasons: [] }), instrument({ status: 'suspended', reasons: ['INSTRUMENT_EXPIRED_OR_REVOKED', 'NOT_ACCEPTED'] })]
    const { container } = render(<PendingInstruments organizationId={ORG} />)
    await waitFor(() => expect(fetch).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })
})
