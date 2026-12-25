import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { ServedInstitution, type Person } from '../helpers/served-institution';
import { queryOwnedRuntime } from '../../scripts/runtime/db-inspect';

/**
 * Every address the application reads from, asked by people of three standings, answers: with content, with a refusal, or with the reason it
 * is not available. None ends in a server fault. A page can look finished while the table behind it was never opened to the application's
 * login role, or while a handler reads before it checks; only asking the served application shows it.
 *
 * The addresses come from the route manifest, so a new route is asked too. An address with an id is asked for a record of the institution
 * where one exists, and otherwise for an id nobody has. Sign-in, sign-out and organization switching are left out because they end the
 * session, and scheduled jobs because they need the job secret.
 */
const NOBODY = '3f2b6c1e-0000-4000-8000-00000000dead';
const PEOPLE_ASKED = ['president', 'administrator', 'member'] as const satisfies readonly Person[];
/** Addresses that answer 503 here because something this test environment does not have is missing. Each names what. */
const NOT_CONFIGURED: Readonly<Record<string, string>> = {
  'evidence/export': 'VERIFIED_EVIDENCE_UNAVAILABLE',
  'voice/disclosure': 'Voice transcription is unavailable until an approved notice is configured',
  'calendar-sync/google/auth': 'SERVICE_UNAVAILABLE',
  'calendar-sync/microsoft/auth': 'SERVICE_UNAVAILABLE',
};
/** Addresses that name something other than a record: a value that exists, so the handler goes on to its table. */
const NAMED: Readonly<Record<string, string>> = { 'labour-standards': 'ON', insights: 'steward_capacity', instruments: 'policy', '[kind]': 'case-procedure', parts: '1' };
interface ManifestRoute { route: string; methods: string[]; guard: string }

const institution = new ServedInstitution();
test.afterAll(() => institution.close());

/** One record of the institution for each kind of record an address names, where the runtime holds one. */
async function knownRecords(routes: readonly ManifestRoute[]): Promise<Map<string, string>> {
  const known = new Map<string, string>([['organizations', institution.organizationId]]);
  const tables = await queryOwnedRuntime<{ name: string }>(
    `SELECT owner.table_name AS name FROM information_schema.columns owner JOIN information_schema.columns id USING (table_schema, table_name)
      WHERE table_schema = 'public' AND owner.column_name = 'organization_id' AND owner.data_type = 'uuid' AND id.column_name = 'id' AND id.data_type = 'uuid'`, []);
  const names = new Set(tables.map((table) => table.name));
  const tableOf: Readonly<Record<string, string>> = { cases: 'claims', members: 'organization_members', sessions: 'voting_sessions' };
  const kinds = new Set(routes.flatMap(({ route }) => { const parts = route.split('/'); return parts.flatMap((part, index) => (part.startsWith('[') && index ? [parts[index - 1]!] : [])); }));
  for (const kind of kinds) {
    const table = [tableOf[kind], kind.replace(/-/g, '_')].find((name) => name !== undefined && names.has(name));
    if (!table) continue;
    const [row] = await queryOwnedRuntime<{ id: string }>(`SELECT id::text FROM public."${table}" WHERE organization_id = $1 ORDER BY id LIMIT 1`, [institution.organizationId]);
    if (row) known.set(kind, row.id);
  }
  return known;
}

test('institution-reads: every address the application reads from answers without a server fault', async () => {
  test.setTimeout(600_000);
  const manifest = JSON.parse(readFileSync(resolve(process.cwd(), '../../docs/union-eyes/convergence/register/ue-route-coverage-manifest.json'), 'utf8')) as { routes: ManifestRoute[] };
  const routes = manifest.routes.filter(({ route, methods, guard }) =>
    methods.includes('GET') && guard !== 'RETIRED' && !/^(?:auth|cron)\//.test(route) && !/logout|signout|switch|leave|bootstrap/.test(route));
  expect(routes.length).toBeGreaterThan(500);
  const known = await knownRecords(routes);
  // Without real records most addresses would only prove that an unknown id is refused.
  expect([...known.keys()]).toEqual(expect.arrayContaining(['organizations', 'members', 'cases', 'grievances']));

  const faults: string[] = [];
  const statuses = new Map<number, number>();
  for (const person of PEOPLE_ASKED) {
    const queue = [...routes];
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const parts = next.route.replace(/\/?route\.tsx?$/, '').split('/');
        const path = `/api/${parts.map((part, index) => (part.startsWith('[') ? NAMED[parts[index - 1]!] ?? known.get(parts[index - 1]!) ?? NOBODY : part)).join('/')}`;
        try {
          const answer = await institution.get(person, path);
          statuses.set(answer.status, (statuses.get(answer.status) ?? 0) + 1);
          if (answer.status >= 500 && answer.status !== 501 && NOT_CONFIGURED[parts.join('/')] !== answer.code) faults.push(`${person} ${path} ${answer.status} ${answer.code}`);
        } catch (error) {
          faults.push(`${person} ${path} ${String(error).slice(0, 240)}`);
        }
      }
    }));
  }
  expect(faults).toEqual([]);
  // The people asked are really signed in and served: a wall of 401 or 429 answers would hide every fault.
  expect(statuses.get(200) ?? 0).toBeGreaterThan(routes.length / 2);
  expect(statuses.get(401) ?? 0).toBe(0);
  expect(statuses.get(429) ?? 0).toBe(0);
});
