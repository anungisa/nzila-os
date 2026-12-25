import { randomUUID } from 'node:crypto';
import { expect, type APIRequestContext } from '@playwright/test';
import pg from 'pg';
import { isOwnedRuntimeDatabasePath } from '../../../../tooling/scripts/lib/ue-runtime-canonical-auth.mjs';
import { ownedRuntimeOperatorUrl } from '../../scripts/runtime/fixture-auth';
import { UE_TEST_CASES } from '../../tests/fixtures/test-cases';
import { UE_TEST_ORGS } from '../../tests/fixtures/test-orgs';
import { UE_TEST_USERS as U } from '../../tests/fixtures/test-users';
import type { RecordKind } from '../accessibility/pages';
import { runtimeRequestAs } from './runtime-auth';

/** Synthetic records for the pages about one record, and one platform staff member. The disposable local runtime only: each record is made through its own route, and the invoice, which only a sync brings in, as one row. */
export interface AccessibilityRecords {
  id(kind: RecordKind): string;
  remove(): Promise<void>;
}

const ORGANIZATION = UE_TEST_ORGS.primary.id;

async function operator<T>(work: (db: pg.Client) => Promise<T>): Promise<T> {
  const url = new URL(ownedRuntimeOperatorUrl());
  if (!['localhost', '127.0.0.1'].includes(url.hostname) || !isOwnedRuntimeDatabasePath(url.pathname) || process.env.QA_TEST_ENV !== 'true' || process.env.UE_ENVIRONMENT !== 'local')
    throw new Error('Refusing synthetic records outside the isolated local Union Eyes QA database');
  const db = new pg.Client({ connectionString: url.toString() });
  await db.connect();
  try { return await work(db); } finally { await db.end(); }
}

/** The first `id` in the envelope of a create route. */
async function created(api: APIRequestContext, path: string, data: unknown, pick: (body: Record<string, unknown>) => unknown = (body) => body.id): Promise<string> {
  const response = await api.post(path, { data });
  const text = await response.text();
  expect([200, 201], `${path}: HTTP ${response.status()} ${text.slice(0, 400)}`).toContain(response.status());
  let body = JSON.parse(text) as Record<string, unknown>;
  while (body && typeof body === 'object' && pick(body) === undefined && body.data) body = body.data as Record<string, unknown>;
  const id = String(pick(body));
  expect(id, `${path} answers with the record`).toMatch(/^[0-9a-f-]{36}$/);
  return id;
}

export async function accessibilityRecords(): Promise<AccessibilityRecords> {
  const marker = randomUUID().slice(0, 8);
  const [member, steward, officer, admin] = await Promise.all([U.memberPrimary, U.stewardPrimary, U.officerPrimary, U.adminPrimary].map((person) => runtimeRequestAs(person.userId, person.orgId)));
  const claimId = UE_TEST_CASES.primaryAssigned.claimId;
  const invoice = randomUUID();
  const directoryId = await operator(async (db) => {
    await db.query('UPDATE user_management.users SET is_system_admin=true WHERE user_id=$1', [U.assuranceAuditor.userId]);
    await db.query(`INSERT INTO public.external_invoices(id,organization_id,external_id,external_provider,invoice_number,customer_id,customer_name,invoice_date,total_amount,status)
      VALUES($1,$2,$3,'synthetic',$4,$3,'Synthetic customer',current_date,125.00,'AUTHORISED')`, [invoice, ORGANIZATION, `a11y-${marker}`, `A11Y-${marker}`]);
    const { rows } = await db.query<{ id: string }>('SELECT id::text FROM public.organization_members WHERE organization_id::text=$1 AND user_id=$2', [ORGANIZATION, U.memberPrimary.userId]);
    return rows[0]?.id;
  });
  expect(directoryId, 'the fixture member is in the directory').toBeTruthy();
  const ids: Record<RecordKind, string> = {
    claim: claimId,
    member: directoryId!,
    organization: ORGANIZATION,
    invoice,
    grievance: await created(steward!, '/api/grievances', { type: 'individual', title: `Synthetic matter ${marker}`, description: 'Synthetic record for the accessibility suite.', createOfficialCase: true, prepareForFiling: true }),
    incident: await created(steward!, '/api/health-safety/incidents', {
      incidentDate: '2026-11-02T14:30:00Z', incidentType: 'fall', severity: 'minor', location: 'Synthetic floor 2', description: `Synthetic incident ${marker}`, caseBinding: { kind: 'claim', id: claimId },
    }, (body) => (body.receipt as { id?: string } | undefined)?.id),
    committee: await created(officer!, '/api/committees', { name: `Synthetic committee ${marker}`, committeeType: 'other', status: 'active' }),
    negotiation: await created(officer!, '/api/bargaining/negotiations', { title: `Synthetic round ${marker}`, unionName: 'Synthetic union', employerName: 'Synthetic employer' }),
    migration: await created(admin!, '/api/admin/ingest', {
      source_system: 'accessibility-suite',
      records: [{ external_case_id: `A11Y-${marker}`, type: 'individual', status: 'draft', title: 'Synthetic imported matter', description: 'Synthetic record for the accessibility suite.',
        organization_id: ORGANIZATION, filed_date: '2026-10-01', grievant_external_id: `UNKNOWN-${marker}` }],
    }, (body) => body.batchId ?? body.batch_id),
  };
  await Promise.all([member, steward, officer, admin].map((api) => api!.dispose()));
  return {
    id: (kind) => ids[kind],
    remove: () => operator(async (db) => {
      await db.query('UPDATE user_management.users SET is_system_admin=false WHERE user_id=$1', [U.assuranceAuditor.userId]);
      await db.query('DELETE FROM public.external_invoices WHERE id=$1 AND organization_id=$2', [invoice, ORGANIZATION]);
    }),
  };
}
