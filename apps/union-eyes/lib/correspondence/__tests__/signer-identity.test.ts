import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ rows: [] as unknown[][] }));
vi.mock('@/lib/db/with-rls-context', () => ({
  withRLSContext: async (_scope: unknown, run: (tx: unknown) => Promise<unknown>) => {
    const chain: Record<string, unknown> = {};
    for (const step of ['select', 'from', 'where']) chain[step] = () => chain;
    chain.limit = async () => m.rows.shift() ?? [];
    return run(chain);
  },
}));

import { readSignerIdentity, requireSignatureOnRecord, SIGNATURE_OUTDATED, statesTheRecord } from '../signer-identity';

const actor = (role: string | null = 'president') => ({ organizationId: 'org-1', userId: 'u-1', role });

beforeEach(() => { m.rows = []; });

describe('who a letter may be signed as', () => {
  it('is the name on the membership, with the recorded position and the office held now', async () => {
    m.rows = [[{ name: ' Ada  Tremblay ', position: 'Regional chair' }]];
    const signer = await readSignerIdentity(actor());
    expect(signer?.titles).toEqual(['Regional chair', 'President', 'Président', 'Présidente']);
    expect(statesTheRecord(signer, { displayName: 'ada tremblay', displayTitle: 'présidente' })).toBe(true);
    expect(statesTheRecord(signer, { displayName: 'Ada Tremblay' })).toBe(true);
    expect(statesTheRecord(signer, { displayName: 'Ada Tremblay', displayTitle: 'Secretary-treasurer' })).toBe(false);
    expect(statesTheRecord(signer, { displayName: 'Marc Roy', displayTitle: 'President' })).toBe(false);
  });

  it('offers no office to someone whose office is not live, and nothing without a membership', async () => {
    m.rows = [[{ name: 'Ada Tremblay', position: null }], []];
    expect(await readSignerIdentity(actor('member'))).toEqual({ name: 'Ada Tremblay', titles: [] });
    expect(await readSignerIdentity(actor())).toBeNull();
    expect(statesTheRecord(null, { displayName: 'Ada Tremblay' })).toBe(false);
  });

  it('refuses a stored signature whose title is no longer held, and leaves one that is not the caller’s to the signing service', async () => {
    m.rows = [[{ displayName: 'Ada Tremblay', displayTitle: 'President' }], [{ name: 'Ada Tremblay', position: null }]];
    await expect(requireSignatureOnRecord(actor('officer'), 'sig-1')).rejects.toMatchObject({ message: SIGNATURE_OUTDATED });
    m.rows = [[{ displayName: 'Ada Tremblay', displayTitle: 'President' }], [{ name: 'Ada Tremblay', position: null }]];
    await expect(requireSignatureOnRecord(actor('president'), 'sig-1')).resolves.toBeUndefined();
    m.rows = [[]];
    await expect(requireSignatureOnRecord(actor(), 'someone-elses')).resolves.toBeUndefined();
  });
});
