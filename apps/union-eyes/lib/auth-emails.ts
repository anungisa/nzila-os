import { createHash } from 'node:crypto'
/**
 * Auth-related email senders for UnionEyes.
 *
 * These are the last mile that turns a platform-auth token into an actual
 * email. They call the canonical Resend-backed `sendEmail` in
 * `@/lib/email-service`; if RESEND_API_KEY is not configured, the sender
 * returns `{success: false}` and the calling handler decides whether to
 * treat that as a soft-failure (dev) or a hard-failure (prod).
 *
 * All templates are inline HTML — deliberately small, brand-minimal, and
 * accessible. No external template engine. No marketing copy.
 */
import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { authEmailLocale } from '@/lib/auth-email-locale'
import { sendEmail } from '@/lib/email-service'
import { logger } from '@/lib/logger'
import { isLocalQaRuntime } from '@/lib/runtime/production-guard'

/** The owned QA runtime keeps the bearer the email would have carried, so acceptance can be proven without a mail provider. */
function recordFixtureInvitation(to: string, token: string): void {
  const state = process.env.UE_RUNTIME_STATE_DIR
  if (!state || !isLocalQaRuntime()) return
  mkdirSync(state, { recursive: true, mode: 0o700 })
  appendFileSync(join(state, 'invitation-outbox.jsonl'), `${JSON.stringify({ to, token, at: new Date().toISOString() })}\n`, { mode: 0o600 })
}

function getAppBaseUrl(): string {
  return (
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.APP_BASE_URL ||
    'http://localhost:3000'
  )
}

function escape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function wrap(bodyHtml: string, preheader: string, locale: string): string {
  const french = locale === 'fr'
  return `<!doctype html>
<html lang="${locale}">
  <head>
    <meta charset="utf-8" />
    <title>UnionEyes</title>
  </head>
  <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background:#f5f5f5; padding:24px; margin:0;">
    <span style="display:none !important; visibility:hidden; opacity:0; overflow:hidden; mso-hide:all; height:0; width:0; max-height:0; max-width:0; font-size:0;">${escape(preheader)}</span>
    <div style="max-width:560px; margin:0 auto; background:#ffffff; border-radius:12px; padding:32px;">
      <div style="font-weight:700; font-size:20px; color:#111; margin-bottom:24px;">UnionEyes</div>
      ${bodyHtml}
      <hr style="border:none; border-top:1px solid #e5e5e5; margin:32px 0;" />
      <p style="color:#888; font-size:12px; line-height:1.5; margin:0;">
        ${french ? 'Si vous n’attendiez pas ce courriel, vous pouvez l’ignorer. Pour toute question sur la sécurité de votre compte, contactez' : 'If you did not expect this email, you can safely ignore it. For account security questions, contact'} <a href="mailto:support@unioneyes.app" style="color:#2563eb; text-decoration:none;">support@unioneyes.app</a>.
      </p>
    </div>
  </body>
</html>`
}

