/**
 * Union Eyes — accessibility checks on every dashboard page a role reaches by clicking (UX-03).
 *
 * accessibility-journeys.spec.ts follows key journeys in depth. This suite opens each reachable page once per language, signed in as a real fixture person whose role
 * reaches it, and asks the same questions of it at a desktop and a mobile width. The page list is held equal to the role-reach census, so no page is left out.
 *
 * Automated checks only: they do not establish conformance with WCAG and do not replace testing with assistive technology.
 */
import { expect, test } from '@playwright/test';
import { registerOptionalCookieRejection } from '../helpers/auth';
import { checkPage, settled, trackData } from '../helpers/accessibility-page';
import { accessibilityRecords, type AccessibilityRecords } from '../helpers/accessibility-records';
import { loginRuntimePage } from '../helpers/runtime-auth';
import { UE_TEST_USERS } from '../../tests/fixtures/test-users';
import { REACHED_PAGES } from './pages';

const LOCALES = ['en-CA', 'fr-CA'] as const;
const WIDTHS = [{ width: 1280, height: 800 }, { width: 390, height: 844 }] as const;

test.describe('Accessibility: every reachable page', () => {
  let records: AccessibilityRecords;

  test.beforeAll(async () => {
    expect(process.env.UE_CANONICAL_BOOTSTRAP_V2, 'The suite needs the owned canonical runtime; a role cookie cannot stand in for a person').toBe('1');
    records = await accessibilityRecords();
  });
  test.afterAll(async () => { await records?.remove(); });

  for (const { route, user, record, afterPilot } of REACHED_PAGES) {
    for (const locale of LOCALES) {
      test(`${route} · ${locale}`, async ({ page }) => {
        const person = UE_TEST_USERS[user];
        const path = `/${locale}${record ? route.replace('[id]', records.id(record)) : route}`;
        await registerOptionalCookieRejection(page);
        if (afterPilot) await page.route('**/api/feature-flags?flag=pilot-mode', (flag) => flag.fulfill({ json: { flag: 'pilot-mode', enabled: false } }));
        await loginRuntimePage(page, person.userId, person.orgId);
        for (const size of WIDTHS) {
          await test.step(`${size.width} pixels wide`, async () => {
            await page.setViewportSize(size);
            const dataSettled = trackData(page);
            const response = await page.goto(path, { waitUntil: 'load' });
            // The notification stream keeps the network busy for as long as the page is open; settled() below decides when the panels have their data.
            await page.waitForLoadState('networkidle', { timeout: 3_000 }).catch(() => undefined);
            expect(response?.status(), `${path} answered`).toBeLessThan(400);
            expect(new URL(page.url()).pathname, 'a redirect cannot stand in for the page').toBe(path);
            await settled(page, dataSettled);
            await page.keyboard.press('Escape');
            await expect(page.locator('[role="dialog"][aria-modal="true"]:visible, [role="alertdialog"]:visible')).toHaveCount(0);
            await checkPage(page, { locale, width: size.width });
          });
        }
      });
    }
  }
});
