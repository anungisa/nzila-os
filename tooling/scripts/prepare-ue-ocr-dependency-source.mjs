#!/usr/bin/env node
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
require('./lib/ue-private-qualification-environment.cjs').requirePrivateQualificationEnvironment(process.env);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const manifestPath = 'apps/union-eyes/package.json';
const modelDependencies = Object.freeze({
  '@tesseract.js-data/eng': '1.0.0',
  '@tesseract.js-data/fra': '1.0.0',
});
const manager = 'pnpm@10.33.0+sha512.10568bb4a6afb58c9eb3630da90cc9516417abebd3fabbe6739f0ae795728da1491e9db5a544c76ad8eb7570f5c4bb3d6c637b2cb41bfdcdb47fa823c8649319';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export function validateManifestChange(before, after) {
  const expected = structuredClone(before);
  expected.dependencies = { ...expected.dependencies, ...modelDependencies };
  const canonical = value => Array.isArray(value) ? value.map(canonical)
    : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
  if (JSON.stringify(canonical(expected)) !== JSON.stringify(canonical(after))) {
    throw new Error('UE_OCR_DEPENDENCY_MANIFEST_SCOPE_DRIFT');
  }
}

export function validateChangedPaths(paths) {
  if (paths.length !== 2 || !paths.includes(manifestPath) || !paths.includes('pnpm-lock.yaml')) {
    throw new Error('UE_OCR_DEPENDENCY_CHANGED_PATH_SCOPE_DRIFT');
  }
}

// Preserve every pre-existing peer graph. Admit only the six complete model
// blocks produced by the actual package-manager run, then recheck with pnpm.
export function mergeGeneratedModelBlocks(original, generated) {
  const refuse = () => { throw new Error('UE_OCR_DEPENDENCY_LOCK_BLOCK_SCOPE_DRIFT'); };
  const split = text => {
    const parts = text.split(/^packages:\n|^snapshots:\n/m);
    if (parts.length !== 3 || !parts[0].includes('\nimporters:\n')) refuse();
    return parts;
  };
  const old = split(original), fresh = split(generated);
  const stanza = (text, indent, key) => {
    const headers = [...text.matchAll(new RegExp('^' + ' '.repeat(indent) + '\\S[^\\n]*\\n', 'gm'))];
    const positions = headers.map((header, index) => header[0] === key + '\n' ? index : -1).filter(index => index >= 0);
    if (positions.length !== 1) refuse();
    const index = positions[0];
    return text.slice(headers[index].index, headers[index + 1]?.index ?? text.length);
  };
  const app = fresh[0].match(/^  apps\/union-eyes:\n[\s\S]*?(?=^  \S|(?![\s\S]))/m)?.[0];
  if (!app) refuse();
  const dependencies = app.match(/^    dependencies:\n[\s\S]*?(?=^    \S|(?![\s\S]))/m)?.[0];
  if (!dependencies) refuse();
  const additions = [[], [], []];
  for (const language of ['eng', 'fra']) {
    const name = `@tesseract.js-data/${language}`;
    if (original.includes(name) || generated.split(name).length !== 4) refuse();
    const importer = `      '${name}':\n        specifier: 1.0.0\n        version: 1.0.0\n`;
    if (stanza(dependencies, 6, `      '${name}':`) !== importer) refuse();
    const key = `  '${name}@1.0.0':\n`;
    const pkg = stanza(fresh[1], 2, key.slice(0, -1));
    const integrity = pkg.slice(key.length).match(/^    resolution: \{integrity: (sha512-[A-Za-z0-9+/]+==)\}\n\n$/)?.[1];
    if (!integrity || Buffer.from(integrity.slice(7), 'base64').length !== 64
      || Buffer.from(integrity.slice(7), 'base64').toString('base64') !== integrity.slice(7)) refuse();
    const snapshot = `  '${name}@1.0.0': {}\n\n`;
    if (stanza(fresh[2], 2, `  '${name}@1.0.0': {}`) !== snapshot) refuse();
    additions[0].push(importer); additions[1].push(pkg); additions[2].push(snapshot);
  }
  const insert = (text, needle, bytes) => {
    if (text.split(needle).length !== 2) refuse();
    return text.replace(needle, bytes + needle);
  };
  const originalApp = old[0].match(/^  apps\/union-eyes:\n[\s\S]*?(?=^  \S|(?![\s\S]))/m)?.[0];
  if (!originalApp) refuse();
  const mergedApp = insert(originalApp, "      '@types/geoip-lite':\n", additions[0].join(''));
  // Replacing the exact original importer span leaves all other importer bytes intact.
  const prefix = old[0].replace(originalApp, mergedApp);
  const result = prefix + 'packages:\n'
    + insert(old[1], "  '@testing-library/dom@10.4.1':\n", additions[1].join(''))
    + 'snapshots:\n' + insert(old[2], "  '@testing-library/dom@10.4.1'", additions[2].join(''));
  let reversed = result;
  for (const block of additions.flat()) {
    if (reversed.split(block).length !== 2) refuse();
    reversed = reversed.replace(block, '');
  }
  if (reversed !== original) refuse();
  return result;
}

