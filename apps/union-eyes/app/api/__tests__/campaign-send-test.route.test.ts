import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ send: vi.fn(), audit: vi.fn(), order: [] as string[], campaign: {} as Record<string, unknown>, options: [] as Array<Record<string, unknown>> }));
vi.mock('@/lib/api/framework', async () => ({
  ...(await import('@/lib/api/errors')),
  z: (await import('zod')).z,
  withApi: (options: Record<string, unknown>, handler: unknown) => { m.options.push(options); return handler; },
}));
vi.mock('@/lib/db/with-rls-context', () => ({
  withRLSContext: async (_scope: unknown, run: (tx: unknown) => Promise<unknown>) => {
    const answer = await run({ select: () => ({ from: () => ({ where: () => ({ limit: async () => [m.campaign] }) }) }) });
    m.order.push('committed');
    return answer;
  },
}));
vi.mock('@/lib/email-service', () => ({ sendEmail: m.send, isValidEmail: () => true }));
vi.mock('@/lib/audit/atomic-audit', () => ({ persistAtomicAudit: m.audit }));
import { POST } from '../communications/campaigns/[id]/send-test/route';

const run = () => (POST as unknown as (context: unknown) => Promise<unknown>)({ organizationId: 'o', userId: 'u', params: { id: 'c' }, body: { testEmail: 'person@example.test' } });

describe('a campaign test message', () => {
  beforeEach(() => {
    m.order.length = 0;
    m.campaign = { id: 'c', channel: 'email', subject: 'Subject', body: '<p>Text</p>', templateId: null };
    m.send.mockReset().mockImplementation(async () => { m.order.push('sent'); return { success: true }; });
    m.audit.mockReset().mockImplementation(async (_tx: unknown, entry: { action: string }) => { m.order.push(entry.action); });
  });

  it('commits the intent before the message leaves, and the outcome after', async () => {
    await expect(run()).resolves.toEqual({ data: { sent: true, testEmail: 'person@example.test' } });
    expect(m.order).toEqual(['communications.campaign.send_test_requested', 'committed', 'sent', 'communications.campaign.send_test', 'committed']);
    expect(m.options[0]).toMatchObject({ rlsOrgContext: false });
  });

  it('keeps the record of a send that failed, though the answer is an error', async () => {
    m.send.mockImplementation(async () => { m.order.push('sent'); return { success: false, error: 'refused' }; });
    await expect(run()).rejects.toThrow('refused');
    expect(m.order.at(-1)).toBe('committed');
    expect(m.audit).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ details: { success: false, providerError: 'refused' } }), 'failure');
  });
});
