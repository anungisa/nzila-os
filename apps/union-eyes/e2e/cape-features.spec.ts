/**
 * Union-Eyes E2E — CAPE Feature Validation
 *
 * A) Case intake form
 * B) Pilot readiness checklist
 * C) Leadership dashboard KPIs
 * D) Employer communications
 */
import { test, expect } from "@playwright/test";
import { ensureServerReady } from '../tests/e2e/_helpers';
import { bootstrapE2EAuth, canSignIn, gotoDashboardAsRole, loginAsRole } from './helpers/auth';
import { gotoWithTransientRetry } from './helpers/navigation-assertions';

const NO_SIGN_IN = 'Seeded people cannot sign in on this lane';

// ─── A: Case intake form ─────────────────────────────────────────────────────

test.describe("Case intake form", () => {
  test.skip(!canSignIn, NO_SIGN_IN);

  test.beforeAll(async ({ request }) => {
    await ensureServerReady(request);
    await bootstrapE2EAuth(request);
  });

  test.beforeEach(async ({ page }) => {
    // Member can submit a new claim — canonical role for the intake form.
    await gotoDashboardAsRole(page, 'member');
  });

  test("intake page renders form with required fields", async ({ page }) => {
    await page.goto("/en-CA/dashboard/claims/new", { waitUntil: "domcontentloaded" });
    await expect(page.locator("body")).toBeVisible({ timeout: 15_000 });

    // Page heading — canonical claim intake form
    await expect(
      page.getByRole("heading", { name: /Create a New Case/i })
    ).toBeVisible({ timeout: 10_000 });

    // Required form fields are present (labels are rendered text, not htmlFor-bound)
    await expect(page.getByText(/Case Title/i).first()).toBeVisible();
    await expect(page.getByText(/Detailed Description/i).first()).toBeVisible();
    await expect(page.getByText(/When did this occur/i).first()).toBeVisible();

    // Submit button exists — canonical label is "Submit Intake" (forms.submitCase namespace).
    await expect(
      page.getByRole("button", { name: /Submit Intake/i })
    ).toBeVisible();
  });

  test("intake form validates required fields before submission", async ({
    page,
  }) => {
    await gotoWithTransientRetry(page, "/en-CA/dashboard/claims/new", {
      waitUntil: "domcontentloaded",
      timeout: 45_000,
    });
    await expect(
      page.getByRole("heading", { name: /Create a New Case/i })
    ).toBeVisible({ timeout: 15_000 });

    // Submit without the required fields: the form keeps the person here and sends nothing.
    let sent = 0;
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/api/cases/intake" && request.method() === "POST") sent += 1;
    });
    // A click before the form is interactive does nothing, so repeat it until the message appears.
    await expect(async () => {
      await page.getByRole("button", { name: /Submit Intake/i }).click();
      await expect(page.getByText("Case title is required").first()).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
    await expect(
      page.getByRole("heading", { name: /Create a New Case/i })
    ).toBeVisible();
    expect(sent).toBe(0);
  });
});

// ─── B: Pilot Readiness Checklist ───────────────────────────────────────────

