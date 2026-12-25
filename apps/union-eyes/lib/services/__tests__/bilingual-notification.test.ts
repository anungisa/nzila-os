import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { bilingualLine, bilingualText, notificationTextToHtml } from '../bilingual-notification';

describe('notices to a recipient without a recorded language', () => {
  it('carry both official languages', () => {
    expect(bilingualLine('Notice', 'Avis')).toBe('Notice / Avis');
    expect(notificationTextToHtml(bilingualText('Read it.', 'Lisez-le.'))).toBe('<p>Read it.</p><p>Lisez-le.</p>');
  });
  it('never turn a case title or name into markup', () => {
    expect(notificationTextToHtml('Case "<img src=x onerror=alert(1)>" & more\nnext'))
      .toBe('<p>Case &quot;&lt;img src=x onerror=alert(1)&gt;&quot; &amp; more<br>next</p>');
  });
  it('leave no English-only subject, title or body in the case notification sender', () => {
    const source = readFileSync(new URL('../grievance-notifications.ts', import.meta.url), 'utf8');
    const fields = source.match(/^\s*(?:subject|title|body): .*$/gm) ?? [];
    expect(fields.length).toBeGreaterThan(30);
    expect(fields.filter(line => !/bilingual(?:Line|Text)\(|resolutionTitles\[/.test(line))).toEqual([]);
  });
});
