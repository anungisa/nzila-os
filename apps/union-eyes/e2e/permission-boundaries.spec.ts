/**
 * Union-Eyes E2E — Permission Boundary Tests
 *
 * Server-side gates on dashboard routes and case APIs that no other specification covers.
 * The role-by-route matrix is in authenticated-role-navigation.spec.ts, the refused case transitions are in
 * tests/e2e/negative-workflow-transitions.spec.ts, and the auditor boundary is in tests/e2e/auditor-readonly.spec.ts.
 */
import { test, expect } from '@playwright/test';
import { UE_TEST_CASES } from '../tests/fixtures/test-cases';
import { UE_TEST_USERS } from '../tests/fixtures/test-users';
import { loginAsTestUser, UE_E2E_USERS } from '../tests/e2e/_helpers';
import { bootstrapE2EAuth, canSignIn, gotoDashboardAsRole } from './helpers/auth';
import { getFixture, toLocalizedPath, type StakeholderRole } from './helpers/role-fixtures';
import { assertRedirectOrDenied } from './helpers/navigation-assertions';

const memberCase = UE_TEST_CASES.primarySubmitted;

test.describe('Permission boundaries — signed-out visitor', () => {
  for (const path of ['/dashboard', '/dashboard/admin']) {
    test(`is redirected away from ${path}`, async ({ page }) => {
      await page.goto(toLocalizedPath(path, 'en-CA'), { waitUntil: 'domcontentloaded' });
      // A public route (sign-in, sign-up, root), never the dashboard.
      await expect(page).toHaveURL(/sign[-/]?in|login|sign[-/]?up|^https?:\/\/[^/]+\/?$/i);
    });
  }

  // The case identifier exists, so the answer is a refusal of the caller and not a missing record.
  for (const { name, method, path, data } of [
    { name: 'file a case', method: 'POST', path: '/api/cases/intake', data: { title: 'Unauthenticated probe', caseType: 'wage_dispute' } },
    { name: 'change the state of a case', method: 'PATCH', path: `/api/cases/${memberCase.claimId}/transition`, data: { targetStatus: 'resolved' } },
    { name: 'assign a case', method: 'POST', path: `/api/cases/${memberCase.claimId}/assign`, data: { assigneeId: UE_TEST_USERS.stewardPrimary.userId } },
    { name: 'read a case', method: 'GET', path: `/api/cases/${memberCase.claimId}`, data: undefined },
  ]) {
    test(`cannot ${name} through the API`, async ({ request }) => {
      const response = await request.fetch(path, { method, data });
      expect([401, 403]).toContain(response.status());
    });
  }
});

test.describe('Permission boundaries — signed-in people', () => {
  test.skip(!canSignIn, 'Seeded people cannot sign in on this lane');

  test.beforeAll(async ({ request }) => {
    await bootstrapE2EAuth(request);
  });

  const blockedRoutes: Array<{ role: StakeholderRole; target: string }> = [
    { role: 'member', target: '/dashboard/admin' },
    { role: 'member', target: '/dashboard/admin/organizations' },
    { role: 'steward', target: '/dashboard/admin' },
  ];
  for (const { role, target } of blockedRoutes) {
    test(`${role}: ${target} is blocked`, async ({ page }) => {
      const landing = await gotoDashboardAsRole(page, role);
      await assertRedirectOrDenied(page, toLocalizedPath(target, getFixture(role).locale), landing);
    });
  }

  test('a colleague with no part in a case can neither list nor read it', async ({ request }) => {
    const listed = async () => {
      const response = await request.get('/api/cases');
      if (response.status() === 403) return '';
      expect(response.status()).toBe(200);
      return JSON.stringify(await response.json());
    };

    await loginAsTestUser(request, UE_E2E_USERS.member);
    expect(await listed(), 'the member sees the case that names them').toContain(memberCase.claimNumber);

    // Same organization, but neither the member of the case, nor its handler.
    expect(UE_TEST_USERS.clerkPrimary.orgId).toBe(memberCase.organizationId);
    await loginAsTestUser(request, UE_TEST_USERS.clerkPrimary.email);
    expect(await listed()).not.toContain(memberCase.claimNumber);
    expect([403, 404]).toContain((await request.get(`/api/cases/${memberCase.claimId}`)).status());
  });
});
