// @vitest-environment jsdom
import { act } from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ScrollRegion } from '../scroll-region';

/** jsdom lays nothing out: the sizes are given, as a browser would report them. */
function sized(scroll: number, client: number) {
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(scroll);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(client);
}

describe('ScrollRegion', () => {
  afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); document.documentElement.lang = ''; });

  it('takes a Tab stop and a name in the page language only while its content overflows', () => {
    let resized = () => undefined as void;
    vi.stubGlobal('ResizeObserver', class { constructor(callback: () => void) { resized = callback; } observe() {} disconnect() {} });
    document.documentElement.lang = 'fr-CA';
    sized(300, 300);
    const { container } = render(<ScrollRegion className="overflow-x-auto"><table /></ScrollRegion>);
    const box = container.firstElementChild!;
    expect(box.hasAttribute('tabindex')).toBe(false);
    expect(box.hasAttribute('role')).toBe(false);
    sized(900, 300);
    act(() => resized());
    expect(box.getAttribute('tabindex')).toBe('0');
    expect(box.getAttribute('role')).toBe('region');
    expect(box.getAttribute('aria-label')).toBe('Contenu défilant');
  });

  it('keeps the name, role and element its caller gives it', () => {
    sized(900, 300);
    const { container } = render(<ScrollRegion as="pre" role="alert" aria-label="Import log">{'text'}</ScrollRegion>);
    expect(container.firstElementChild!.tagName).toBe('PRE');
    expect(container.firstElementChild!.getAttribute('role')).toBe('alert');
    expect(container.firstElementChild!.getAttribute('aria-label')).toBe('Import log');
  });
});
