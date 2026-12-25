import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The buyer of a workbook is sent the claim link; nothing is sent, and no success is reported, when the buyer, the public address or the
// sender is missing. The e-mail sender is mocked: no message leaves the test.
const m = vi.hoisted(() => ({ sendEmail: vi.fn() }))
vi.mock('@/lib/email-service', () => ({ sendEmail: m.sendEmail }))

import { deliverWorkbookClaimCredential } from '../claim-delivery'

const ID = '00000000-0000-4000-8000-000000000042'
const TOKEN = 'tok_abcdefghijklmnopqrstuvwxyz0123456789'
const order = { workbookId: ID, claimToken: TOKEN, buyerEmail: 'buyer@example.org' }

describe('workbook claim credential delivery', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://app.example.org/')
    m.sendEmail.mockResolvedValue({ success: true })
  })
  afterEach(() => vi.unstubAllEnvs())

  it.each([
    ['fr', 'fr-CA', 'Récupérez votre cahier de continuité'],
    ['fr-CA', 'fr-CA', 'Récupérez votre cahier de continuité'],
    ['en', 'en-CA', 'Claim your continuity workbook'],
    [undefined, 'en-CA', 'Claim your continuity workbook'],
  ])('e-mails the buyer the claim page link in the language of the purchase (%s)', async (locale, path, subject) => {
    await expect(deliverWorkbookClaimCredential({ ...order, locale })).resolves.toEqual({ delivered: true })
    expect(m.sendEmail).toHaveBeenCalledTimes(1)
    const sent = m.sendEmail.mock.calls[0][0] as { to: Array<{ email: string }>; html: string; subject: string }
    expect(sent.to).toEqual([{ email: 'buyer@example.org', name: 'buyer@example.org' }])
    expect(sent.html).toContain(`https://app.example.org/${path}/workbook/claim?token=${TOKEN}&amp;workbookId=${ID}`)
    expect(sent.subject).toBe(subject)
  })

  it.each([undefined, null, '', 'not-an-email', `${'a'.repeat(250)}@example.org`])('sends nothing without a usable buyer e-mail', async (buyerEmail) => {
    await expect(deliverWorkbookClaimCredential({ ...order, buyerEmail })).resolves.toEqual({ delivered: false, reason: 'NO_BUYER_EMAIL' })
    expect(m.sendEmail).not.toHaveBeenCalled()
  })

  it('sends nothing without a configured public address', async () => {
    vi.stubEnv('NEXT_PUBLIC_APP_URL', '')
    await expect(deliverWorkbookClaimCredential(order)).resolves.toEqual({ delivered: false, reason: 'APP_URL_NOT_CONFIGURED' })
    expect(m.sendEmail).not.toHaveBeenCalled()
  })

  it('reports a failed or unconfigured sender as not delivered', async () => {
    m.sendEmail.mockResolvedValue({ success: false, error: 'RESEND_API_KEY not configured' })
    await expect(deliverWorkbookClaimCredential(order)).resolves.toEqual({ delivered: false, reason: 'SEND_FAILED' })
  })
})
