// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
const intl = vi.hoisted(() => ({ locale: 'en-CA' }));
vi.mock('next-intl', async () => (await import('@/tests/support/catalog-next-intl')).catalogNextIntl(() => intl.locale));
import AIUsagePage from '../page';
const files: string[] = [];
beforeEach(() => {
  files.length = 0;
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: { total: 1, entries: [{ id: 'event-1', timestamp: '2026-12-16T15:00:00.000Z', origin: '=Formule', model: 'model-1', dataClass: 'confidential', userId: 'user-1', organizationId: 'org-1', auditRefId: null }] } }), { status: 200, headers: { 'Content-Type': 'application/json' } })));
  vi.stubGlobal('Blob', class { constructor(parts: string[]) { files.push(parts.join('')); } });
  URL.createObjectURL = vi.fn(() => 'blob:usage'); URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
it.each(['en-CA', 'fr-CA'])('downloads AI usage CSV in active %s with unchanged audit identifiers', async locale => {
  intl.locale = locale;
  render(<AIUsagePage />);
  const button = screen.getByRole('button', { name: locale === 'fr-CA' ? 'Exporter en CSV' : 'Export CSV' });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  expect(files).toHaveLength(1);
  expect(files[0].split('\n')[0]).toBe(locale === 'fr-CA' ? 'Horodatage,Origine,Modèle,Classification des données,Identifiant utilisateur,Identifiant de l’organisation,Référence d’audit' : 'Timestamp,Origin,Model,DataClass,UserId,OrganizationId,AuditRefId');
  expect(files[0]).toContain(locale === 'fr-CA' ? ",Confidentiel,user-1,org-1," : ',confidential,user-1,org-1,');
  expect(files[0]).toContain("2026-12-16T15:00:00.000Z,'=Formule,model-1,");
});
