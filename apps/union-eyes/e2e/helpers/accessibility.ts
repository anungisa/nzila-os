import type { Page } from '@playwright/test';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

/**
 * Browser accessibility checks shared by the accessibility journey specs and the governed
 * experience matrix. These are automated checks only: they find a subset of barriers and do
 * not establish conformance with WCAG or any other standard.
 */

export const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] as const;

export type AxeViolation = {
  id: string;
  impact: 'minor' | 'moderate' | 'serious' | 'critical' | null;
  help: string;
  nodes: { target: string[]; failureSummary?: string }[];
};

/** Injects the pinned axe-core build and runs it against the whole document. */
export async function runAxe(page: Page, tags: readonly string[] = WCAG_TAGS): Promise<{ violations: AxeViolation[]; incomplete: AxeViolation[] }> {
  const require = createRequire(resolve(process.cwd(), 'package.json'));
  await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
  return page.evaluate(async (values) => {
    const axe = (window as unknown as { axe: { run: (context: Document, options: object) => Promise<{ violations: AxeViolation[]; incomplete: AxeViolation[] }> } }).axe;
    const result = await axe.run(document, { runOnly: { type: 'tag', values } });
    // Keep browser callbacks self-contained after both Playwright and tsx transforms.
    // Naming a nested callback makes tsx inject a Node-only __name helper into its body.
    return {
      violations: result.violations.map(v => ({ id: v.id, impact: v.impact, help: v.help,
        nodes: v.nodes.map(n => ({ target: n.target, failureSummary: n.failureSummary })) })),
      incomplete: result.incomplete.map(v => ({ id: v.id, impact: v.impact, help: v.help,
        nodes: v.nodes.map(n => ({ target: n.target, failureSummary: n.failureSummary })) })),
    };
  }, [...tags]);
}

/** Serious and critical violations, less any rule a spec names with a reason. */
export function blockingViolations(violations: AxeViolation[], allow: Readonly<Record<string, string>> = {}): AxeViolation[] {
  return violations.filter(v => (v.impact === 'serious' || v.impact === 'critical') && !(v.id in allow));
}

export function describeViolations(violations: AxeViolation[]): string {
  return violations.map(v => `${v.id} (${v.impact}): ${v.help} → ${v.nodes.slice(0, 3).map(n => n.target.join(' ')).join(', ')}`).join('\n');
}

export type FocusStop = {
  key: string;
  tag: string;
  name: string;
  visibleIndicator: boolean;
  /** Position relative to the previous stop: 1 = later in the document, -1 = earlier, 0 = same element. */
  order: number;
  inDialog: boolean;
  /** Native date/time controls contain several keyboard stops within one DOM input. */
  inputType?: string;
};

/**
 * Presses Tab through the full bounded page sequence and records each focused
 * element: whether it shows a visible focus indicator, and whether focus moved forward in
 * document order. Completes when focus wraps to the body or first stop; exhausting the bound fails the check,
 * and so does any visible, enabled control the completed sequence never reached.
 */
export async function walkTabOrder(page: Page, maxStops?: number): Promise<FocusStop[]> {
  // Native segmented inputs can contribute several stops. Size the bound from
  // this settled page so a long authority console cannot pass after forty tabs.
  const budget = maxStops ?? await page.evaluate(() => 4 + 9 * Array.from(document.querySelectorAll<HTMLElement>(
    'a[href],area[href],button,input:not([type=hidden]),select,textarea,iframe,[tabindex],[contenteditable=true],audio[controls],video[controls],summary'))
    .filter(el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden' && !el.closest('[inert]')).length);
  if (!Number.isInteger(budget) || budget < 1 || budget > 4096) throw Error('ACCESSIBILITY_BOUNDED_KEYBOARD_CENSUS_REQUIRED');
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    window.scrollTo(0, 0);
    // Start the sequence at the top of the document.
    document.body.setAttribute('tabindex', '-1');
    document.body.focus();
    document.body.removeAttribute('tabindex');
  });
  const stops: FocusStop[] = [];
  let completed = false;
  for (let i = 0; i < budget; i += 1) {
    await page.keyboard.press('Tab');
    const stop = await page.evaluate(() => {
      const w = window as unknown as { __ueLastFocus?: Element | null; __ueFocusKeys?: WeakMap<Element, string>; __ueNext?: number };
      w.__ueFocusKeys ??= new WeakMap();
      w.__ueNext ??= 0;
      const el = document.activeElement;
      if (!el || el === document.body || el === document.documentElement) return null;
      if (!w.__ueFocusKeys.has(el)) { w.__ueFocusKeys.set(el, `stop-${w.__ueNext}`); w.__ueNext += 1; }
      const previous = w.__ueLastFocus ?? null;
      let order = 1;
      if (previous === el) order = 0;
      else if (previous) order = previous.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING ? 1 : -1;
      w.__ueLastFocus = el;
      const style = getComputedStyle(el);
      const outline = style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0;
      const shadow = style.boxShadow !== 'none' && style.boxShadow !== '';
      const html = el as HTMLElement;
      const name = (html.getAttribute('aria-label') ?? html.innerText ?? html.getAttribute('title') ?? '').trim().slice(0, 60);
      return { key: w.__ueFocusKeys.get(el) as string, tag: el.tagName.toLowerCase(), name,
        visibleIndicator: outline || shadow, order, inDialog: !!el.closest('[role="dialog"],[role="alertdialog"],dialog'),
        inputType: el instanceof HTMLInputElement ? el.type : undefined };
    });
    if (!stop) { completed = true; break; }
    // A wrap requires visiting another element first; otherwise this would hide a trapped
    // first control or mistake the next native date segment for the end of the traversal.
    if (stops.length > 0 && stop.key === stops[0].key && stops.some(previous => previous.key !== stop.key)) { completed = true; break; }
    stops.push(stop);
  }
  if (!completed) throw Error(`ACCESSIBILITY_KEYBOARD_TRAVERSAL_INCOMPLETE:${budget}:${stops.slice(-8).map(({ key, tag, name }) => `${key} ${tag} ${name}`).join(' | ')}`);
  const unreached = await unreachedControls(page);
  await page.evaluate(() => { const w = window as unknown as { __ueLastFocus?: Element | null }; w.__ueLastFocus = null; });
  if (unreached.length) throw Error(`ACCESSIBILITY_CONTROLS_UNREACHABLE_BY_KEYBOARD:${unreached.slice(0, 10).join(' | ')}`);
  return stops;
}