function command(binary, args, capture = false) {
  const result = spawnSync(binary, args, { cwd: root, encoding: 'utf8', stdio: capture ? 'pipe' : 'inherit', timeout: 600_000, maxBuffer: 8 * 1024 * 1024 });
  if (result.error || result.signal || result.status !== 0) throw new Error('UE_OCR_DEPENDENCY_COMMAND_FAILED');
  return result.stdout?.trim() ?? '';
}

function main() {
  if (process.argv.length !== 4 || process.argv[2] !== '--out' || !process.env.RUNNER_TEMP || !process.env.GITHUB_SHA) {
    throw new Error('UE_OCR_DEPENDENCY_OWNED_RUNNER_REQUIRED');
  }
  const out = resolve(process.argv[3]);
  if (!out.startsWith(resolve(process.env.RUNNER_TEMP) + '/') || !/^[a-f0-9]{40}$/.test(process.env.GITHUB_SHA)) {
    throw new Error('UE_OCR_DEPENDENCY_OWNED_OUTPUT_REQUIRED');
  }
  if (JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).packageManager !== manager
    || command('pnpm', ['--version'], true) !== '10.33.0'
    || command('git', ['rev-parse', 'HEAD'], true) !== process.env.GITHUB_SHA
    || command('git', ['status', '--porcelain', '--untracked-files=all'], true) !== '') {
    throw new Error('UE_OCR_DEPENDENCY_CLEAN_PINNED_SOURCE_REQUIRED');
  }
  const before = new Map([manifestPath, 'pnpm-lock.yaml'].map(path => [path, readFileSync(resolve(root, path))]));
  command('pnpm', ['--dir', 'apps/union-eyes', 'add', '@tesseract.js-data/eng@1.0.0', '@tesseract.js-data/fra@1.0.0', '--save-exact', '--lockfile-only', '--ignore-scripts']);
  const generatedLock = readFileSync(resolve(root, 'pnpm-lock.yaml'));
  const generatedDiff = command('git', ['diff', '--', manifestPath, 'pnpm-lock.yaml'], true) + '\n';
  const mergedLock = mergeGeneratedModelBlocks(before.get('pnpm-lock.yaml').toString('utf8'), generatedLock.toString('utf8'));
  writeFileSync(resolve(root, 'pnpm-lock.yaml'), mergedLock);
  command('pnpm', ['install', '--lockfile-only', '--ignore-scripts', '--frozen-lockfile']);
  command('pnpm', ['install', '--ignore-scripts', '--frozen-lockfile']);
  if (readFileSync(resolve(root, 'pnpm-lock.yaml'), 'utf8') !== mergedLock) throw new Error('UE_OCR_DEPENDENCY_FROZEN_LOCK_MUTATED');
  validateManifestChange(JSON.parse(before.get(manifestPath)), JSON.parse(readFileSync(resolve(root, manifestPath), 'utf8')));
  validateChangedPaths(command('git', ['diff', '--name-only'], true).split('\n').filter(Boolean));
  if (command('git', ['ls-files', '--others', '--exclude-standard'], true) !== '') throw new Error('UE_OCR_DEPENDENCY_UNTRACKED_OUTPUT_REFUSED');
  command('git', ['diff', '--check']);
  mkdirSync(out, { recursive: true, mode: 0o700 });
  const files = [];
  for (const [path, bytes] of before) {
    const after = readFileSync(resolve(root, path));
    const destination = resolve(out, 'files', path);
    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(resolve(root, path), destination);
    files.push({ path, beforeSha256: sha256(bytes), afterSha256: sha256(after), bytes: after.length });
  }
  writeFileSync(resolve(out, 'dependency-source.diff'), command('git', ['diff', '--', manifestPath, 'pnpm-lock.yaml'], true) + '\n');
  writeFileSync(resolve(out, 'package-manager-generated.diff'), generatedDiff);
  writeFileSync(resolve(out, 'dependency-source-receipt.json'), JSON.stringify({
    record: 'REVIEWABLE_OCR_DEPENDENCY_SOURCE_ONLY', candidate: process.env.GITHUB_SHA,
    repository: process.env.GITHUB_REPOSITORY, runId: process.env.GITHUB_RUN_ID,
    packageManager: manager, addedRuntimeDependencies: modelDependencies,
    lockAuthoring: 'REVIEWED_NARROW_MERGE_OF_SIX_ACTUAL_GENERATED_MODEL_BLOCKS_EXISTING_GRAPH_BYTE_PRESERVED',
    rawGeneratedLockSha256: sha256(generatedLock), rawGeneratedDiffSha256: sha256(generatedDiff),
    frozenLockRecheck: 'PASS', freshFrozenInstall: 'PASS', manifestSemanticScope: 'EXACT_TWO_RUNTIME_MODELS',
    changedPathScope: 'EXACT_APP_MANIFEST_AND_LOCK', files,
    sourceAdmission: false, nativeQualified: false, servedQualified: false, providerQualified: false, acceptance: false, deployment: false,
  }, null, 2) + '\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
