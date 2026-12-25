import { readFileSync } from 'node:fs'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import type { BootstrapDb } from './first-admin-bootstrap'
import { EquityNoticeError, publishEquityNotice } from './equity-notice-publication'

/**
 * Operator CLI that publishes a reviewed equity consent notice. Never deployed with the application.
 * Runbook: docs/union-eyes/production/RUNBOOK_EQUITY_CONSENT_NOTICE.md
 *
 *   OPERATOR_DATABASE_URL    operator connection (temporary, in-VNet, never an application role)
 *
 *   tsx scripts/production/equity-notice-cli.ts --notice-file <reviewed.json> --reviewed-by "<name>" \
 *     --reviewed-at <ISO date and time> --retention-days <n> --audit-organization-id <uuid> --operator <id> \
 *     [--effective-from <ISO date and time>] [--publish]
 *
 * The notice file is {"en": "...", "fr": "..."}. Without --publish it only prints what it would write.
 */
function argument(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`)
  return index >= 0 ? process.argv[index + 1] : undefined
}

function noticeFrom(path: string | undefined): { en: string; fr: string } {
  if (!path) throw new EquityNoticeError('INVALID_INPUT', '--notice-file is required')
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as { en: string; fr: string }
  } catch {
    throw new EquityNoticeError('INVALID_INPUT', 'the notice file could not be read as JSON')
  }
}

async function main() {
  const url = process.env.OPERATOR_DATABASE_URL
  if (!url) throw new EquityNoticeError('INVALID_INPUT', 'OPERATOR_DATABASE_URL is required')
  const input = {
    notice: noticeFrom(argument('notice-file')),
    reviewedBy: argument('reviewed-by') ?? '',
    reviewedAt: argument('reviewed-at') ?? '',
    retentionDays: Number(argument('retention-days') ?? Number.NaN),
    effectiveFrom: argument('effective-from'),
    auditOrganizationId: argument('audit-organization-id') ?? '',
    operator: argument('operator') ?? '',
    publish: process.argv.includes('--publish'),
  }
  const client = postgres(url, { max: 1, onnotice: () => undefined })
  try {
    const result = await publishEquityNotice(drizzle(client) as unknown as BootstrapDb, input)
    process.stdout.write(`${JSON.stringify(result)}\n`)
  } finally {
    await client.end({ timeout: 5 })
  }
}

main().catch((error: unknown) => {
  const code = error instanceof EquityNoticeError ? error.code : 'ERROR'
  process.stderr.write(`${JSON.stringify({ result: 'REFUSED', code, message: String(error instanceof Error ? error.message : error) })}\n`)
  process.exitCode = error instanceof EquityNoticeError ? 2 : 1
})
