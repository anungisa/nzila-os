/**
 * Delivery of the workbook claim credential to the buyer.
 *
 * The Stripe webhook issues the single-use claim token when a workbook is paid; this sends the buyer the link to the claim page that redeems
 * it (/workbook/claim). It fails closed, like the continuity-assessment delivery it shares its address rule with (lib/icra/claim-delivery.ts):
 * with no buyer e-mail, no public application address or no configured sender, nothing is sent and the reason is returned, never a success.
 * The token is never logged or returned.
 */
import { sendEmail } from '@/lib/email-service'
import { claimLinkBase } from '@/lib/icra/claim-delivery'

export type WorkbookClaimDeliveryResult =
  | { delivered: true }
  | { delivered: false; reason: 'NO_BUYER_EMAIL' | 'APP_URL_NOT_CONFIGURED' | 'SEND_FAILED' }

const EMAIL_SHAPE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/

export function workbookClaimLink(base: string, locale: 'en-CA' | 'fr-CA', workbookId: string, claimToken: string): string {
  const query = new URLSearchParams({ token: claimToken, workbookId })
  return `${base}/${locale}/workbook/claim?${query.toString()}`
}

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

export async function deliverWorkbookClaimCredential(input: {
  workbookId: string
  claimToken: string
  buyerEmail: string | null | undefined
  locale?: string | null
}): Promise<WorkbookClaimDeliveryResult> {
  const email = (input.buyerEmail ?? '').trim()
  // The length is checked first, which keeps the pattern match cheap whatever was sent.
  if (!email || email.length > 254 || !EMAIL_SHAPE.test(email)) return { delivered: false, reason: 'NO_BUYER_EMAIL' }
  const base = claimLinkBase()
  if (!base) return { delivered: false, reason: 'APP_URL_NOT_CONFIGURED' }

  const fr = (input.locale ?? '').toLowerCase().startsWith('fr')
  const link = escapeHtml(workbookClaimLink(base, fr ? 'fr-CA' : 'en-CA', input.workbookId, input.claimToken))
  const subject = fr ? 'Récupérez votre cahier de continuité' : 'Claim your continuity workbook'
  const html = fr
    ? `<p>Merci pour votre achat.</p><p>Pour lier ce cahier à votre compte institutionnel, ouvrez ce lien en étant connecté avec l’adresse courriel utilisée pour l’achat :</p><p><a href="${link}">${link}</a></p><p>Le lien est à usage unique et expire dans 30 jours.</p>`
    : `<p>Thank you for your purchase.</p><p>To bind this workbook to your institutional account, open this link while signed in with the e-mail address you purchased with:</p><p><a href="${link}">${link}</a></p><p>The link can be used once and expires in 30 days.</p>`

  const result = await sendEmail({ to: [{ email, name: email }], subject, html })
  return result.success ? { delivered: true } : { delivered: false, reason: 'SEND_FAILED' }
}
