/**
 * Every durable queue the application writes to is worked by a job that runs in staging and in production.
 *
 * A row in a queue is a promise to do something later. A queue that only a staging job works, or that no job works, loses that
 * promise in production without an error anywhere. This reads the queue tables and their writers from the source, so a new
 * queue, or a new writer, fails here until its worker is named.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import scheduled from './scheduled-jobs.json'

const APP = path.resolve(__dirname, '../..')
const read = (file: string) => readFileSync(path.join(APP, file), 'utf8')

/** The files that write each kind of queue row, the function that works those rows, and the scheduled path that calls it. */
const WORKED = [
  { queue: 'notification_queue', kind: 'notifications', writer: 'lib/services/notification-service.ts', worker: 'processPendingNotifications', workerFile: 'lib/services/notification-service.ts', job: '/api/cron/process-notifications' },
  { queue: 'notification_queue', kind: 'case-status e-mails', writer: 'lib/workflow/case-status-delivery.ts', worker: 'processCaseStatusEmails', workerFile: 'lib/workflow/case-status-delivery.ts', job: '/api/cron/process-notifications' },
  { queue: 'notification_queue', kind: 'correspondence e-mails', writer: 'lib/correspondence/email-delivery.ts', worker: 'processCorrespondenceEmails', workerFile: 'lib/correspondence/email-delivery.ts', job: '/api/cron/process-notifications' },
] as const

/** Queue writers that no scheduled job works, each with the reason. The list can only shrink. */
const NOT_WORKED: Readonly<Record<string, string>> = {
  'ue_integration_outbox lib/integrations/inbound/durable-inbound-executor.ts':
    'An administrator publishes and retries the events of one source at a time (app/api/admin/integrations/inbound/sources/[sourceKey]/events/publish/route.ts); each source needs an approved receiver first.',
}

function sources(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(path.join(APP, dir), { withFileTypes: true })) {
    const relative = `${dir}/${entry.name}`
    if (entry.isDirectory()) {
      if (!['node_modules', '__tests__', '.next'].includes(entry.name)) sources(relative, found)
    } else if (/\.tsx?$/.test(entry.name) && !/\.(?:test|spec)\.|\.d\.ts$/.test(entry.name)) found.push(relative)
  }
  return found
}

/** `<table> <file>` for each file of app/ and lib/ that inserts into a table named *_outbox or *_queue. */
function queueWriters(): string[] {
  const tables = new Map<string, string>()
  for (const file of sources('db/schema')) {
    for (const match of read(file).matchAll(/export const (\w+)\s*=\s*pgTable\(\s*['"]([a-z_]*(?:outbox|queue))['"]/g)) tables.set(match[1]!, match[2]!)
  }
  const writers = new Set<string>()
  for (const file of [...sources('app'), ...sources('lib')]) {
    const text = read(file)
    for (const match of text.matchAll(/\.insert\(\s*(\w+)\s*\)/g)) if (tables.has(match[1]!)) writers.add(`${tables.get(match[1]!)} ${file}`)
    for (const match of text.matchAll(/INSERT\s+INTO\s+(?:public\.)?"?([a-z_]*(?:outbox|queue))\b/gi)) writers.add(`${match[1]!.toLowerCase()} ${file}`)
  }
  return [...writers].sort()
}

describe('durable queues', () => {
  it('has a named worker, or a reviewed reason, for every writer', () => {
    const known = [...new Set(WORKED.map((row) => `${row.queue} ${row.writer}`)), ...Object.keys(NOT_WORKED)].sort()
    expect(queueWriters()).toEqual(known)
  })

  it('runs each worker on a schedule in staging and in production', () => {
    for (const row of WORKED) {
      const job = scheduled.jobs.find((candidate) => candidate.path === row.job)
      expect(job, `${row.kind}: ${row.job} is not scheduled`).toBeDefined()
      expect((job as { environments?: string[] }).environments ?? ['staging', 'prod'], row.kind).toEqual(expect.arrayContaining(['staging', 'prod']))
      expect((job as { stagingManualOnly?: boolean }).stagingManualOnly ?? false, row.kind).toBe(false)
    }
  })

  it('reaches each worker from the scheduled route', () => {
    expect(read('app/api/cron/process-notifications/route.ts')).toMatch(/\bawait runNotificationQueue\(\)/)
    const service = read('lib/services/notification-service.ts')
    const body = (name: string) => {
      const start = service.indexOf(`export async function ${name}(`)
      expect(start, name).toBeGreaterThan(-1)
      return service.slice(start, service.indexOf('\n}\n', start))
    }
    expect(body('runNotificationQueue')).toContain('drainMailQueues()')
    const reached = body('runNotificationQueue') + body('drainMailQueues')
    for (const row of WORKED) {
      expect(reached, row.kind).toContain(`${row.worker}(`)
      expect(read(row.workerFile), row.kind).toContain(`export async function ${row.worker}(`)
    }
  })

  it('works every table that states a deletion date or a copy still to be made, which no name gives away as a queue', () => {
    // A row with retain_until promises its deletion; one with <system>_synced_at promises a copy. contact_submissions had both and no job.
    const promised = sources('db/schema').flatMap((file) => [...read(file).matchAll(/pgTable\(\s*['"]([a-z_]+)['"]\s*,\s*\{([\s\S]*?)\n\}/g)]
      .filter((match) => /['"](?:retain_until|crm_synced_at)['"]/.test(match[2]!)).map((match) => match[1]!))
    expect([...new Set(promised)]).toEqual(['contact_submissions'])
    const job = scheduled.jobs.find((candidate) => candidate.path === '/api/cron/contact-submissions')
    expect(job).toBeDefined()
    expect(job).not.toHaveProperty('environments')
    expect(read('app/api/cron/contact-submissions/route.ts')).toContain('settleContactMessages()')
    expect(read('lib/contact/submissions.ts')).toMatch(/\.delete\(contactSubmissions\)/)
  })

  it('gives a reason for every job that does not run in every environment', () => {
    const partial = scheduled.jobs.filter((job) => 'environments' in job) as { path: string; environmentsReason?: string }[]
    expect(partial.filter((job) => (job.environmentsReason ?? '').length < 40).map((job) => job.path)).toEqual([])
  })
})
