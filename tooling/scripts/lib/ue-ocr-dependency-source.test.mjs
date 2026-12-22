import test from 'node:test';
import assert from 'node:assert/strict';
import { validateManifestChange, validateChangedPaths } from '../prepare-ue-ocr-dependency-source.mjs';

const before = { name: 'source', scripts: { build: 'next build' }, dependencies: { 'tesseract.js': '7.0.0' } };
const after = { ...before, dependencies: { ...before.dependencies, '@tesseract.js-data/eng': '1.0.0', '@tesseract.js-data/fra': '1.0.0' } };
test('only the two exact bundled runtime models are permitted', () => {
  validateManifestChange(before, after);
  for (const altered of [
    { ...after, scripts: { build: 'unexpected' } },
    { ...after, dependencies: { ...after.dependencies, '@tesseract.js-data/fra': '^1.0.0' } },
    { ...after, dependencies: { ...after.dependencies, 'tesseract.js': '8.0.0' } },
  ]) assert.throws(() => validateManifestChange(before, altered), /MANIFEST_SCOPE_DRIFT/);
});
test('closed publication scope refuses missing or extra source paths', () => {
  validateChangedPaths(['pnpm-lock.yaml', 'apps/union-eyes/package.json']);
  for (const paths of [[], ['pnpm-lock.yaml'], ['pnpm-lock.yaml', 'apps/union-eyes/package.json', 'package.json']]) {
    assert.throws(() => validateChangedPaths(paths), /CHANGED_PATH_SCOPE_DRIFT/);
  }
});
