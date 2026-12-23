import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ partitions: vi.fn(), inspect: vi.fn(), seal: vi.fn(), execute: vi.fn(), context: vi.fn(), sha: vi.fn() }))
vi.mock('@nzila/os-core/health', () => ({ getBuildMetadata: () => ({ gitSha: m.sha() }) }))
vi.mock('@/lib/db/with-rls-context', () => ({ withSystemContext: m.context }))
// Freshness stays real; chain and signature verification have their own unit and native suites.
vi.mock('../daily-audit-seal-store', async (original) => ({
  ...(await original<typeof import('../daily-audit-seal-store')>()),
  auditPartitions: m.partitions, inspectAuditPartition: m.inspect, sealAuditPartition: m.seal,
}))
import { auditSealKeyFingerprint } from '../daily-audit-seal'
import { MAX_AUDIT_SEAL_AGE_MS } from '../daily-audit-seal-store'
import { probeDailyAuditSeals, runDailyAuditSeals } from '../daily-audit-seal-runtime'

const ORG = '11111111-1111-4111-8111-111111111111'
const KEY = 'synthetic-seal-key-for-unit-tests-only'
const SHA = 'a'.repeat(40)
const now = Date.parse('2026-12-23T12:00:00Z')
const sealed = (ageMs: number) => ({ latestSeal: { id: 'seal', day: '2026-12-23', sealedAt: new Date(now - ageMs).toISOString() } })

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(now); vi.resetAllMocks(); vi.stubEnv('EVIDENCE_SEAL_KEY', KEY)
  m.sha.mockReturnValue(SHA); m.partitions.mockResolvedValue([null, ORG])
  m.context.mockImplementation(async (run: (tx: unknown) => unknown) => run({ execute: m.execute }))
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs() })

describe('daily audit sealing run', () => {
  it('counts new and already sealed partitions, binding each to the built source and key', async () => {
    m.seal.mockResolvedValueOnce({ created: true }).mockResolvedValueOnce({ created: false })
    expect(await runDailyAuditSeals()).toEqual({ job: 'daily-audit-seal', attempted: 2, succeeded: 2, failures: [], details: { created: 1, existing: 1, sourceSha: SHA } })
    expect(m.seal).toHaveBeenCalledWith(expect.anything(), { organizationId: null, sourceSha: SHA, key: KEY })
    expect(m.seal).toHaveBeenCalledWith(expect.anything(), { organizationId: ORG, sourceSha: SHA, key: KEY })
  })
  it('reports a partition whose history fails verification and still seals the others, without leaking the cause', async () => {
    m.seal.mockRejectedValueOnce(new Error('UE_AUDIT_SEAL_CHAIN_INVALID secret detail')).mockResolvedValueOnce({ created: true })
    const result = await runDailyAuditSeals()
    expect(result).toMatchObject({ attempted: 2, succeeded: 1, failures: [{ scope: 'platform' }] })
    expect(JSON.stringify(result)).not.toContain('secret detail')
  })
  it('names every partition it had no time for instead of reporting it sealed', async () => {
    m.seal.mockImplementationOnce(async () => { vi.setSystemTime(now + 150_001); return { created: true } })
    expect(await runDailyAuditSeals()).toMatchObject({ attempted: 2, succeeded: 1, failures: [{ scope: ORG, reason: expect.stringContaining('not processed') }] })
    expect(m.seal).toHaveBeenCalledOnce()
  })
  it.each([['', SHA, 'KEY_UNAVAILABLE'], ['too-short', SHA, 'KEY_UNAVAILABLE'], [KEY, 'unknown', 'SOURCE_UNAVAILABLE']])('writes nothing without a usable key and source (%#)', async (key, sha, reason) => {
    vi.stubEnv('EVIDENCE_SEAL_KEY', key); m.sha.mockReturnValue(sha)
    await expect(runDailyAuditSeals()).rejects.toThrow(reason)
    expect(m.context).not.toHaveBeenCalled()
  })
})

describe('daily audit seal probe', () => {
  it('passes only when every partition has a fresh verified checkpoint', async () => {
    m.inspect.mockResolvedValue(sealed(MAX_AUDIT_SEAL_AGE_MS))
    expect(await probeDailyAuditSeals()).toMatchObject({ state: 'ok', verifiedPartitions: 2 })
    expect(m.inspect).toHaveBeenCalledWith(expect.anything(), ORG, new Map([[auditSealKeyFingerprint(KEY), KEY]]))
  })
  it.each([['missing', { latestSeal: null }], ['stale', sealed(MAX_AUDIT_SEAL_AGE_MS + 1)], ['future-dated', sealed(-6 * 60_000)]])('fails on a %s checkpoint even when another partition is fresh', async (_name, bad) => {
    m.inspect.mockResolvedValueOnce(sealed(0)).mockResolvedValueOnce(bad)
    expect(await probeDailyAuditSeals()).toEqual({ state: 'fail', note: 'A daily audit checkpoint is missing or stale', verifiedPartitions: 1 })
  })
  it('fails when a checkpoint was tampered with, the key is missing, or the database is unreachable', async () => {
    const failed = { state: 'fail', note: 'Audit checkpoint integrity could not be verified' }
    m.inspect.mockRejectedValueOnce(new Error('UE_AUDIT_SEAL_SIGNATURE_INVALID')); expect(await probeDailyAuditSeals()).toEqual(failed)
    m.partitions.mockRejectedValueOnce(new Error('connection refused')); expect(await probeDailyAuditSeals()).toEqual(failed)
    vi.stubEnv('EVIDENCE_SEAL_KEY', ''); expect(await probeDailyAuditSeals()).toEqual(failed)
  })
})
