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
  command('pnpm', ['install', '--lockfile-only', '--ignore-scripts', '--frozen-lockfile']);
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
  writeFileSync(resolve(out, 'dependency-source-receipt.json'), JSON.stringify({
    record: 'REVIEWABLE_OCR_DEPENDENCY_SOURCE_ONLY', candidate: process.env.GITHUB_SHA,
    repository: process.env.GITHUB_REPOSITORY, runId: process.env.GITHUB_RUN_ID,
    packageManager: manager, addedRuntimeDependencies: modelDependencies,
    generatedBySupportedPackageManager: true, frozenLockRecheck: 'PASS', manifestSemanticScope: 'EXACT_TWO_RUNTIME_MODELS',
    changedPathScope: 'EXACT_APP_MANIFEST_AND_LOCK', files,
    sourceAdmission: false, nativeQualified: false, servedQualified: false, providerQualified: false, acceptance: false, deployment: false,
  }, null, 2) + '\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
