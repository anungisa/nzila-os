import { expect, test, type Page, type Request } from '@playwright/test';
import { blockingViolations, describeViolations, findKeyboardTrap, runAxe, walkTabOrder } from './accessibility';

/**
 * What every accessibility suite asks of one settled page: it fits its width, it says what it is to a screen reader, axe-core finds no serious or
 * critical barrier, and a keyboard alone reaches and leaves every control. Automated checks only; they do not establish conformance with WCAG.
 */

/** Panels fetch their own data after the page or a case opens; a control that arrives behind the Tab walk is never visited. */
export function trackData(page: Page): () => boolean {
  const pending = new Set<Request>();
  let quietSince = Date.now();
  page.on('request', request => {
    if (request.resourceType() !== 'eventsource' && new URL(request.url()).pathname.startsWith('/api/')) pending.add(request);
  });
  const done = (request: Request) => { if (pending.delete(request)) quietSince = Date.now(); };
  page.on('requestfinished', done);
  page.on('requestfailed', done);
  // A refusal whose body the page never reads is answered but never reported as finished.
  page.on('response', response => { if (!response.ok()) done(response.request()); });
  return () => pending.size === 0 && Date.now() - quietSince >= 500;
}

/** Waits until the panels have their data and the entry animation has ended, so a scan never reads a page still being drawn. */
export async function settled(page: Page, dataSettled: () => boolean): Promise<void> {
  await expect.poll(dataSettled, { message: 'every panel has received its data', timeout: 20_000 }).toBe(true);
  // A visible heading can precede the end of the route/card entry animation.
  // Scan the actual settled page; keep every axe rule and contrast threshold intact.
  await expect.poll(() => page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('main [style*="opacity"]'))
      .filter(el => el.getClientRects().length > 0 && (el.textContent ?? '').trim().length > 0)
      .every(el => Number(getComputedStyle(el).opacity) >= 0.999)
  ), { message: 'visible case content has finished its entry animation', timeout: 10_000 }).toBe(true);
}

export interface PageCheckOptions {
  locale: string;
  width: number;
  /** The page attaches a file: its control must be one of the Tab stops, not only a label for the mouse. */
  attachesFile?: boolean;
  /** Rules that still fail, each with its reason. */
  known?: Readonly<Record<string, string>>;
}

export async function checkPage(page: Page, options: PageCheckOptions): Promise<void> {
  await test.step('responsive document width', async () => {
    const geometry = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      document: document.documentElement.scrollWidth,
      body: document.body.scrollWidth,
    }));
    expect(geometry.document, 'the document fits the viewport').toBeLessThanOrEqual(geometry.viewport + 1);
    expect(geometry.body, 'page content does not require horizontal scrolling').toBeLessThanOrEqual(geometry.viewport + 1);
  });

  await test.step('screen-reader semantics', async () => {
    const lang = await page.evaluate(() => document.documentElement.lang);
    expect(lang.toLowerCase().slice(0, 2)).toBe(options.locale.slice(0, 2));
    await expect(page.getByRole('main')).toHaveCount(1);
    await expect(page.locator('h1:visible').first(), 'a visible level-one heading').toBeVisible();
    const unnamed = await page.evaluate(() => {
      const controls = Array.from(document.querySelectorAll<HTMLElement>(
        'input:not([type="hidden"]), select, textarea, button, [role="button"], [role="combobox"], [role="checkbox"], [role="switch"], [role="tab"]'));
      return controls.filter(el => {
        if (!el.offsetParent && getComputedStyle(el).position !== 'fixed') return false;
        // A select component mirrors its value into a native control hidden from assistive technology and Tab.
        // Hidden-but-focusable controls still count: they would be announced without a name.
        if (el.closest('[aria-hidden="true"]') && el.tabIndex < 0) return false;
        const id = el.getAttribute('id');
        const label = (el.getAttribute('aria-label') ?? '').trim()
          || (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).map(ref => document.getElementById(ref)?.textContent ?? '').join('').trim()
          || (id ? Array.from(document.querySelectorAll(`label[for="${CSS.escape(id)}"]`)).map(l => l.textContent ?? '').join('').trim() : '')
          || (el.closest('label')?.textContent ?? '').trim()
          || (['button'].includes(el.tagName.toLowerCase()) || el.getAttribute('role') ? (el.textContent ?? '').trim() : '')
          || (el.getAttribute('title') ?? '').trim();
        return !label;
      }).map(el => el.outerHTML.slice(0, 140));
    });
    expect(unnamed, 'form controls without an accessible name').toEqual([]);
  });

  await test.step('automated scan (axe-core)', async () => {
    const { violations } = await runAxe(page);
    const blocking = blockingViolations(violations, options.known);
    expect(blocking, describeViolations(blocking)).toEqual([]);
  });

  await test.step('keyboard', async () => {
    const stops = await walkTabOrder(page);
    expect(stops.length, 'Tab reaches at least one control').toBeGreaterThan(0);
    const first = stops[0];
    const skip = page.locator('a[href="#main-content"]').first();
    expect(await skip.count(), 'a skip link to the main content').toBe(1);
    expect(first.tag, `first Tab stop is the skip link, got <${first.tag}> "${first.name}"`).toBe('a');
    expect(findKeyboardTrap(stops)).toBeNull();
    if (options.attachesFile) expect(stops.some(s => s.tag === 'input' && s.inputType === 'file'), 'the control that attaches a file receives focus').toBe(true);
    const mouseOnly = await page.locator('input[type="file"]').evaluateAll(inputs => inputs
      .filter(el => !el.checkVisibility() && Array.from((el as HTMLInputElement).labels ?? []).some(label => label.checkVisibility()))
      .map(el => el.outerHTML.slice(0, 140)));
    expect(mouseOnly, 'file controls only a mouse can open, through their label').toEqual([]);
    const backwards = stops.filter((s, i) => i > 0 && s.order < 0 && !s.inDialog);
    expect(backwards.map(s => `<${s.tag}> "${s.name}"`), 'Tab moves focus forward in document order').toEqual([]);
    const invisible = stops.filter(s => !s.visibleIndicator);
    expect(invisible.map(s => `<${s.tag}> "${s.name}"`), 'every focus stop shows a visible focus indicator').toEqual([]);

    await page.evaluate(() => { document.body.setAttribute('tabindex', '-1'); document.body.focus(); document.body.removeAttribute('tabindex'); });
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => {
      const main = document.getElementById('main-content');
      return !!main && (main === document.activeElement || main.contains(document.activeElement) || location.hash === '#main-content');
    }), 'the skip link moves to the main content').toBe(true);

    const trigger = page.locator('#ue-navigation-trigger');
    if (options.width < 768 && await trigger.isVisible()) {
      await trigger.focus();
      await page.keyboard.press('Enter');
      const drawer = page.locator('#ue-mobile-drawer');
      await expect(drawer).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(drawer).toBeHidden();
      await expect.poll(() => trigger.evaluate(el => el === document.activeElement), 'focus returns to the menu trigger').toBe(true);
    }
  });
}
