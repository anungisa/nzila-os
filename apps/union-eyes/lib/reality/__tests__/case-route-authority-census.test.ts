/**
 * Case and document route authority census (UEQ-SEC-03).
 *
 * Access to a case or a document is the authority kernel's decision for that case or document and its disclosure class, so an
 * unrelated steward, officer or president of the same organization reads nothing (kernel-case.test.ts, kernel-claims.pglite.test.ts,
 * clerk-capacity.test.ts, case-procedure-sources.postgres.test.ts). This census holds every served case and document route to
 * that: the route coverage manifest (regenerated from source) must see the kernel on it, or the route must be listed below with the
 * reason it is bound another way and the exact helper its source calls for it. A new case or document route that is neither fails here.
 */
import { readFileSync } from 'node:fs'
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
})
