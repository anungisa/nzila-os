// @vitest-environment node
/** The real invitation sender and installed mail SDK, posting over HTTP to a mailbox this test owns. Not evidence about the provider or a real inbox. */
import { randomUUID } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { CreateInviteResult } from '@nzila/platform-auth/invites'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'

const log = vi.hoisted(() => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }))
vi.mock('@/lib/logger', () => ({ logger: log }))
vi.mock('@/lib/communications/address-suppression', async original => ({
  ...await original<typeof import('@/lib/communications/address-suppression')>(), suppressedAddressHashes: async () => new Set<string>(),
}))
// Loaded once the mailbox address is set: the SDK reads it on import, and nothing here may reach the real provider.
let deliverOrganizationInvitation: typeof import('./invitation-delivery')['deliverOrganizationInvitation']

const inbox: Array<{ id: string; to: string; subject: string; html: string }> = []
let answer: 'accept' | 'keep-then-drop' | 'no-receipt' | 'refuse' | 'busy' = 'accept'
let requests = 0, mailbox: Server
const invitation = () => {
  const token = `synthetic-${randomUUID()}`
  return { success: true, inviteId: randomUUID(), email: `${token.slice(0, 18)}@example.test`, role: 'member', token, expiresAt: new Date(Date.now() + 7 * 86_400_000) } satisfies CreateInviteResult
}
const received = (email: string) => inbox.filter(message => message.to.includes(email))

beforeAll(async () => {
  mailbox = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    requests++
    const reply = (status: number, value: unknown) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value))
    if (answer === 'refuse' || answer === 'busy') { reply(answer === 'busy' ? 503 : 422, { name: 'refused', message: `refused ${body}` }); return }
    const mail = JSON.parse(body) as { to: string | string[]; subject: string; html: string }, id = randomUUID()
    inbox.push({ id, to: [mail.to].flat().join(), subject: mail.subject, html: mail.html })
    if (answer === 'keep-then-drop') { request.socket.destroy(); return }
    reply(200, answer === 'no-receipt' ? {} : { id })
  })
  await new Promise<void>(resolve => mailbox.listen(0, '127.0.0.1', resolve))
  const address = mailbox.address()
  if (!address || typeof address === 'string') throw new Error('The mailbox has no address')
  vi.stubEnv('RESEND_BASE_URL', `http://127.0.0.1:${address.port}`)
  vi.stubEnv('RESEND_API_KEY', 're_local_mailbox_only')
  vi.stubEnv('RESEND_FROM_EMAIL', 'invitations@example.test')
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://union.example.test')
  vi.stubEnv('UE_RUNTIME_STATE_DIR', '')
  ;({ deliverOrganizationInvitation } = await import('./invitation-delivery'))
})
beforeEach(() => { vi.clearAllMocks(); requests = 0 })
afterAll(async () => { mailbox.closeAllConnections(); await new Promise<void>(resolve => mailbox.close(() => resolve())); vi.unstubAllEnvs() })

it.each([['en', 'Invitation to join UnionEyes', 'en-CA'], ['fr', 'Invitation à rejoindre UnionEyes', 'fr-CA']])('says sent (%s) when the mailbox holds the one working link', async (locale, subject, path) => {
  answer = 'accept'
  const invite = invitation()
  expect(await deliverOrganizationInvitation(invite, locale)).toEqual({ inviteId: invite.inviteId, expiresAt: invite.expiresAt, delivery: 'sent' })
  expect(received(invite.email)).toEqual([expect.objectContaining({ subject })])
  expect(received(invite.email)[0].html).toContain(`https://union.example.test/${path}/invite/accept?token=${invite.token}`)
})

it.each(['keep-then-drop', 'no-receipt', 'refuse', 'busy'] as const)('never says sent when the provider answers %s, asks once, and keeps the link out of the log', async outcome => {
  answer = outcome
  const invite = invitation()
  expect(await deliverOrganizationInvitation(invite)).toMatchObject({ delivery: 'failed' })
  expect(requests).toBe(1)
  expect(received(invite.email)).toHaveLength(outcome === 'keep-then-drop' || outcome === 'no-receipt' ? 1 : 0)
  const logged = JSON.stringify(Object.values(log).flatMap(method => method.mock.calls), (_key, value) => value instanceof Error ? { message: value.message, stack: value.stack } : value)
  expect(logged).toContain('Email delivery failed (invite)')
  expect(logged).not.toContain(invite.token)
})
