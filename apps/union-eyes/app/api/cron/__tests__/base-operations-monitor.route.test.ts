import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ token: vi.fn(), info: vi.fn(), ok: { state: 'ok' as const, note: 'measured' } }))
vi.mock('@azure/identity', () => ({ ManagedIdentityCredential: class { getToken = m.token } }))
vi.mock('@nzila/os-core/telemetry', () => ({ logger: { info: m.info, warn: vi.fn(), error: vi.fn() }, redactFields: (value: unknown) => value }))
vi.mock('@nzila/os-core/health', () => ({ getBuildMetadata: () => ({ gitSha: 'a'.repeat(40) }) }))
vi.mock('@/lib/api/framework', () => ({ withApi: (_config: unknown, handler: () => unknown) => () => handler() }))
vi.mock('@/lib/operations/readiness-policy', () => ({ readinessPolicy: () => ({ profile: 'union-eyes-v2-base' }) }))
vi.mock('@/lib/audit/daily-audit-seal-runtime', () => ({ probeDailyAuditSeals: async () => m.ok }))
vi.mock('@/lib/operations/base-application-probe', () => ({ probeBaseApplicationReadiness: async () => m.ok }))
vi.mock('@/lib/operations/reminder-health', () => ({ readReminderHealth: async () => m.ok, readLatestReminderReceipt: async () => null, probeReminderMailProvider: async () => m.ok }))
vi.mock('@/lib/operations/email-canary', () => ({ probeControlledEmailCanary: async () => m.ok }))
vi.mock('@/lib/correspondence/email-delivery', () => ({ processCorrespondenceEmails: async () => undefined, readCorrespondenceQueueHealth: async () => m.ok }))
vi.mock('@/lib/workflow/case-status-delivery', () => ({ processCaseStatusEmails: async () => undefined, readCaseStatusQueueHealth: async () => m.ok }))
vi.mock('@/lib/db/with-rls-context', () => ({ withSystemContext: async (run: (tx: unknown) => unknown) => run({}) }))
import { BASE_WORKER_CADENCES, MAX_BACKUP_AGE_MS } from '@/lib/operations/arm-operational-probes'
import { POST } from '../base-operations-monitor/route'

const now = Date.parse('2026-12-23T08:00:00Z')
const group = '/subscriptions/11111111-1111-4111-8111-111111111111/resourceGroups/ue-staging'
const ago = (ms: number) => new Date(now - ms).toISOString()

function azure(backupAgeMs: number | null) {
  vi.stubGlobal('fetch', vi.fn(async (url: URL) => ({ ok: true, json: async () => ({ value: url.pathname.endsWith('/backups')
    ? backupAgeMs === null ? [] : [{ properties: { backupType: 'Full', source: 'Automatic', completedTime: ago(backupAgeMs) } }]
    : [{ properties: { status: 'Succeeded', startTime: ago(120_000), endTime: ago(60_000) } }] }) })))
}
const heartbeat = () => { expect(m.info).toHaveBeenCalledOnce(); return m.info.mock.calls[0] as [string, { ok: boolean; checks: Record<string, { state: string }> }] }

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(now); vi.clearAllMocks(); m.token.mockResolvedValue({ token: 'synthetic-access-only' })
  vi.stubEnv('AZURE_CLIENT_ID', '11111111-1111-4111-8111-111111111111')
  vi.stubEnv('UE_OPERATIONS_ARM_CONFIGURATION', JSON.stringify({ postgresResourceId: `${group}/providers/Microsoft.DBforPostgreSQL/flexibleServers/ue-staging-db`,
    jobs: Object.keys(BASE_WORKER_CADENCES).map((code) => ({ code, resourceId: `${group}/providers/Microsoft.App/jobs/ue-staging-job-${code}` })) }))
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals() })

describe('backup age reaches the alerting heartbeat', () => {
  it('emits a healthy heartbeat for a backup within its age limit', async () => {
    azure(MAX_BACKUP_AGE_MS)
    const response = await (POST as unknown as () => Promise<Response>)()
    const [event, payload] = heartbeat()
    expect(event).toBe('UE_BASE_OPERATIONAL_MONITOR_V1')
    expect(payload).toMatchObject({ ok: true, checks: { backup: { state: 'ok' } } }); expect(response.status).toBe(200)
  })
  it.each([['stale', MAX_BACKUP_AGE_MS + 1], ['missing', null]])('emits an unhealthy heartbeat and fails the job for a %s backup while everything else is healthy', async (_name, age) => {
    azure(age)
    const response = await (POST as unknown as () => Promise<Response>)()
    const [, payload] = heartbeat()
    expect(payload.ok).toBe(false)
    expect(Object.entries(payload.checks).filter(([, check]) => check.state !== 'ok').map(([name]) => name)).toEqual(['backup'])
    expect(response.status).toBe(500)
    expect(await response.json()).toMatchObject({ failed: 1, failures: [{ scope: 'backup' }] })
  })
  it('still emits an unhealthy heartbeat when the operational scope is not configured', async () => {
    azure(0); vi.stubEnv('UE_OPERATIONS_ARM_CONFIGURATION', '')
    const response = await (POST as unknown as () => Promise<Response>)()
    expect(heartbeat()[1]).toMatchObject({ ok: false, checks: { backup: { state: 'fail' } } }); expect(response.status).toBe(500)
  })
})
