import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DrizzleQueryError } from 'drizzle-orm/errors'
import { withoutBoundValues, withoutPrivateReportValues, withoutPrivateValues } from '../observability-privacy'
import { logger } from '../logger'

const reason = 'The member told the steward about\na medical leave'
const failure = () => new DrizzleQueryError('INSERT INTO audit_logs (details) VALUES ($1)', [reason, 'member@example.test'], new Error('AUDIT_REFUSED'))
const clean = (text: string) => { expect(text).not.toMatch(/medical|member@example\.test/); return text }
afterEach(() => vi.restoreAllMocks())

describe('statement values stay out of logs and error reports', () => {
  it('starts from a driver error that really does carry its values', () => {
    expect(failure().message).toContain('medical leave')
  })
  it('keeps the statement and stack frames and drops every value', () => {
    const text = clean(withoutBoundValues(failure().stack!))
    expect(text).toContain('INSERT INTO audit_logs')
    expect(text).toMatch(/\n\s+at /)
    clean(withoutBoundValues(JSON.stringify({ message: failure().message })))
    expect(withoutBoundValues('Nothing to remove')).toBe('Nothing to remove')
  })
  it('does not mistake a line of a narrative for a stack frame', () => {
    const told = 'Failed query: SELECT 1\nparams: She said\n  at home my supervisor Jane Doe harassed me\n  at work at 10:30:15 it began'
    expect(withoutBoundValues(told)).toBe('Failed query: SELECT 1\nparams: [REDACTED]')
    const frames = '\n    at Client.query (/srv/app/node_modules/pg/lib/client.js:12:34)\n    at async file:///srv/app/run.mjs:5:6\n    at process.processTicksAndRejections (node:internal/process/task_queues:103:5)'
    expect(withoutBoundValues(told + frames)).toBe('Failed query: SELECT 1\nparams: [REDACTED]' + frames)
  })
  it('reaches nested errors, raw query records and circular context', () => {
    const context: Record<string, unknown> = { list: [{ error: failure() }], raw: { query: 'SELECT 1', params: [reason] }, wrapped: new Error('outer', { cause: failure() }) }
    context.self = context
    const text = clean(JSON.stringify(withoutPrivateValues(context)))
    expect(text).toContain('AUDIT_REFUSED')
    expect(text).toContain('[CIRCULAR]')
  })
  it.each([
    ['an error', () => logger.error('Save failed', failure())],
    ['an error inside context', () => logger.error('Save failed', { error: failure(), detail: String(failure()) })],
    ['a warning', () => logger.warn('Save failed', { error: String(failure()) })],
    ['the message itself', () => logger.warn(`Save failed: ${failure().message}`)],
  ])('writes no value when the logger is given %s', (_name, act) => {
    const written: string[] = []
    vi.spyOn(process.stderr, 'write').mockImplementation(chunk => { written.push(String(chunk)); return true })
    act()
    expect(clean(written.join(''))).toContain('INSERT INTO audit_logs')
  })
  it('hides secrets and names whatever the case of their key, inside nested records too', () => {
    const written: string[] = []
    vi.spyOn(process.stderr, 'write').mockImplementation(chunk => { written.push(String(chunk)); return true })
    logger.warn('Provider refused', { apiKey: 'k-hidden', person: { fullName: 'Hidden Name', roles: [{ privateKey: 'p-hidden' }], total: 7, actor: 'steward' } })
    expect(written.join('')).not.toMatch(/hidden/i)
    expect(written.join('')).toMatch(/total"?: ?7/)
    expect(written.join('')).toContain('steward')
  })
  it('is the same rule the shared logger applies', () => {
    // The browser entry point cannot compile a workspace package, so the rule is kept in both places.
    const [here, shared] = ['../observability-privacy.ts', '../../../../packages/os-core/src/telemetry/statement-values.ts']
      .map(file => readFileSync(new URL(file, import.meta.url), 'utf8'))
    expect(here).toBe(shared)
  })
  it('scrubs an automatically captured report', () => {
    const report = withoutPrivateReportValues({ event_id: '1', message: failure().message, exception: { values: [{ type: 'Error', value: failure().message }] }, breadcrumbs: [{ data: { query: 'x', params: [reason] } }] })
    expect(clean(JSON.stringify(report))).toContain('INSERT INTO audit_logs')
    expect(report.event_id).toBe('1')
  })
  it.each(['sentry.server.config.ts', 'sentry.edge.config.ts', 'instrumentation-client.ts'])('applies it to every report %s sends', file => {
    const source = readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8')
    expect(source).toContain('beforeSend: withoutPrivateReportValues')
    expect(source).toContain('beforeSendLog: withoutPrivateReportValues')
  })
})
