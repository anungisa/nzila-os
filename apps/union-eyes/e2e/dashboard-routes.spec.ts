/**
 * Union-Eyes E2E — dashboard pages that must open for the people who use them.
 *
 * The landing page and the navigation of each role are in authenticated-role-navigation.spec.ts. These are the other
 * everyday pages: each one opens at its address, shows a heading, and shows neither an error nor a missing-page notice.
 */
import { test, expect, type Page } from '@playwright/test';
import { bootstrapE2EAuth, canSignIn, loginAsRole } from './helpers/auth';
import { getFixture, toLocalizedPath, type StakeholderRole } from './helpers/role-fixtures';
import { gotoWithTransientRetry } from './helpers/navigation-assertions';

const BROKEN_PAGE = /internal server error|http\s*5\d\d\b|application error|something went wrong|\b404\b|page not found|could not be found/i;

async function assertPageOpens(page: Page, role: StakeholderRole, path: string, opensAt = path): Promise<void> {
  const { locale } = getFixture(role);
  await gotoWithTransientRetry(page, toLocalizedPath(path, locale));
  await expect.poll(() => new URL(page.url()).pathname).toBe(toLocalizedPath(opensAt, locale));
  await expect(page.getByRole('main').getByRole('heading').first()).toBeVisible({ timeout: 20_000 });
  expect(await page.locator('body').innerText()).not.toMatch(BROKEN_PAGE);
}

test.describe('Dashboard pages open for their role', () => {
  test.skip(!canSignIn, 'Seeded people cannot sign in on this lane');

  test.beforeAll(async ({ request }) => {
    await bootstrapE2EAuth(request);
  });

  const pages: Array<{ role: StakeholderRole; path: string; opensAt?: string }> = [
    { role: 'admin', path: '/dashboard/admin' },
    { role: 'steward', path: '/dashboard/inbox' },
    { role: 'steward', path: '/dashboard/grievances' },
    // The old case list address leads to each role's current one: a member's own cases, a case handler's workbench.
    { role: 'steward', path: '/dashboard/cases', opensAt: '/dashboard/workbench' },
    { role: 'member', path: '/dashboard/cases', opensAt: '/dashboard/claims' },
    { role: 'steward', path: '/dashboard/members' },
    { role: 'member', path: '/dashboard/claims' },
    { role: 'executive', path: '/dashboard/continuity-intelligence' },
  ];
  for (const { role, path, opensAt } of pages) {
    test(`${role}: ${path} opens`, async ({ page }) => {
      await loginAsRole(page, role);
      await assertPageOpens(page, role, path, opensAt);
    });
  }
});
