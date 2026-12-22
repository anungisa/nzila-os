import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  sendEmail: vi.fn(),
  error: vi.fn(),
  warn: vi.fn(),
}));

vi.mock('@/lib/email-service', () => ({
  sendEmail: mocks.sendEmail,
}));

vi.mock('@/lib/logger', () => ({
  logger: { error: mocks.error, warn: mocks.warn },
}));

import {
  sendMagicLinkEmail,
  sendInviteEmail,
  sendPasswordResetEmail,
  logEmailDeliveryFailure,
} from '../auth-emails';

const future = (ms: number) => new Date(Date.now() + ms);

describe('lib/auth-emails', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.sendEmail.mockResolvedValue({ success: true, messageId: 'm1' });
  });

  describe('sendMagicLinkEmail', () => {
    it('includes the verify link, validity window and IP line', async () => {
      await sendMagicLinkEmail({
        to: 'user@example.com',
        token: 'tok&en',
        expiresAt: future(15 * 60000),
        ipAddress: '1.2.3.4',
      });

      const call = mocks.sendEmail.mock.calls[0][0];
      expect(call.subject).toContain('sign-in link');
      expect(call.html).toContain('/magic-link/verify?token=tok%26en');
      expect(call.html).toContain('IP 1.2.3.4');
    });

    it('omits the IP line when no address is provided', async () => {
      await sendMagicLinkEmail({
        to: 'user@example.com',
        token: 'tok',
        expiresAt: future(60000),
      });
      const call = mocks.sendEmail.mock.calls[0][0];
      expect(call.html).not.toContain('Request came from IP');
    });
  });

  describe('sendInviteEmail', () => {
    it('renders inviter, organization and a pluralized validity window', async () => {
      await sendInviteEmail({
        to: 'invitee@example.com',
        token: 't',
        expiresAt: future(3 * 24 * 60 * 60 * 1000),
        role: 'steward',
        organizationName: 'Local 99',
        inviterName: 'Pat <Lead>',
      });
      const call = mocks.sendEmail.mock.calls[0][0];
      expect(call.html).toContain('Local 99');
      expect(call.html).toContain('Pat &lt;Lead&gt;');
      expect(call.html).toContain('3 days');
    });

    it('binds an organization invitation to its actual ID and disables blind provider retry', async () => {
      await sendInviteEmail({to:'synthetic@example.invalid',token:'synthetic-bearer',invitationId:'00000000-0000-4000-8000-000000000001',expiresAt:future(60000),role:'member'});
      expect(mocks.sendEmail.mock.calls[0][1]).toMatchObject({feature:'organization-invitation',correlationId:'00000000-0000-4000-8000-000000000001',sensitiveContent:true,disableRetry:true});
    });

    it('uses fallbacks and singular day wording', async () => {
      await sendInviteEmail({
        to: 'invitee@example.com',
        token: 't',
        expiresAt: future(24 * 60 * 60 * 1000),
        role: 'member',
      });
      const call = mocks.sendEmail.mock.calls[0][0];
      expect(call.html).toContain('A colleague');
      expect(call.html).toContain('their organization');
      expect(call.html).toContain('1 day');
      expect(call.html).not.toContain('1 days');
    });
  });

  describe('sendPasswordResetEmail', () => {
    it('includes the reset URL and validity window', async () => {
      await sendPasswordResetEmail({
        to: 'user@example.com',
        token: 'rt',
        expiresAt: future(30 * 60000),
      });
      const call = mocks.sendEmail.mock.calls[0][0];
      expect(call.subject).toContain('Reset your UnionEyes password');
      expect(call.html).toContain('/reset-password?token=rt');
    });
  });

  describe('logEmailDeliveryFailure', () => {
    it('logs an error and a warning', () => {
      logEmailDeliveryFailure('magic_link', 'user@example.com', 'SMTP down');
      expect(mocks.error).toHaveBeenCalled();
      expect(mocks.warn).toHaveBeenCalledWith('Auth email not delivered', {
        kind: 'magic_link',
        to: 'user@example.com',
      });
    });

    it('falls back to Unknown when no error string is given', () => {
      logEmailDeliveryFailure('invite', 'user@example.com', undefined);
      const errArg = mocks.error.mock.calls[0][1] as Error;
      expect(errArg.message).toBe('Unknown');
    });
  });
});

// These assertions exercise the actual sender boundary; no mail provider is invoked.
describe('auth email language and credential custody', () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.sendEmail.mockResolvedValue({ success: true, messageId: 'localized' }); });
  it.each([
    ['magic', sendMagicLinkEmail, 'Votre lien de connexion UnionEyes', '/magic-link/verify'],
    ['reset', sendPasswordResetEmail, 'Réinitialiser votre mot de passe UnionEyes', '/reset-password'],
    ['invite', sendInviteEmail, 'Invitation à rejoindre UnionEyes', '/invite/accept'],
  ] as const)('delivers a complete French %s template with the same single-use URL', async (_kind, sender, subject, path) => {
    await sender({ to: 'recipient@example.invalid', token: 'secret&<token>', expiresAt: future(60000), locale: 'fr-CA', role: 'steward', inviterName: '<script>bad</script>', organizationName: '<Org>' });
    const message = mocks.sendEmail.mock.calls[0][0];
    expect(message.subject).toBe(subject);
    expect(message.html).toContain('<html lang="fr">');
    expect(message.html).toContain('Si vous n’attendiez pas ce courriel');
    expect(message.html).toContain('Ou copiez et collez cette adresse');
    expect(message.html).toContain(`/fr-CA${path}?token=secret%26%3Ctoken%3E`);
    expect(message.html).not.toContain('If you did not expect this email');
    expect(message.html).not.toContain('<script>');
    if (_kind === 'invite') { expect(message.html).toContain('&lt;Org&gt;'); expect(message.html).toContain('délégué'); }
  });
  it('preserves provider failure in either language', async () => {
    mocks.sendEmail.mockResolvedValueOnce({ success: false, error: 'unavailable' });
    expect(await sendPasswordResetEmail({ to: 'recipient@example.invalid', token: 'secret', expiresAt: future(60000), locale: 'fr' })).toEqual({ success: false, error: 'unavailable' });
  });
});
