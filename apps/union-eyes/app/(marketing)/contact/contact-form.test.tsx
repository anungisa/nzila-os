// @vitest-environment jsdom
/** The contact form reads in the language of the page it stands on: its labels, its choices, its examples, and what it says when a message is sent or refused. */
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import en from '@/messages/en-CA.json'

const h = vi.hoisted(() => ({ locale: 'fr-CA' }))
vi.mock('next-intl', async () => (await import('@/tests/support/catalog-next-intl')).catalogNextIntl(() => h.locale))
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }))

import { ContactForm } from './contact-form'

afterEach(() => { cleanup(); vi.unstubAllGlobals(); h.locale = 'fr-CA' })

/** Every sentence of the form in English that differs in French. */
const form = en.marketing.contact.form
const english = Object.values(form).filter((value): value is string => typeof value === 'string' && /\s/.test(value) && !value.includes('<'))

async function send(container: HTMLElement) {
  fireEvent.submit(container.querySelector('form')!)
}

describe('the contact form', () => {
  it('holds no English on the French page', () => {
    const { container } = render(<ContactForm />)
    expect(screen.getByLabelText(/Prénom/)).toHaveAttribute('placeholder', 'Marie')
    expect(screen.getByRole('button', { name: 'Envoyer le message' })).toBeInTheDocument()
    const shown = `${container.textContent} ${[...container.querySelectorAll('[placeholder]')].map((field) => field.getAttribute('placeholder')).join(' ')}`
    expect(english.filter((sentence) => shown.includes(sentence))).toEqual([])
    expect(shown).not.toMatch(/\b(?:First Name|Last Name|Email|Send|Select your|Jane|Doe)\b/)
  })

  it('says in French that the message was sent, or that it was not', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false })))
    const refused = render(<ContactForm />)
    await send(refused.container)
    expect(await screen.findByRole('alert')).toHaveTextContent('Une erreur s’est produite.')
    cleanup()

    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true })))
    const sent = render(<ContactForm />)
    await send(sent.container)
    expect(await within(sent.container).findByRole('heading', { name: 'Message envoyé' })).toBeInTheDocument()
  })

  it('keeps its English on the English page', () => {
    h.locale = 'en-CA'
    render(<ContactForm />)
    expect(screen.getByLabelText(/First Name/i)).toHaveAttribute('placeholder', 'Jane')
  })
})
