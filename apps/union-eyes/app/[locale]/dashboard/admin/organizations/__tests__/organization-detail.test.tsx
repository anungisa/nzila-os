// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { NextIntlClientProvider } from 'next-intl';
import { SWRConfig } from 'swr';
import enCA from '@/messages/en-CA.json';
import OrganizationDetailPage from '../[id]/page';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), useParams: () => ({ id: 'org-a', locale: 'en-CA' }) }));
vi.mock('@/components/organization/organization-breadcrumb', () => ({ OrganizationBreadcrumb: () => null }));
vi.mock('@/components/organization/organization-analytics', () => ({ OrganizationAnalytics: () => null }));
vi.mock('@/components/organization/organization-members', () => ({ OrganizationMembers: () => null }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The directory entry an administrator above the organization receives: the affiliation, and no count but the organizations below it. */
const directoryEntry = {
  id: 'org-a', name: 'Local 100', slug: 'local-100', organization_type: 'local', parent_id: 'org-p', hierarchy_level: 2, hierarchy_path: ['org-p'], status: 'active', childCount: 0,
};

function renderPage(organization: Record<string, unknown>) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => ({
    ok: true, status: 200, json: async () => ({ data: new URL(url, 'http://localhost').pathname === '/api/organizations/org-a' ? organization : [] }),
  })));
  render(
    <NextIntlClientProvider locale="en-CA" messages={enCA}>
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0, shouldRetryOnError: false }}>
        <OrganizationDetailPage />
      </SWRConfig>
    </NextIntlClientProvider>,
  );
}

const words = enCA.adminOrganizationsDetailPage;
const figure = (label: string) => within(screen.getByText(label).parentElement as HTMLElement).getByText(/^(\d+|—)$/).textContent;

describe('the counts of an organization', () => {
  it('shows a dash for each count the server withholds, and the count it does report', async () => {
    renderPage(directoryEntry);
    expect(await screen.findByRole('heading', { name: 'Local 100' })).toBeInTheDocument();
    expect(figure(words.totalMembersLabel)).toBe('—');
    expect(figure(words.activeClaimsLabel)).toBe('—');
    expect(figure(words.totalClaimsLabel)).toBe('—');
    expect(figure(words.subOrganizationsLabel)).toBe('0');
    expect(screen.getByRole('tab', { name: `${words.membersTab} (—)` })).toBeInTheDocument();
  });

  it('shows a reported zero as zero', async () => {
    renderPage({ ...directoryEntry, memberCount: 0, activeClaims: 0, totalClaims: 7, childCount: 3 });
    expect(await screen.findByRole('heading', { name: 'Local 100' })).toBeInTheDocument();
    expect(figure(words.totalMembersLabel)).toBe('0');
    expect(figure(words.activeClaimsLabel)).toBe('0');
    expect(figure(words.totalClaimsLabel)).toBe('7');
    expect(figure(words.subOrganizationsLabel)).toBe('3');
  });
});
