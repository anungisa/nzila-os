import { getTableName, type Table } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

vi.mock('@nzila/platform-auth/invites', () => ({ listOrganizationInvites: vi.fn() }));
vi.mock('@/lib/audit/audit-reader', () => ({ hasAuditedAction: vi.fn() }));
const { verifyChecklistStep } = await import('../onboarding-checklist-evidence');

/** Answers a count per table and records which tables were read. */
function counting(counts: Record<string, number>) {
  const read: string[] = [];
  const tx = { select: () => ({ from: (table: Table) => ({ where: async () => { read.push(getTableName(table)); return [{ n: counts[getTableName(table)] ?? 0 }]; } }) }) };
  return { read, verify: () => verifyChecklistStep(tx as never, 'org', 'person', 'integrations-configured') };
}

it('takes a connection that is switched on, or an active inbound source, as a configured integration', async () => {
  const none = counting({});
  expect(await none.verify()).toEqual({ ok: false, missing: 'a configured integration' });
  expect(none.read).toEqual(['integration_configs', 'ue_integration_sources']);
  expect(await counting({ integration_configs: 1 }).verify()).toEqual({ ok: true, evidence: { providerConnections: 1, inboundSources: 0 } });
  expect(await counting({ ue_integration_sources: 2 }).verify()).toEqual({ ok: true, evidence: { providerConnections: 0, inboundSources: 2 } });
});

it('does not take a row of the old table that nothing writes', async () => {
  expect(await counting({ api_integrations: 3 }).verify()).toMatchObject({ ok: false });
});
