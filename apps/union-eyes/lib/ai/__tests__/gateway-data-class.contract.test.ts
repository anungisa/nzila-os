/**
 * What is sent to a model is described to the gateway as what it is.
 *
 * The gateway decides by data class whether a profile may receive a text (packages/ai-core/src/gateway.ts). Case text, member questions and
 * interview answers sent as 'internal' would pass a profile that is allowed nothing more sensitive. So no call to the gateway states the
 * class as a bare 'internal' or 'public': it comes from toGatewayDataClass, which names the material.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' || name === 'node_modules' ? [] : files(path);
    return /\.tsx?$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });

/** A gateway request carries a profile key; a safety check (enforceAISafety) does not. */
export function understatedClasses(source: string): string[] {
  const found: string[] = [];
  for (const match of source.matchAll(/profileKey\s*:/g)) {
    const start = source.lastIndexOf('{', match.index);
    let depth = 0;
    let end = start;
    for (; end < source.length; end += 1) {
      if (source[end] === '{') depth += 1;
      if (source[end] === '}' && (depth -= 1) === 0) break;
    }
    const request = source.slice(start, end + 1);
    const literal = /dataClass\s*:\s*(['"])(internal|public)\1/.exec(request);
    if (literal) found.push(literal[0]);
  }
  return found;
}

describe('data class of what is sent to a model', () => {
  it('is never a bare literal that understates the material', () => {
    const findings = [...files(join(ROOT, 'app')), ...files(join(ROOT, 'lib'))].flatMap((path) => {
      const source = readFileSync(path, 'utf8');
      if (!source.includes('profileKey')) return [];
      return understatedClasses(source).map((what) => `${relative(ROOT, path)}: ${what}`);
    });
    expect(findings).toEqual([]);
  });

  it('is noticed when it is one', () => {
    expect(understatedClasses("client.embed({ profileKey: P, input: text, dataClass: 'internal' })")).toHaveLength(1);
    expect(understatedClasses("client.embed({ profileKey: P, meta: { a: 1 }, dataClass: toGatewayDataClass('grievance_legal') })")).toEqual([]);
    expect(understatedClasses("enforceAISafety({ origin: 'feedback', dataClass: 'internal' })")).toEqual([]);
  });
});