/** Send a magic-link sign-in email. Returns {success,messageId?} or {success:false,error}. */
export async function sendMagicLinkEmail(opts: {
  to: string
  locale?: string
  token: string
  expiresAt: Date
  ipAddress?: string | null
}): Promise<{ success: boolean; error?: string; messageId?: string }> {
  const locale = authEmailLocale(opts.locale)
  const french = locale === 'fr'
  const verifyUrl = `${getAppBaseUrl()}/${french ? 'fr-CA' : 'en-CA'}/magic-link/verify?token=${encodeURIComponent(opts.token)}`
  const minutes = Math.max(1, Math.round((opts.expiresAt.getTime() - Date.now()) / 60000))
  const ipLine = opts.ipAddress
    ? `<p style="color:#666; font-size:12px; margin:16px 0 0;">${french ? 'Demande provenant de l’adresse IP' : 'Request came from IP'} ${escape(opts.ipAddress)}.</p>`
    : ''
  const body = `
    <h1 style="font-size:20px; color:#111; margin:0 0 16px;">${french ? 'Votre lien de connexion' : 'Your sign-in link'}</h1>
    <p style="color:#333; line-height:1.6; margin:0 0 24px;">
      ${french ? `Cliquez sur le bouton ci-dessous pour vous connecter. Ce lien est valide pendant ${minutes} minutes et ne peut être utilisé qu’une seule fois.` : `Tap the button below to sign in. This link is valid for the next ${minutes} minutes and can only be used once.`}
    </p>
    <p style="margin:0 0 24px;">
      <a href="${verifyUrl}" style="display:inline-block; background:#2563eb; color:#fff; padding:12px 24px; border-radius:8px; text-decoration:none; font-weight:600;">${french ? 'Se connecter à UnionEyes' : 'Sign in to UnionEyes'}</a>
    </p>
    <p style="color:#666; font-size:13px; line-height:1.5; margin:0 0 8px;">
      ${french ? 'Ou copiez et collez cette adresse dans votre navigateur :' : 'Or copy and paste this URL into your browser:'}
    </p>
    <p style="color:#2563eb; font-size:13px; word-break:break-all; margin:0;">${escape(verifyUrl)}</p>
    ${ipLine}
  `
  return sendEmail({
    to: [{ email: opts.to, name: opts.to }],
    subject: french ? 'Votre lien de connexion UnionEyes' : 'Your UnionEyes sign-in link',
    html: wrap(body, french ? `Connexion à UnionEyes — valide pendant ${minutes} minutes` : `Sign in to UnionEyes — valid for ${minutes} minutes`, locale),
  })
}

function roleLabel(role: string, french: boolean): string {
  const roles: Record<string, string> = { member: 'membre', steward: 'délégué', chief_steward: 'délégué en chef', officer: 'dirigeant', admin: 'administrateur de l’organisation' }
  return french ? roles[role] ?? role : role
}

/** Send an invite email. */
export async function sendInviteEmail(opts: {
  to: string
  invitationId?: string
  locale?: string
  token: string
  expiresAt: Date
  role: string
  organizationName?: string
  inviterName?: string
}): Promise<{ success: boolean; error?: string; messageId?: string }> {
  const locale = authEmailLocale(opts.locale)
  const french = locale === 'fr'
  const acceptUrl = `${getAppBaseUrl()}/${french ? 'fr-CA' : 'en-CA'}/invite/accept?token=${encodeURIComponent(opts.token)}`
  recordFixtureInvitation(opts.to, opts.token)
  const days = Math.max(1, Math.round((opts.expiresAt.getTime() - Date.now()) / (24 * 60 * 60 * 1000)))
  const who = opts.inviterName ? escape(opts.inviterName) : french ? 'Un collègue' : 'A colleague'
  const org = opts.organizationName ? escape(opts.organizationName) : french ? 'son organisation' : 'their organization'
  const body = `
    <h1 style="font-size:20px; color:#111; margin:0 0 16px;">${french ? 'Vous avez reçu une invitation à UnionEyes' : "You've been invited to UnionEyes"}</h1>
    <p style="color:#333; line-height:1.6; margin:0 0 8px;">
      ${french ? `${who} vous invite à rejoindre <strong>${org}</strong> sur UnionEyes avec le rôle <strong>${escape(roleLabel(opts.role, true))}</strong>.` : `${who} has invited you to join <strong>${org}</strong> on UnionEyes as <strong>${escape(opts.role)}</strong>.`}
    </p>
    <p style="color:#333; line-height:1.6; margin:0 0 24px;">
      ${french ? `Cette invitation est valide pendant ${days} jour${days === 1 ? '' : 's'}.` : `This invitation is valid for the next ${days} day${days === 1 ? '' : 's'}.`}
    </p>
    <p style="margin:0 0 24px;">
      <a href="${acceptUrl}" style="display:inline-block; background:#2563eb; color:#fff; padding:12px 24px; border-radius:8px; text-decoration:none; font-weight:600;">${french ? 'Accepter l’invitation' : 'Accept invitation'}</a>
    </p>
    <p style="color:#666; font-size:13px; line-height:1.5; margin:0 0 8px;">
      ${french ? 'Ou copiez et collez cette adresse dans votre navigateur :' : 'Or copy and paste this URL into your browser:'}
    </p>
    <p style="color:#2563eb; font-size:13px; word-break:break-all; margin:0;">${escape(acceptUrl)}</p>
  `
  return sendEmail({
    to: [{ email: opts.to, name: opts.to }],
    subject: french ? 'Invitation à rejoindre UnionEyes' : 'Invitation to join UnionEyes',
    html: wrap(body, french ? 'Invitation à rejoindre UnionEyes' : 'Invitation to join UnionEyes', locale),
  }, { feature: 'organization-invitation', correlationId: opts.invitationId, sensitiveContent: true, disableRetry: true,
    ...(opts.invitationId ? { qualificationSource: { kind: 'organization-invitation' as const, invitationId: opts.invitationId, tokenSha256: createHash('sha256').update(opts.token).digest('hex') } } : {}),
  })
}

