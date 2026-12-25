import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ list: vi.fn(), save: vi.fn(), identity: vi.fn() }));
import { SIGNER_NOT_ON_RECORD } from '@/lib/correspondence/signer-identity';

vi.mock('@/lib/api/with-api', () => ({ withApi: (_cfg: unknown, handler: (ctx: unknown) => Promise<unknown>) => handler }));
vi.mock('@/lib/services/correspondence-service', () => ({ getUserSignatures: m.list, saveUserSignature: m.save }));
vi.mock('@/lib/correspondence/signer-identity', async (original) => ({ ...(await original<object>()), readSignerIdentity: m.identity }));

const base = { organizationId: 'org-1', userId: 'u-1', user: { role: 'president' } };
const body = { displayName: 'Ada Tremblay', displayTitle: 'President', source: 'typed', imageUrl: 'data:image/png;base64,AA==', imageHash: 'a'.repeat(64) };
const load = async () => (await import('../correspondence/signatures/route')) as unknown as Record<'GET' | 'POST', (ctx: unknown) => Promise<any>>;

beforeEach(() => {
  vi.clearAllMocks();
  m.identity.mockResolvedValue({ name: 'Ada Tremblay', titles: ['President', 'Présidente'] });
  m.save.mockResolvedValue({ id: 's1' });
});

describe('correspondence/signatures', () => {
  it('states the name and titles on record beside the signatures, and marks one that no longer matches', async () => {
    m.list.mockResolvedValue([{ id: 's1', displayName: 'Ada Tremblay', displayTitle: null }, { id: 's2', displayName: 'Ada Tremblay', displayTitle: 'Secretary-treasurer' }]);
    const answer = await (await load()).GET(base);
    expect(answer.signer).toEqual({ name: 'Ada Tremblay', titles: ['President', 'Présidente'] });
    expect(answer.data.map((row: { id: string; matchesRecord: boolean }) => [row.id, row.matchesRecord])).toEqual([['s1', true], ['s2', false]]);
    expect(m.identity).toHaveBeenCalledWith({ organizationId: 'org-1', userId: 'u-1', role: 'president' });
  });

  it('stores a signature that states the record', async () => {
    await (await load()).POST({ ...base, body });
    expect(m.save).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['another name', { displayName: 'Marc Roy' }],
    ['a title the signer does not hold', { displayTitle: 'Secretary-treasurer' }],
  ])('refuses %s and stores nothing', async (_what, over) => {
    await expect((await load()).POST({ ...base, body: { ...body, ...over } })).rejects.toMatchObject({ message: SIGNER_NOT_ON_RECORD });
    expect(m.save).not.toHaveBeenCalled();
  });

  it('refuses when no name is on record', async () => {
    m.identity.mockResolvedValue(null);
    await expect((await load()).POST({ ...base, body })).rejects.toMatchObject({ message: SIGNER_NOT_ON_RECORD });
    expect(m.save).not.toHaveBeenCalled();
  });
});
