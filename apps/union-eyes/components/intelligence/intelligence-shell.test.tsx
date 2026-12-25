/**
 * @vitest-environment jsdom
 */
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

let query = '';
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(query) }));
vi.mock('next-intl', async () => (await import('@/tests/support/catalog-next-intl')).catalogNextIntl(() => 'fr-CA'));
vi.mock('@/contexts/organization-context', () => ({ useOrganization: () => ({ organizationId: 'org-1', organization: { type: 'union' } }) }));
vi.mock('@/components/onboarding/action-hint', () => ({ ActionHint: () => null }));
vi.mock('@/components/executive/ExecutiveDashboard', () => ({ default: () => <p>indicateurs lus</p> }));
vi.mock('@/components/analytics/analytics-overview-console', () => ({ AnalyticsOverviewConsole: () => <p>aperçu non offert</p> }));

import { IntelligenceShell } from './intelligence-shell';

afterEach(() => { cleanup(); query = ''; });

describe('the intelligence page', () => {
  it('opens on the figures that are read for a role that may see them, not on the notice', () => {
    render(<IntelligenceShell userRole="president" />);
    expect(screen.getAllByRole('tab')[0]).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('indicateurs lus')).toBeInTheDocument();
    expect(screen.queryByText('aperçu non offert')).not.toBeInTheDocument();
  });

  it('opens the other tab when the address asks for it', () => {
    query = 'scope=local';
    render(<IntelligenceShell userRole="president" />);
    expect(screen.getByText('aperçu non offert')).toBeInTheDocument();
  });

  it.each(['president', 'officer', 'steward'])('offers a %s no tab that is a fixed empty list', (role) => {
    render(<IntelligenceShell userRole={role} />);
    expect(screen.getAllByRole('tab')).toHaveLength(role === 'president' ? 2 : 1);
    expect(screen.queryByRole('tab', { name: /mouvement/i })).not.toBeInTheDocument();
  });
});