/**
 * Visible, enabled controls the walk never focused. Composite widgets are one Tab stop by design (arrow keys move
 * inside them), so an item passes when a sibling in the same widget was reached; a control taken out of the Tab
 * sequence anywhere else is reported. Only called after a complete walk, whose visited elements it reads.
 */
export async function unreachedControls(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const visited = (window as unknown as { __ueFocusKeys?: WeakMap<Element, string> }).__ueFocusKeys;
    if (!visited) throw Error('ACCESSIBILITY_COMPLETED_WALK_REQUIRED');
    const controls = Array.from(document.querySelectorAll<HTMLElement>(
      'a[href],button,input:not([type=hidden]),select,textarea,summary,[contenteditable=true],[role=button],[role=link],[role=checkbox],[role=switch],[role=tab],[role=combobox],[role=radio],[role=menuitem]'));
    return controls.filter(el => {
      if (visited.has(el)) return false;
      if (!el.checkVisibility({ visibilityProperty: true })) return false;
      if (el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true' || el.closest('[inert]')) return false;
      // Hidden from assistive technology and Tab together: a mirrored native value, not a control anyone is offered.
      if (el.closest('[aria-hidden="true"]') && el.tabIndex < 0) return false;
      // A summary that is not its details' own disclosure control is plain text.
      if (el.tagName === 'SUMMARY' && el.parentElement?.tagName !== 'DETAILS') return false;
      if (el instanceof HTMLInputElement && el.type === 'radio' && el.name) {
        return !controls.some(other => other instanceof HTMLInputElement && other.type === 'radio'
          && other.name === el.name && other.form === el.form && visited.has(other));
      }
      const widget = el.closest('[role=tablist],[role=radiogroup],[role=menu],[role=menubar],[role=toolbar],[role=listbox],[role=grid],[role=tree]');
      if (widget && el.tabIndex < 0) return !controls.some(other => widget.contains(other) && visited.has(other));
      return true;
    }).map(el => `<${el.tagName.toLowerCase()}> "${(el.getAttribute('aria-label') ?? el.innerText ?? '').trim().slice(0, 60)}"`);
  });
}

/** A keyboard trap: Tab leaves focus where it is, or cycles among a few elements outside a modal dialog. */
export function findKeyboardTrap(stops: FocusStop[]): string | null {
  const compound = (s: FocusStop) => s.tag === 'input' && ['date', 'time', 'datetime-local', 'month', 'week'].includes(s.inputType ?? '');
  const controls: FocusStop[] = [];
  let nativeRun = 1;
  for (let i = 0; i < stops.length; i += 1) {
    const stop = stops[i];
    if (i > 0 && compound(stop) && stop.key === stops[i - 1].key) {
      nativeRun += 1;
      // Segmentation is finite: a native control that never lets Tab leave still fails.
      if (nativeRun > 8) return `Tab did not leave native <input type="${stop.inputType}"> after ${nativeRun} stops`;
      continue;
    }
    nativeRun = 1;
    controls.push(stop);
  }
  const stuck = controls.find(s => s.order === 0);
  if (stuck) return `Tab did not move focus from <${stuck.tag}> "${stuck.name}"`;
  const firstRepeat = controls.findIndex((s, i) => controls.slice(0, i).some(p => p.key === s.key));
  if (firstRepeat > 0) {
    const cycleStart = controls.findIndex(p => p.key === controls[firstRepeat].key);
    const cycle = controls.slice(cycleStart, firstRepeat);
    if (cycle.length <= 3 && !cycle.every(s => s.inDialog)) {
      return `focus cycles among ${cycle.length} element(s): ${cycle.map(s => `<${s.tag}> "${s.name}"`).join(', ')}`;
    }
  }
  return null;
}
