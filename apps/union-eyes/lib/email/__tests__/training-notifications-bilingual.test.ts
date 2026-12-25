import { existsSync } from 'node:fs';
import { render } from '@react-email/render';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('@/lib/email-service', () => ({ getFromEmail: () => 'from@example.test', sendResendEmail: m.send }));
vi.mock('@/lib/education/reminder-delivery', () => ({ claimEducationReminder: vi.fn(), releaseEducationReminder: vi.fn() }));
vi.mock('@/lib/db/with-rls-context', () => ({ withSystemContext: vi.fn() }));
import { sendCertificationExpiryWarning, sendSessionReminder } from '../training-notifications';

const sent = async () => {
  const mail = m.send.mock.lastCall![0] as { subject: string; react: ReactElement };
  return { subject: mail.subject, html: await render(mail.react) };
};

describe('scheduled education mail', () => {
  beforeEach(() => { vi.clearAllMocks(); m.send.mockResolvedValue({ success: true, messageId: 'm1' }); });

  it.each([[1, 'Rappel : formation demain'], [7, 'Rappel : formation dans 7 jours']])(
    'sends a session reminder in English and French, %s day(s) ahead', async (daysUntilSession, french) => {
      await sendSessionReminder({ toEmail: 'a@example.test', memberName: '<b>Alex</b>', courseName: 'Steward basics', sessionDate: '2027-01-12',
        sessionTime: '09:00', daysUntilSession, location: 'Hall 2' });
      const { subject, html } = await sent();
      expect(subject).toContain('Reminder: Training Session');
      expect(subject).toContain(french);
      expect(html).toContain('Session Details');
      expect(html).toContain('Voir les détails de la séance');
      expect(html).toMatch(/lang="fr-CA"/);
      expect(html).not.toContain('<b>Alex</b>');
      expect(html).toContain('/en-CA/dashboard/education');
      expect(html).toContain('/fr-CA/dashboard/education');
    });

  it('sends a certification warning in English and French', async () => {
    await sendCertificationExpiryWarning({ toEmail: 'a@example.test', memberName: 'Alex', certificationName: 'H&S', certificateNumber: 'C-1',
      expiryDate: '2027-01-12', daysUntilExpiry: 30 });
    const { subject, html } = await sent();
    expect(subject).toContain('Certification Expires in 30 Days');
    expect(subject).toContain('Certification expirant dans 30 jours');
    expect(html).toContain('Numéro de certificat');
  });

  it('links to a page that exists', () => {
    expect(existsSync(new URL('../../../app/[locale]/dashboard/education/page.tsx', import.meta.url))).toBe(true);
  });
});
