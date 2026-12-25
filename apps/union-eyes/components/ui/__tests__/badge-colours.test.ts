import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** A badge's text is white unless its own classes say otherwise, and white on a 300, 400 or 500 shade is below 4.5:1. */
const PALE = /["'`]bg-[a-z]+-(?:300|400|500)["'`]/g;
const ROOTS = ['app', 'components'];

function sources(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' || entry.name === 'node_modules' ? [] : sources(path);
    return /\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name) ? [path] : [];
  });
}

/** The text of `const NAME = {…}` or of the function NAME, up to its closing line. */
function declaration(source: string, name: string): string {
  const start = source.search(new RegExp(`(?:const|function)\\s+${name}\\b`));
  if (start < 0) return '';
  const indent = /[ \t]*$/.exec(source.slice(0, start))?.[0] ?? '';
  const end = source.indexOf(`\n${indent}}`, start);
  return source.slice(start, end < 0 ? undefined : end);
}

export function paleBadges(source: string): string[] {
  return [...source.matchAll(/<Badge\b[^>]*?className=\{([\s\S]*?)\}\s*(?:>|[a-z]+=)/g)].flatMap(([, expression]) => {
    const names = [...expression.matchAll(/\b([A-Za-z_]\w*)\s*[[(]/g)].map((match) => match[1]);
    return [expression, ...names.map((name) => declaration(source, name))].flatMap((text) => text.match(PALE) ?? []);
  });
}

describe('colours behind the text of a badge', () => {
  it('finds a pale shade in the map or the function a badge takes its class from', () => {
    expect(paleBadges("const COLOURS = {\n  active: 'bg-green-500',\n};\n<Badge className={COLOURS[status]}>")).toEqual(["'bg-green-500'"]);
    expect(paleBadges("  const colour = (s) => {\n    return 'bg-gray-400';\n  };\n<Badge className={`${colour(s)} text-white`}>")).toEqual(["'bg-gray-400'"]);
    expect(paleBadges("const COLOURS = {\n  active: 'bg-green-700',\n  low: 'bg-red-100 text-red-800',\n};\n<Badge className={COLOURS[status]}>")).toEqual([]);
  });

  it('is dark enough on every screen', () => {
    const root = process.cwd();
    const found = ROOTS.flatMap((folder) => sources(join(root, folder))).flatMap((path) =>
      paleBadges(readFileSync(path, 'utf8')).map((colour) => `${path.slice(root.length + 1)} ${colour}`));
    expect(found).toEqual([]);
  });
});
