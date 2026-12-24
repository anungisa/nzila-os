// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiFailure } from '@/lib/client/api-envelope'
import { DATA_CLASS_IDS } from '@/lib/retention/data-classes'
import { DATA_CLASS_WORDS } from '@/lib/retention/data-class-words'
import { LegalHoldPanel } from './legal-hold-panel'

afterEach(cleanup)
const ID = '11111111-1111-4111-8111-111111111111'
const NEW = '22222222-2222-4222-8222-222222222222'
const hold = (over: Record<string, unknown> = {}) => ({
  id: ID, data_classes: ['case_file'], resource_ids: null, reason: 'Pending arbitration of a grievance', legal_authority: 'Notice of 4 May', placed_by: 'other', placed_at: '2026-05-04T12:00:00Z',
  released_by: null, released_at: null, release_reason: null, ...over,
})
const show = (api: (path: string, body?: unknown) => Promise<unknown>, locale = 'en-CA') => render(<NextIntlClientProvider locale={locale} messages={{}}><LegalHoldPanel api={api} userId="me" /></NextIntlClientProvider>)

describe('LegalHoldPanel', () => {
  it('names every data class the service knows', () => expect(Object.keys(DATA_CLASS_WORDS).sort()).toEqual([...DATA_CLASS_IDS].sort()))

  it('releases a hold someone else placed, once the server shows it released, and never offers the placer that control', async () => {
    let rows = [hold(), hold({ id: NEW, placed_by: 'me' })]
    const api = vi.fn(async (path: string, body?: unknown) => {
      if (!body) return { holds: rows }
      expect(path).toBe(`/api/admin/retention/legal-holds/${ID}/release`)
      rows = [hold({ released_by: 'me', released_at: '2026-06-01T12:00:00Z', release_reason: (body as { reason: string }).reason }), rows[1]]
      return rows[0]
    })
    show(api)
    const [theirs, mine] = await screen.findAllByTestId('legal-hold')
    expect(within(mine).queryByRole('button')).toBeNull()
    expect(mine).toHaveTextContent('Another administrator must release a hold you placed.')
    fireEvent.change(within(theirs).getByLabelText(/Why the hold ends/), { target: { value: 'The arbitration has concluded' } })
    fireEvent.submit(within(theirs).getByRole('button', { name: 'Release this hold' }).closest('form')!)
    expect(await screen.findByRole('status')).toHaveTextContent('Saved and read back')
    expect(screen.getAllByTestId('legal-hold')[0]).toHaveTextContent('Released by you')
  })

  it('places a hold over the chosen classes, and does not claim it when the server does not show it', async () => {
    const api = vi.fn(async (_path: string, body?: unknown) => (body ? hold({ id: NEW, placed_by: 'me' }) : { holds: [] }))
    show(api)
    const form = (await screen.findByRole('button', { name: 'Place the hold' })).closest('form')!
    fireEvent.submit(form)
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose at least one kind of record')
    expect(api.mock.calls.filter(([, body]) => body)).toHaveLength(0)
    fireEvent.click(within(form).getByLabelText('Case files, deadlines and decisions'))
    fireEvent.change(within(form).getByLabelText(/Legal authority/), { target: { value: 'Order 12-3' } })
    fireEvent.change(within(form).getByLabelText(/^Reason/), { target: { value: 'Preserve for the hearing' } })
    fireEvent.submit(form)
    expect(await screen.findByText(/could not be confirmed/)).toBeInTheDocument()
    expect(api.mock.calls.find(([, body]) => body)![1]).toEqual({ dataClasses: ['case_file'], legalAuthority: 'Order 12-3', reason: 'Preserve for the hearing' })
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('states the refusal in French', async () => {
    show(vi.fn(async () => { throw new ApiFailure(403, 'A hold is released by an administrator other than the one who placed it') }), 'fr-CA')
    expect(await screen.findByRole('alert')).toHaveTextContent('Une mise en suspens est levée par un autre administrateur que celui qui l’a imposée.')
  })
})
