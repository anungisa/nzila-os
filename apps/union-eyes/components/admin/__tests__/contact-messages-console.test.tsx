// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { readFileSync } from 'node:fs'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ContactMessagesConsole, INQUIRIES, ROLES } from '../contact-messages-console'

const message = (id: number, over = {}) => ({
  id: `11111111-1111-4111-8111-11111111111${id}`, receivedAt: '2026-12-01T10:00:00.000Z', firstName: 'Sam', lastName: 'Roy', email: `sam${id}@example.test`, organization: 'Local 1',
  role: 'steward', inquiryType: 'pricing', message: 'What does it cost?', crmStatus: 'failed', retainUntil: '2028-12-01T10:00:00.000Z', ...over,
})
const show = (locale = 'en-CA') => render(<NextIntlClientProvider locale={locale} messages={{}}><ContactMessagesConsole /></NextIntlClientProvider>)
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('contact messages', () => {
  it('shows who wrote, what they wrote, how to answer and whether the copy failed', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer({ success: true, data: { messages: [message(1), message(2, { inquiryType: 'typed-by-hand', message: null })], more: false } })))
    show('fr-CA')
    expect(await screen.findAllByRole('heading', { name: 'Sam Roy' })).toHaveLength(2)
    expect(screen.getByRole('link', { name: 'sam1@example.test' })).toHaveAttribute('href', 'mailto:sam1@example.test')
    expect(screen.getByText(/Tarification/)).toBeInTheDocument()
    expect(screen.getByText('Aucun texte n’a été écrit.')).toBeInTheDocument()
    expect(screen.queryByText(/typed-by-hand/)).not.toBeInTheDocument()
    expect(screen.getAllByText(/Non copié/)).toHaveLength(2)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('adds older messages below the ones shown', async () => {
    const fetched = vi.fn(async (url: string) => answer({ data: url.includes('beforeId') ? { messages: [message(2)], more: false } : { messages: [message(1)], more: true } }))
    vi.stubGlobal('fetch', fetched)
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Show older messages' }))
    expect(await screen.findByText('sam2@example.test')).toBeInTheDocument()
    expect(screen.getByText('sam1@example.test')).toBeInTheDocument()
    expect(fetched.mock.calls[1]![0]).toContain('beforeAt=2026-12-01T10%3A00%3A00.000Z')
  })

  it('never shows a failed read as an empty list', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer({ error: 'Forbidden' }, 403)))
    show()
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument())
    expect(screen.queryByText('No message is on record.')).not.toBeInTheDocument()
  })

  it('words every choice of the public form', () => {
    const form = readFileSync('app/(marketing)/contact/contact-form.tsx', 'utf8')
    const values = [...form.matchAll(/<SelectItem value="([^"]+)"/g)].map((match) => match[1]!)
    expect(values.length).toBeGreaterThan(8)
    expect(values.filter((value) => !INQUIRIES[value] && !ROLES[value])).toEqual([])
  })
})