test.describe("Pilot readiness checklist", () => {
  test.skip(!canSignIn, NO_SIGN_IN);

  test.beforeAll(async ({ request }) => {
    await ensureServerReady(request);
    await bootstrapE2EAuth(request);
  });

  test.beforeEach(async ({ page }) => {
    await gotoDashboardAsRole(page, 'admin');
  });

  test("organization setup shows the three base steps from persisted state", async ({ page }) => {
    const loaded = page.waitForResponse(response => new URL(response.url()).pathname === '/api/pilot/onboarding' && response.request().method() === 'GET');
    await gotoWithTransientRetry(page, "/en-CA/dashboard/admin/onboarding", { waitUntil: "domcontentloaded", timeout: 45_000 });
    expect((await loaded).status()).toBe(200);
    await expect(page.getByRole('heading', { name: 'Organization setup', exact: true })).toBeVisible();
    const checklist = page.getByRole('list').filter({ has: page.getByText('Organization seeded', { exact: true }) });
    await expect(checklist.getByRole('listitem')).toHaveCount(3);
    for (const label of ['Organization seeded', 'Invitations recorded', 'Staff invitation accepted'])
      await expect(checklist.getByText(label, { exact: true })).toBeVisible();
    await expect(page.getByText(/of 3 steps completed/)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Admin Capabilities', exact: true })).toHaveCount(0);
    await expect(page.getByText('Integrations configured', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Seed Demo|Create Demo|Purge Demo/i })).toHaveCount(0);
  });

  test("verified organization setup survives reload and a member cannot change it", async ({ page }) => {
    const before = await page.request.get('/api/pilot/onboarding');
    expect(before.status()).toBe(200);
    const original = (await before.json()).data.items['org-seeded'];
    try {
      const reset = await page.request.patch('/api/pilot/onboarding', { data: { itemId: 'org-seeded', completed: false } });
      expect(reset.status()).toBe(200);
      await page.goto('/en-CA/dashboard/admin/onboarding', { waitUntil: 'domcontentloaded' });
      const row = page.getByRole('listitem').filter({ has: page.getByText('Organization seeded', { exact: true }) });
      const saved = page.waitForResponse(response => new URL(response.url()).pathname === '/api/pilot/onboarding' && response.request().method() === 'PATCH');
      await row.getByRole('button', { name: 'Verify', exact: true }).click();
      const response = await saved;
      expect(response.status()).toBe(200);
      await expect(row).toBeVisible();
      await expect(row.getByRole('button', { name: 'Verify', exact: true })).toHaveCount(0);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('heading', { name: 'Organization setup', exact: true })).toBeVisible();
      await expect(row).toBeVisible();
      await expect(row.getByRole('button', { name: 'Verify', exact: true })).toHaveCount(0);
      const persisted = await page.request.get('/api/pilot/onboarding');
      expect(persisted.status()).toBe(200);
      expect((await persisted.json()).data.items['org-seeded']).toBe(true);
      await loginAsRole(page, 'member');
      expect((await page.request.patch('/api/pilot/onboarding', { data: { itemId: 'org-seeded', completed: false } })).status()).toBe(403);
    } finally {
      await loginAsRole(page, 'admin');
      expect((await page.request.patch('/api/pilot/onboarding', { data: { itemId: 'org-seeded', completed: original } })).status()).toBe(200);
    }
  });

  test("admin onboarding API returns the persisted checklist envelope", async ({ page }) => {
    const response = await page.request.get('/api/pilot/onboarding');
    expect(response.status()).toBe(200);
    const body = await response.json();
    expect(body.success).toBe(true);
    expect(body.data).toHaveProperty('items');
    expect(body.data).toHaveProperty('totalCount', 7);
    expect(body.data).toHaveProperty('isComplete');
    expect(typeof body.data.completedCount).toBe('number');
  });

  test('French organization setup fits a phone and keeps its localized admin destination', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const loaded = page.waitForResponse(response => new URL(response.url()).pathname === '/api/pilot/onboarding' && response.request().method() === 'GET');
    await page.goto('/fr-CA/dashboard/admin/onboarding', { waitUntil: 'domcontentloaded' });
    expect((await loaded).status()).toBe(200);
    await expect(page.getByRole('heading', { name: 'Configuration de l’organisation', exact: true })).toBeVisible();
    await expect(page.getByText('Invitations enregistrées', { exact: true })).toBeVisible();
    await expect(page.getByText('Invitation du personnel acceptée', { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: /Inviter des utilisateurs/ })).toHaveAttribute('href', '/fr-CA/dashboard/admin/members');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  });
});

// ─── C: Leadership Dashboard KPIs ───────────────────────────────────────────

test.describe("Leadership dashboard", () => {
  test.skip(!canSignIn, NO_SIGN_IN);

  test.beforeAll(async ({ request }) => {
    await ensureServerReady(request);
    await bootstrapE2EAuth(request);
  });

  test.beforeEach(async ({ page }) => {
    // Leadership dashboard follows the executive IA surface in role-experience.
    await loginAsRole(page, 'executive');
  });

  test("dashboard renders 6 KPI cards", async ({ page }) => {
    await page.goto("/en-CA/dashboard/leadership");
    await expect(page.getByRole('heading', { name: /Leadership Dashboard/i })).toBeVisible({ timeout: 15_000 });
    for (const label of [
      "Active Grievances",
      "Resolved This Month",
      "Avg. Time to Triage",
      "Avg. Time to Resolution",
      "Arbitrations",
      "Overdue Cases",
    ]) {
      await expect(page.locator('main').getByText(label, { exact: true }).first()).toBeVisible({ timeout: 15_000 });
    }
  });

  test("leadership API returns structured KPI data for each period", async ({ page }) => {
    for (const timeframe of ["weekly", "monthly", "quarterly"]) {
      const response = await page.request.get(`/api/dashboard/leadership?timeframe=${timeframe}`);
      expect(response.status()).toBe(200);
      const { data } = await response.json();
      for (const key of ["activeGrievances", "resolvedThisMonth", "avgTriageDays", "avgResolutionDays", "arbitrationCount", "overdueCases"])
        expect(data.kpi).toHaveProperty(key);
      for (const key of ["employers", "trends", "stewards"]) expect(data).toHaveProperty(key);
    }
  });

  test("leadership API refuses a member", async ({ page }) => {
    await loginAsRole(page, 'member');
    expect((await page.request.get("/api/dashboard/leadership")).status()).toBe(403);
  });
});

// ─── D: Employer Communications ─────────────────────────────────────────────

test.describe("Employer communications", () => {
  test.skip(!canSignIn, NO_SIGN_IN);

  test.beforeAll(async ({ request }) => {
    await ensureServerReady(request);
    await bootstrapE2EAuth(request);
  });

  for (const path of ["/api/employers/communications", "/api/employers/communications/contacts"]) {
    test(`${path} answers a steward and refuses a member`, async ({ page }) => {
      await loginAsRole(page, 'steward');
      expect((await page.request.get(path)).status()).toBe(200);
      await loginAsRole(page, 'member');
      expect((await page.request.get(path)).status()).toBe(403);
    });
  }
});
