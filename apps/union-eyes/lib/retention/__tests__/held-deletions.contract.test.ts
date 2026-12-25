/**
 * A live legal hold stops every deletion of what it covers (UEQ-AFP-10). The storage guards hold the disposal programmes; an ordinary
 * handler that deletes a classified row has to ask `refuseWhileHeld` itself, in the transaction that deletes. This reads the source for
 * handlers that do not.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { getTableName } from 'drizzle-orm'
import { PgTable } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import * as schema from '@/db/schema'
import { dataClassOfTable } from '../legal-holds'

/** Deletions that are not a disposal of a record, each with the reason. */
const ACCEPTED: Readonly<Record<string, string>> = {
  'lib/education/reminder-delivery.ts inAppNotifications': 'Takes back the claim on a reminder whose delivery failed in the same run; nobody was shown it.',
  'lib/services/rewards/expiry-warning-marker.ts inAppNotifications': 'Takes back the claim on a warning whose delivery failed in the same run; nobody was shown it.',
  'lib/gdpr/consent-manager.ts messageThreads': 'The former erasure service, which nothing calls (checked below); erasure goes through the disposal programme and its guards.',
  'lib/gdpr/consent-manager.ts messages': 'The former erasure service, which nothing calls (checked below); erasure goes through the disposal programme and its guards.',
  'lib/services/document-service.ts documents': 'Removes the row of a document whose creation failed in the same call.',
}

const held = new Map(
  Object.entries(schema).flatMap(([name, value]) => (value instanceof PgTable && dataClassOfTable(getTableName(value)) ? [[name, getTableName(value)] as const] : [])),
)

const sources = execFileSync('git', ['ls-files', 'app', 'lib', 'services', 'actions'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  .split('\n').filter((path) => /\.tsx?$/.test(path) && !/__tests__|\.test\.|test-support/.test(path))

describe('deletions of classified records', () => {
  it('knows the classified tables', () => {
    for (const table of ['grievances', 'claims', 'documents', 'inAppNotifications', 'messages']) expect([...held.keys()]).toContain(table)
  })

  it('are not reachable through the former erasure service', () => {
    expect(sources.filter((path) => path !== 'lib/gdpr/consent-manager.ts' && readFileSync(path, 'utf8').includes('DataErasureService'))).toEqual([])
  })

  it('ask whether a hold covers the record', () => {
    const found = sources.flatMap((path) => {
      const source = readFileSync(path, 'utf8')
      const tables = [...source.matchAll(/\.delete\(\s*(?:\w+\.)?(\w+)\s*\)/g)].map((match) => match[1]).filter((name) => held.has(name))
      return source.includes('refuseWhileHeld(') ? [] : [...new Set(tables)].map((table) => `${path} ${table}`)
    })
    expect(found.filter((entry) => !(entry in ACCEPTED))).toEqual([])
    expect(Object.keys(ACCEPTED).filter((entry) => !found.includes(entry)), 'accepted, but no longer so').toEqual([])
  })
})
