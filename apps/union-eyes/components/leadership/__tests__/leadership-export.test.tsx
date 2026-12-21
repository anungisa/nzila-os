// @vitest-environment jsdom
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

const intl = vi.hoisted(() => ({ locale: 'en-CA' }));
vi.mock('next-intl', () => ({ useLocale: () => intl.locale, useTranslations: () => (key: string) => key }));
vi.mock('@/components/ui/dropdown-menu', () => ({
  DropdownMenu: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
  DropdownMenuContent: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
  DropdownMenuTrigger: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
  DropdownMenuItem: ({ children, onClick }: React.PropsWithChildren<{ onClick: () => void }>) => <button onClick={onClick}>{children}</button>,
}));

import { LeadershipExport, type ExportableMetrics } from '../leadership-export';
import { leadershipCSV, leadershipPrintableSummary } from '@/lib/exports/leadership-content';

const metrics: ExportableMetrics = {
  title: 'Rapport <script>alert(1)</script>', generatedAt: '16 décembre 2026', organizationName: 'Section A & B',
  kpi: { 'Délai moyen': 1234.5 },
  employerRows: [{ Employeur: '=SUM(A1)', Dossiers: 2 }, { Dossiers: 3, Employeur: 'B, "C"' }], stewardRows: [],
};
const files: string[] = [];
const write = vi.fn();
const print = vi.fn();
beforeEach(() => {
  files.length = 0;
  write.mockClear(); print.mockClear();
  vi.stubGlobal('Blob', class { constructor(parts: string[]) { files.push(parts.join('')); } });
  URL.createObjectURL = vi.fn(() => 'blob:export'); URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  vi.spyOn(window, 'open').mockReturnValue({ document: { write, close: vi.fn() }, focus: vi.fn(), print } as unknown as Window);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('leadership export locale reaches downloaded and printed content', () => {
  it.each(['en-CA', 'fr-CA'])('uses active %s for CSV sections and printable PDF content', locale => {
    intl.locale = locale;
    render(<LeadershipExport metrics={metrics} />);
    fireEvent.click(screen.getByRole('button', { name: 'csvDetail' }));
    expect(files[0]).toContain(locale === 'fr-CA' ? '# Indicateurs clés de rendement\nIndicateur,Valeur' : '# Key Performance Indicators\nMetric,Value');
    expect(files[0]).toContain("'=SUM(A1),2");
    expect(files[0]).toContain('"B, ""C""",3');
    // CSV numeric facts stay numeric for spreadsheet analysis.
    expect(files[0]).toContain('Délai moyen,1234.5');
    fireEvent.click(screen.getByRole('button', { name: 'pdfSummary' }));
    expect(print).toHaveBeenCalledOnce();
    const html = write.mock.calls[0][0] as string;
    const document = new DOMParser().parseFromString(html, 'text/html');
    expect(document.documentElement.lang).toBe(locale);
    expect(document.querySelector('script')).toBeNull();
    expect(document.title).toBe(metrics.title);
    expect(document.body.textContent).toContain('Section A & B');
    expect(document.body.textContent).toContain(new Intl.NumberFormat(locale).format(1234.5));
    expect(document.body.textContent).toContain(locale === 'fr-CA' ? 'Sommaire par employeur' : 'Employer Summary');
    expect(document.body.textContent).toContain(locale === 'fr-CA' ? 'Aucun dossier' : 'No records');
    expect(document.body.textContent).toContain(locale === 'fr-CA' ? 'Ce rapport est confidentiel.' : 'This report is confidential.');
    expect(document.querySelector('tbody')?.querySelector('td')?.textContent).toBe('Délai moyen');
  });

  it('keeps row cells under their header when object key insertion order differs', () => {
    const parsed = new DOMParser().parseFromString(leadershipPrintableSummary(metrics, 'fr-CA'), 'text/html');
    const rows = parsed.querySelectorAll('table')[1].querySelectorAll('tbody tr');
    expect(Array.from(rows[1].querySelectorAll('td'), cell => cell.textContent)).toEqual(['B, "C"', '3']);
  });

  it('localizes empty exports in both formats', () => {
    const empty = { ...metrics, kpi: {}, employerRows: [], stewardRows: [] };
    expect(leadershipCSV(empty, 'fr-CA')).toContain('Aucun dossier');
    expect(leadershipPrintableSummary(empty, 'fr-CA')).not.toContain('Key Performance Indicators');
    expect(leadershipCSV(empty, 'en-CA')).toContain('No records');
  });
});
