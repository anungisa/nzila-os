import test from 'node:test';
import assert from 'node:assert/strict';
import { validateManifestChange, validateChangedPaths, mergeGeneratedModelBlocks } from '../prepare-ue-ocr-dependency-source.mjs';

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

const integrity = 'sha512-' + Buffer.alloc(64, 37).toString('base64');
const originalLock = `lockfileVersion: '9.0'\n\nimporters:\n\n  apps/union-eyes:\n    dependencies:\n      '@types/geoip-lite':\n        specifier: ^1.4.4\n        version: 1.4.4\n\n  apps/other:\n    dependencies: {}\n\npackages:\n\n  '@testing-library/dom@10.4.1':\n    resolution: {integrity: unchanged}\n\nsnapshots:\n\n  '@testing-library/dom@10.4.1': {}\n\n`;
function generatedLock() {
  let value = originalLock;
  for (const language of ['eng', 'fra']) {
    const name = '@tesseract.js-data/' + language;
    value = value.replace("      '@types/geoip-lite':", `      '${name}':\n        specifier: 1.0.0\n        version: 1.0.0\n      '@types/geoip-lite':`);
    value = value.replace("  '@testing-library/dom@10.4.1':\n", `  '${name}@1.0.0':\n    resolution: {integrity: ${integrity}}\n\n  '@testing-library/dom@10.4.1':\n`);
    value = value.replace("  '@testing-library/dom@10.4.1': {}", `  '${name}@1.0.0': {}\n\n  '@testing-library/dom@10.4.1': {}`);
  }
  return value;
}
test('copies actual generated model blocks while preserving the original graph bytes', () => {
  const generated = generatedLock();
  assert.equal(mergeGeneratedModelBlocks(originalLock, generated), generated);
  assert.equal(mergeGeneratedModelBlocks(originalLock, generated.replace('integrity: unchanged', 'integrity: unrelated-normalization')), generated);
});
test('refuses duplicate, extra, malformed, misplaced and pre-existing model blocks', () => {
  const generated = generatedLock();
  const mutations = [
    generated + "# @tesseract.js-data/eng\n",
    generated.replace("  '@tesseract.js-data/eng@1.0.0': {}", "  '@tesseract.js-data/eng@1.0.0':\n    dependencies: {}"),
    generated.replace(integrity, 'sha512-invalid=='),
    generated.replace('specifier: 1.0.0', 'specifier: ^1.0.0'),
    generated.replace('    dependencies:\n', '    devDependencies:\n'),
    generated.replace('        version: 1.0.0\n', '        version: 1.0.0\n        unexpected: discarded\n'),
    generated.replace("  '@tesseract.js-data/eng@1.0.0':\n", "    '@tesseract.js-data/eng@1.0.0':\n"),
    generated.replace("  '@tesseract.js-data/eng@1.0.0': {}", "    '@tesseract.js-data/eng@1.0.0': {}"),
  ];
  for (const value of mutations) assert.throws(() => mergeGeneratedModelBlocks(originalLock, value), /LOCK_BLOCK_SCOPE_DRIFT/);
  assert.throws(() => mergeGeneratedModelBlocks(generated, generated), /LOCK_BLOCK_SCOPE_DRIFT/);
});
