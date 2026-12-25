// @vitest-environment jsdom
/**
 * C02/O01: the real senders, the installed provider SDK and real sockets against one controlled synthetic inbox.
 * The displayed state must match what that inbox actually holds. This is not evidence about the live provider.
 */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { randomUUID } from 'node:crypto'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/communications/address-suppression', () => ({
  extractAddress: (value: string) => value, suppressedAddressHashes: async () => new Set<string>(), isAddressSuppressed: () => false,
}))
vi.mock('@/components/admin/representative-matching-profiles', () => ({ default: () => null }))
vi.mock('next-intl', () => ({ useLocale: () => 'en-CA' }))

type Mail = { to: string | string[]; subject: string; html?: string; text?: string }
type Mode = 'accept' | 'reject' | 'throttle' | 'accept-then-drop' | 'accept-without-id'
let server: Server, base: string, mode: Mode, attempts: number
const inbox: Mail[] = []
const realFetch = globalThis.fetch

beforeAll(async () => {
  server = createServer((request, response) => {
    let body = ''
    request.on('data', chunk => { body += chunk })
    request.on('end', () => {
      attempts += 1
      const json = (status: number, value: unknown) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(value)) }
      if (mode === 'reject') return json(422, { name: 'validation_error', message: 'Synthetic refusal', statusCode: 422 })
      if (mode === 'throttle') return json(429, { name: 'rate_limit_exceeded', message: 'Synthetic throttle', statusCode: 429 })
      inbox.push(JSON.parse(body) as Mail)
      if (mode === 'accept-then-drop') return void request.socket.destroy()
      return json(200, mode === 'accept-without-id' ? {} : { id: randomUUID() })
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  vi.stubEnv('RESEND_BASE_URL', base)
  vi.stubEnv('RESEND_API_KEY', 're_controlled_synthetic_sink_only')
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'http://localhost:3000')
})
beforeEach(() => { inbox.length = 0; attempts = 0; mode = 'accept' })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
afterAll(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); vi.unstubAllEnvs() })

const invitation = () => ({ success: true as const, inviteId: randomUUID(), token: 'synthetic-invitation-bearer', email: 'recipient@example.invalid', role: 'member', expiresAt: new Date(Date.now() + 86_400_000) })

/** Renders the administrator's actual screen, answering its request with the actual delivery result. */
async function displayedAfterInviting() {
  const { deliverOrganizationInvitation } = await import('@/lib/members/invitation-delivery')
  const { default: OrganizationInvitations } = await import('@/components/admin/organization-invitations')
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input instanceof Request ? input.url : input).startsWith(base)) return realFetch(input, init)
    if (init?.method === 'POST') return Response.json(await deliverOrganizationInvitation(invitation() as never), { status: 201 })
    return Response.json({ invitations: [] })
  })
  render(<OrganizationInvitations />)
  fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'recipient@example.invalid' } })
  const create = screen.getByRole('button', { name: 'Create invitation' })
  await vi.waitFor(() => expect(create).toBeEnabled())
  fireEvent.click(create)
  return (await screen.findByText(/Invitation email submitted|email submission could not be confirmed/)).textContent
}

describe('invitation state against a controlled synthetic inbox', () => {
  it('says submitted, never received, when the inbox holds the invitation', async () => {
    expect(await displayedAfterInviting()).toBe('Invitation email submitted. Inbox receipt has not been confirmed.')
    expect(inbox).toHaveLength(1)
    expect([inbox[0].to].flat().join()).toContain('recipient@example.invalid')
    expect(inbox[0].html).toContain('/en-CA/invite/accept?token=synthetic-invitation-bearer')
  })
  it.each([['reject', 0], ['accept-then-drop', 1], ['accept-without-id', 1]] as const)(
    'never claims submission after %s and sends no second message', async (outcome, held) => {
      mode = outcome
      expect(await displayedAfterInviting()).toMatch(/email submission could not be confirmed/)
      expect(attempts).toBe(1)
      expect(inbox).toHaveLength(held)
    })
})

describe('deadline reminder state against the same inbox', () => {
  const reminder = { recipientEmail: 'handler@example.invalid', recipientLocale: 'fr-CA', subject: 'Rappel synthétique', correlationId: randomUUID(),
    daysToDeadline: 2, deadlineKind: 'filing deadline', claimUrl: 'http://localhost:3000/fr-CA/dashboard/claims/synthetic', organizationId: randomUUID() }
  it('records sent only with the accepted message identity', async () => {
    const { deliverDeadlineReminderEmail } = await import('@/lib/deadline-engine/email-adapter')
    expect(await deliverDeadlineReminderEmail(reminder)).toMatchObject({ kind: 'sent', providerMessageId: expect.any(String) })
    expect(inbox).toHaveLength(1)
    expect(inbox[0].text ?? inbox[0].html).toContain('Rappel d’échéance Union Eyes')
  })
  it('separates a refusal from a condition worth retrying', async () => {
    const { deliverDeadlineReminderEmail } = await import('@/lib/deadline-engine/email-adapter')
    mode = 'reject'
    expect((await deliverDeadlineReminderEmail(reminder)).kind).toBe('permanent_failure')
    mode = 'throttle'
    expect((await deliverDeadlineReminderEmail(reminder)).kind).toBe('transient_failure')
    expect(inbox).toHaveLength(0)
  })
})
