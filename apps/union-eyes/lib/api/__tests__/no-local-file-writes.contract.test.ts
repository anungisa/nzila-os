import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// DEF-0B5-COGNITION-SNAPSHOTS-IN-LOCAL-FILES and DEF-0B5-COGNITION-READ-ROUTES-WRITE-FILES: cognition read routes kept snapshots of cases and of
// colleagues' workloads in files on the server: outside row security, backup, export and retention, lost with the instance and different on each.
// The first form of this test read the application's own folders and passed while a shared package went on writing the files. It now reads the
// application and every workspace package the application depends on, directly or through another, and each place that can write a file is
// named here with the reason it keeps no institutional data.
const APP = path.resolve(__dirname, '../../..');
const REPO = path.resolve(APP, '../..');
const WRITES = /\b(writeFile|writeFileSync|appendFile|appendFileSync|createWriteStream|mkdirSync|mkdir|mkdtemp|mkdtempSync|copyFile|copyFileSync)\s*\(/;

const REVIEWED: Record<string, string> = {
  'apps/union-eyes/lib/auth-emails.ts': 'the local acceptance runtime only: keeps the link an invitation e-mail would have carried; refused without a local QA runtime',
  'apps/union-eyes/lib/chaos-engineering/chaos-monkey.ts': 'a resilience experiment nothing served imports; writes filler bytes, never data',
  'apps/union-eyes/lib/documents/ocr-language-data.ts': 'public language model files in a private temporary folder, removed after each recognition; the document never enters it',
  'apps/union-eyes/lib/institution-exit/owned-deletion-protocol.ts': 'the synthetic deletion target of the exit proof, in its own temporary folder; not reached by a real exit',
  'apps/union-eyes/lib/ml/models/churn-prediction-model.ts': 'a training script nothing served imports',
  'apps/union-eyes/lib/ml/models/workload-forecast-model.ts': 'a training script nothing served imports',
  'apps/union-eyes/lib/operations/message-class-qualification.ts': 'the operator receipt of an authorized e-mail qualification, in the private folder the operator names; off without a plan',
  'apps/union-eyes/lib/workers/report-worker.ts': 'a retired worker nothing imports; reports are produced by the background service',
  'packages/nar/src/storage/local-sandbox.ts': 'the local acceptance runtime only: stands in for immutable storage; refused by any deployed environment',
  'packages/platform-change-management/src/service.ts': 'the repository\'s own change records; reached only through the decision engine package, which the application does not import',
  'packages/platform-cognition-core/src/memory/store.ts': 'an event memory for repository reports; the application uses the package for its types only (checked below)',
  'packages/platform-decision-engine/src/audit.ts': 'the repository\'s own decision records; the application does not import the package or the one that generates decisions',
  'packages/platform-decision-engine/src/store.ts': 'the repository\'s own decision records; the application does not import the package or the one that generates decisions',
  'packages/platform-environment/src/config.ts': 'deployment snapshots of the repository tooling; reached only through the decision engine package, which the application does not import',
  'packages/ue-cognition/src/utils.ts': 'the optional store of the report command; closed unless opened, and the application never opens it (checked below)',
};

function sources(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!['__tests__', '__mocks__', 'node_modules', 'dist', '.next'].includes(entry.name)) sources(full, out);
    } else if (/\.(ts|tsx|mts|js|mjs)$/.test(entry.name) && !/\.(test|spec|d)\./.test(entry.name)) out.push(full);
  }
  return out;
}

/** Every workspace package the application's runtime dependencies lead to. */
function workspacePackages(): string[] {
  const byName = new Map(readdirSync(path.join(REPO, 'packages'))
    .filter((name) => existsSync(path.join(REPO, 'packages', name, 'package.json')))
    .map((name) => {
      const manifest = JSON.parse(readFileSync(path.join(REPO, 'packages', name, 'package.json'), 'utf8'));
      return [manifest.name as string, { name, dependencies: Object.keys(manifest.dependencies ?? {}) }] as const;
    }));
  const queue = Object.keys(JSON.parse(readFileSync(path.join(APP, 'package.json'), 'utf8')).dependencies ?? {});
  const reached = new Set<string>();
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    const found = byName.get(next);
    if (!found || reached.has(found.name)) continue;
    reached.add(found.name);
    queue.push(...found.dependencies);
  }
  return [...reached].sort();
}

describe('the served product keeps nothing on the local file system', () => {
  const packages = workspacePackages();
  const files = [
    ...['app', 'lib', 'services', 'actions', 'components', 'packages'].flatMap((folder) => sources(path.join(APP, folder))),
    ...packages.flatMap((name) => sources(path.join(REPO, 'packages', name, 'src'))),
  ];
  const writers = files.filter((file) => WRITES.test(readFileSync(file, 'utf8'))).map((file) => path.relative(REPO, file).split(path.sep).join('/')).sort();

  it('finds the sources it is checking, in the application and in the packages it uses', () => {
    expect(files.length).toBeGreaterThan(3000);
    expect(packages).toEqual(expect.arrayContaining(['ue-cognition', 'platform-cognition-core', 'platform-decision-engine']));
  });

  it('every place that can write a file is one that was read and has a reason', () => {
    expect(writers).toEqual(Object.keys(REVIEWED).sort());
  });

  it('no route writes a file', () => {
    expect(writers.filter((file) => file.startsWith('apps/union-eyes/app/'))).toEqual([]);
  });

  it('the application imports none of the packages whose records are files of this repository', () => {
    const importing = files
      .filter((file) => file.startsWith(APP))
      .filter((file) => /from\s+['"]@nzila\/(platform-decision-engine|platform-change-management|platform-environment|intelligence)\b/.test(readFileSync(file, 'utf8')))
      .map((file) => path.relative(REPO, file));
    expect(importing).toEqual([]);
  });

  it('the application never opens a file store of the packages that offer one', () => {
    const opening = files
      .filter((file) => file.startsWith(APP))
      .filter((file) => /\b(setUeCognitionStoreRoot|setMemoryStoreRoot|recordMemoryEvent)\b/.test(readFileSync(file, 'utf8')))
      .map((file) => path.relative(REPO, file));
    expect(opening).toEqual([]);
  });
});
