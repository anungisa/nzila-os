// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const locale = vi.hoisted(() => ({ value: 'en-CA' }))
vi.mock('next-intl', () => ({ useLocale: () => locale.value }))
import { MemberAccessPanel } from '../member-access-panel'

const ID = '11111111-1111-4111-8111-111111111111'
const base = { memberId: ID, access: 'open', own: false, office: false }
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(status < 400 ? { success: true, data: body } : body), { status })
const calls: { method: string; body: unknown }[] = []
let replies: (() => Response)[] = []

beforeEach(() => {
  calls.length = 0; replies = []; locale.value = 'en-CA'
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    calls.push({ method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined })
    return replies.shift()!()
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('a member’s access, on their page', () => {
  it('ends access only after a reason and a confirmation, then says what happened', async () => {
    replies = [() => answer(base), () => answer({ ...base, access: 'ended' })]
    render(<MemberAccessPanel memberId={ID} />)
    const end = await screen.findByRole('button', { name: 'End access' })
    expect(end).toBeDisabled()
    await userEvent.type(screen.getByLabelText(/Reason/), 'Left the bargaining unit')
    await userEvent.click(end)
    expect(calls).toHaveLength(1)
    expect(screen.getByText(/Their sessions close at once/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'End access now' }))
    await screen.findByText('Access ended. Any open session was closed.')
    expect(calls[1]).toEqual({ method: 'POST', body: { action: 'end', reason: 'Left the bargaining unit' } })
    expect(screen.getByRole('button', { name: 'Restore access' })).toBeInTheDocument()
  })

  it('shows nothing to someone who does not administer the membership', async () => {
    replies = [() => answer({ error: 'Forbidden', code: 'FORBIDDEN' }, 403)]
    const { container } = render(<MemberAccessPanel memberId={ID} />)
    await waitFor(() => expect(container).toBeEmptyDOMElement())
  })

  it('offers nobody control over their own access', async () => {
    replies = [() => answer({ ...base, own: true })]
    render(<MemberAccessPanel memberId={ID} />)
    await screen.findByText('Another administrator must change your own access.')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('warns before an office holder loses access, and offers no way back here', async () => {
    replies = [() => answer({ ...base, office: true }), () => answer({ ...base, office: true, access: 'ended' })]
    render(<MemberAccessPanel memberId={ID} />)
    await userEvent.type(await screen.findByLabelText(/Reason/), 'Term ended')
    await userEvent.click(screen.getByRole('button', { name: 'End access' }))
    expect(screen.getByText(/their access cannot be restored here/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'End access now' }))
    await screen.findByText(/needs an independent approval/)
    expect(screen.queryByRole('button', { name: 'Restore access' })).not.toBeInTheDocument()
  })

  it('says why a change was refused, in the reader’s language', async () => {
    locale.value = 'fr-CA'
    replies = [() => answer({ ...base, access: 'ended' }), () => answer({ success: false, error: 'This person has no account here. Send them an invitation instead.', code: 'CONFLICT' }, 409)]
    render(<MemberAccessPanel memberId={ID} />)
    await userEvent.type(await screen.findByLabelText(/Motif/), 'De retour')
    await userEvent.click(screen.getByRole('button', { name: 'Rétablir l’accès' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Cette personne n’a pas de compte ici. Envoyez-lui plutôt une invitation.')
  })
})
