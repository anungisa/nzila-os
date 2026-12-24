/**
 * Case and document route authority census (UEQ-SEC-03).
 *
 * Access to a case or a document is the authority kernel's decision for that case or document and its disclosure class, so an
 * unrelated steward, officer or president of the same organization reads nothing (kernel-case.test.ts, kernel-claims.pglite.test.ts,
 * clerk-capacity.test.ts, case-procedure-sources.postgres.test.ts). This census holds every served case and document route to
 * that: the route coverage manifest (regenerated from source) must see the kernel on it, or the route must be listed below with the
 * reason it is bound another way and the exact helper its source calls for it. A new case or document route that is neither fails here.
 */
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const APP = path.resolve(__dirname, '../../..')
const manifest = JSON.parse(readFileSync(path.resolve(APP, '../../docs/union-eyes/convergence/register/ue-route-coverage-manifest.json'), 'utf8')) as {
  routes: Array<{ route: string; methods: string[]; guard: string; kernel: boolean }>
}

/** Case and document surfaces: the case collections, their sub-resources and the document store. */
const CASE_OR_DOCUMENT = /^(grievances|cases|claims|documents|portal\/documents)\//

/** Routes bound without the scanner seeing the kernel, each with its reason and the helper its source must call. */
const BOUND_ANOTHER_WAY: Record<string, { reason: string; helper: string }> = {
  'claims/[id]/workflow/history/route.ts': {
    reason: 'transition history is read only for a case the kernel lets the caller read (findReadableCase → decideCase, case:read)',
    helper: 'readTransitionHistory',
  },
  'grievances/[id]/handoff-packets/[packetId]/download/route.ts': {
    reason: 'a handoff archive is released only to its named recipient, re-checked in the archive store on every read',
    helper: 'handoff-archive',
  },
  'grievances/[id]/handoff-packets/received/route.ts': {
    reason: 'lists only the caller\'s own received handoff archives (recipient-bound in the archive store)',
    helper: 'receivedHandoffArchives',
  },
}

describe('case and document route authority census', () => {
  const live = manifest.routes.filter((route) => CASE_OR_DOCUMENT.test(route.route) && route.guard !== 'RETIRED')

  it('covers the case and document surface the manifest records', () => {
    expect(live.length).toBeGreaterThan(50)
    expect(live.some((route) => route.route.startsWith('documents/'))).toBe(true)
    expect(live.some((route) => route.route.startsWith('grievances/'))).toBe(true)
  })

  it('finds the kernel on every served case and document route, or the listed binding in its source', () => {
    const unbound = live.filter((route) => !route.kernel && !BOUND_ANOTHER_WAY[route.route]).map((route) => route.route)
    expect(unbound).toEqual([])
    for (const [route, binding] of Object.entries(BOUND_ANOTHER_WAY)) {
      const entry = live.find((candidate) => candidate.route === route)
      expect(entry, `${route} is no longer served; remove it from the list`).toBeDefined()
      expect(entry!.kernel, `${route} now shows the kernel; remove it from the list`).toBe(false)
      expect(readFileSync(path.join(APP, 'app/api', route), 'utf8')).toContain(binding.helper)
      expect(binding.reason.length).toBeGreaterThan(20)
    }
  })

  it('lets no case or document route answer to a role check or a session alone', () => {
    const roleOnly = live.filter((route) => !route.kernel && !BOUND_ANOTHER_WAY[route.route] && ['ROLE_AUTH', 'SESSION_AUTH', 'ORG_AUTH', 'CRUD_FACTORY'].includes(route.guard))
    expect(roleOnly.map((route) => route.route)).toEqual([])
  })

  // A route elsewhere that reads the case tables itself is as much a case route as one under /grievances: the case it reads must be
  // decided for the person asking, or the route must be listed here with the reason nobody's case is disclosed by it.
  const NO_PERSONAL_CASE_READ: Record<string, string> = {
    'cron/sla-watchdog/route.ts': 'a scheduled job with no person behind it; it notifies the case handlers the kernel names',
    'external/grievances/[id]/route.ts': 'an outside representative, decided by their own representation authority for that one case',
    'cognition/kpis/route.ts': 'one average over the organization\'s closed cases; no case is identified',
    'finance/summary/route.ts': 'counts and cost totals for the finance officer; no case is identified',
    'members/route.ts': 'a steward\'s member list: shows the members whose cases they were assigned, and nothing about the case',
    'organization/members/route.ts': 'a steward\'s member list: shows the members whose cases they were assigned, and nothing about the case',
    'organization/members/search/route.ts': 'a steward\'s member search: finds the members whose cases they were assigned, and nothing about the case',
    'pilot/events/route.ts': 'checks that a case the caller names exists before counting a usage event; no fact about it is returned',
  }
  const DECIDES = /\b(decideCase\w*|mayReadCaseIn|visibleCaseIds|findReadableCase|authorizeCase\w*|requireCase\w*|resolveCase\w*)\s*\(/
  const READS_CASES = /\bfrom\((claims|grievances)\)|\bFROM\s+(public\.)?(claims|grievances)\b|\$\{(claims|grievances)\}/

  it('decides the case in every other route that reads the case tables', () => {
    const root = path.join(APP, 'app/api')
    const routes = (readdirSync(root, { recursive: true }) as string[]).map((file) => file.split(path.sep).join('/'))
      .filter((file) => file.endsWith('route.ts') && !CASE_OR_DOCUMENT.test(file))
      .filter((file) => READS_CASES.test(readFileSync(path.join(root, file), 'utf8')))
    expect(routes).toEqual(expect.arrayContaining(['compliance/evaluate/route.ts', 'ml/predictions/sla-breach-risk/route.ts']))
    const undecided = routes.filter((file) => !NO_PERSONAL_CASE_READ[file] && !DECIDES.test(readFileSync(path.join(root, file), 'utf8')))
    expect(undecided).toEqual([])
    for (const file of Object.keys(NO_PERSONAL_CASE_READ)) expect(routes, `${file} no longer reads the case tables; remove it from the list`).toContain(file)
  })
})