/** Send a password-reset email. */
export async function sendPasswordResetEmail(opts: {
  to: string
  locale?: string
  token: string
  expiresAt: Date
}): Promise<{ success: boolean; error?: string; messageId?: string }> {
  const locale = authEmailLocale(opts.locale)
  const french = locale === 'fr'
  const resetUrl = `${getAppBaseUrl()}/${french ? 'fr-CA' : 'en-CA'}/reset-password?token=${encodeURIComponent(opts.token)}`
  const minutes = Math.max(1, Math.round((opts.expiresAt.getTime() - Date.now()) / 60000))
  const body = `
    <h1 style="font-size:20px; color:#111; margin:0 0 16px;">${french ? 'Réinitialiser votre mot de passe' : 'Reset your password'}</h1>
    <p style="color:#333; line-height:1.6; margin:0 0 24px;">
      ${french ? `Nous avons reçu une demande de réinitialisation de votre mot de passe UnionEyes. Cliquez sur le bouton ci-dessous pour en définir un nouveau. Ce lien est valide pendant ${minutes} minutes et ne peut être utilisé qu’une seule fois.` : `We received a request to reset your UnionEyes password. Tap the button below to set a new one. This link is valid for ${minutes} minutes and can only be used once.`}
    </p>
    <p style="margin:0 0 24px;">
      <a href="${resetUrl}" style="display:inline-block; background:#2563eb; color:#fff; padding:12px 24px; border-radius:8px; text-decoration:none; font-weight:600;">${french ? 'Définir un nouveau mot de passe' : 'Set new password'}</a>
    </p>
    <p style="color:#666; font-size:13px; line-height:1.5; margin:0 0 8px;">
      ${french ? 'Ou copiez et collez cette adresse dans votre navigateur :' : 'Or copy and paste this URL into your browser:'}
    </p>
    <p style="color:#2563eb; font-size:13px; word-break:break-all; margin:0;">${escape(resetUrl)}</p>
  `
  return sendEmail({
    to: [{ email: opts.to, name: opts.to }],
    subject: french ? 'Réinitialiser votre mot de passe UnionEyes' : 'Reset your UnionEyes password',
    html: wrap(body, french ? 'Réinitialiser votre mot de passe UnionEyes' : 'Reset your UnionEyes password', locale),
  })
}

/**
 * Log + audit delivery failures for security-sensitive emails.
 * Callers pass the audit-write themselves (we stay decoupled), but this
 * helper ensures the error is observable in app logs.
 */
export function logEmailDeliveryFailure(
  kind: 'magic_link' | 'invite' | 'password_reset',
  to: string,
  error: string | undefined,
): void {
  logger.error(`Email delivery failed (${kind})`, new Error(error ?? 'Unknown'))
  logger.warn('Auth email not delivered', { kind, to })
}
