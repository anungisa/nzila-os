import { getTableConfig, PgDialect, type PgTable } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import { votingSessions as canonical } from '@/db/schema/domains/governance/voting'
import { votingSessions as duplicate } from '@/db/schema/voting-schema'
import { VOTING_MEETING_TYPES, VOTING_SESSION_TYPES } from './session-input'

// The installed database takes its checks from the canonical declaration. An API that offers more than the check allows answers 500 for a strike vote.
const allowed = (table: PgTable, name: string) => {
  const check = getTableConfig(table).checks.find(candidate => candidate.name === name)
  return [...new PgDialect().sqlToQuery(check!.value).sql.matchAll(/'([^']+)'/g)].map(match => match[1])
}
describe('voting session vocabulary', () => {
  it.each([['canonical', canonical], ['duplicate', duplicate]] as const)('%s declaration admits exactly what the API offers', (_name, table) => {
    expect(allowed(table, 'valid_type')).toEqual([...VOTING_SESSION_TYPES])
    expect(allowed(table, 'valid_meeting_type')).toEqual([...VOTING_MEETING_TYPES])
  })
})
