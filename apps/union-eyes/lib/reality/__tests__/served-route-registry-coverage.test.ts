/**
 * What the registry says about the served routes.
 *
 * Every route file has an owner: an entry that names it, or the product area of its folder (lib/reality/served-areas.ts). Every route
 * that serves has an owner that says it serves. The families in SERVED_FAMILIES are held to more: their routes are named by an entry of
 * their own. An entry that says NOT_IMPLEMENTED must own only routes that refuse and that nothing schedules.
 *
 * The registry is the one place the product states what a capability really does. A family of routes that is served but
 * owned by no entry (or only by an entry that says NOT_IMPLEMENTED) makes the registry silently wrong. The route set is read
 * from the filesystem under each family root, so a route added to a family later fails here until an entry owns it.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import scheduled from '../../operations/scheduled-jobs.json'
import { CAPABILITY_REGISTRY, type Capability } from '../capability-registry'
import { SERVED_AREAS } from '../served-areas'

const APP_ROOT = path.resolve(__dirname, '..', '..', '..')

/** Family roots: a directory (every route.ts beneath it belongs to the family) or one route file. */
const SERVED_FAMILIES: Readonly<Record<string, readonly string[]>> = {
  'procedural rules and case procedure': ['app/api/procedural-rules', 'app/api/cases/[caseId]/procedure', 'app/api/grievances/[id]/procedure'],
  'representation workflows and case decisions': ['app/api/grievances/[id]/representation-records', 'app/api/grievances/[id]/group-participants'],
  'handoff and external packets': [
    'app/api/grievances/[id]/handoff-packets',
    'app/api/grievances/[id]/external-packets',
    'app/api/grievances/[id]/external-recipients',
    'app/api/representation',
  ],
  'governance authority and steward appointment': [
    'app/api/governance/authority',
    'app/api/stewards/route.ts',
    'app/api/stewards/[id]/activate',
    'app/api/stewards/[id]/end',
  ],
  trusteeships: ['app/api/governance/trusteeships', 'app/api/governance/parent-trusteeships', 'app/api/governance/institutional-interventions'],
  'governance instruments': ['app/api/governance/instruments'],
  'support access': ['app/api/admin/support-access', 'app/api/platform/support-access'],
  'inbound integration': ['app/api/admin/integrations/inbound', 'app/api/integrations/inbound'],
  'ingest manifests, person crosswalk and provenance': [
    'app/api/admin/ingest/manifests',
    'app/api/admin/ingest/person-crosswalk',
    'app/api/admin/ingest/documents',
  ],
  'historical import accounting and reconciliation': [
    'app/api/admin/ingest/reconciliation',
    'app/api/admin/ingest/batches/[id]/replay',
    'app/api/admin/ingest/batches/[id]/resume',
    'app/api/admin/ingest/batches/[id]/reverse',
  ],
  'member lifecycle, transfers and identity review': [
    'app/api/members/[id]/lifecycle',
    'app/api/membership-transfers',
    'app/api/member-identity-reviews',
    'app/api/admin/member-identity-reviews',
    'app/api/grievances/[id]/person-identity-reviews',
  ],
  'governed health-and-safety incident workflow': [
    'app/api/health-safety/incidents',
    'app/api/health-safety/committee-contexts',
    'app/api/health-safety/intake-followups',
  ],
  'operational incidents': ['app/api/admin/operations/incidents'],
  'governed proof recovery': ['app/api/admin/operations/proof-obligations'],
  'retention policy and documentary inventory': ['app/api/admin/retention'],
  'selected-case export': ['app/api/tenant-exit'],
}

const NOT_SERVING = new Set(['NOT_IMPLEMENTED', 'REMOVED', 'DEPRECATED'])

function routeFiles(relative: string): string[] {
  const absolute = path.join(APP_ROOT, relative)
  if (relative.endsWith('.ts')) return existsSync(absolute) ? [relative] : []
  if (!existsSync(absolute)) return []
  const found: string[] = []
  for (const entry of readdirSync(absolute, { withFileTypes: true })) {
    const child = `${relative}/${entry.name}`
    if (entry.isDirectory() && entry.name !== '__tests__') found.push(...routeFiles(child))
    else if (entry.name === 'route.ts') found.push(child)
  }
  return found
}

/** ownedBy is relative to apps/union-eyes/; a few older entries carry the repository prefix. */
const normalize = (owned: string) => owned.replace(/^apps\/union-eyes\//, '')

const familyRoutes = new Map(Object.entries(SERVED_FAMILIES).map(([family, roots]) => [family, roots.flatMap(routeFiles).sort()]))
const ownersOf = (route: string): Capability[] => CAPABILITY_REGISTRY.filter((capability) => capability.ownedBy.some((owned) => normalize(owned) === route))
const familyOwners = [...new Set([...familyRoutes.values()].flat().flatMap(ownersOf))]

describe('served capability families in the registry', () => {
  it('reads a non-empty route set for every family root, so a moved family cannot pass vacuously', () => {
    const empty = Object.entries(SERVED_FAMILIES).flatMap(([family, roots]) => roots.filter((root) => routeFiles(root).length === 0).map((root) => `${family}: ${root}`))
    expect(empty).toEqual([])
  })

  it('owns every route.ts under every family by an entry that does not claim the capability is unserved', () => {
    const unowned: string[] = []
    for (const [family, routes] of familyRoutes) {
      for (const route of routes) {
        if (!ownersOf(route).some((capability) => !NOT_SERVING.has(capability.state))) unowned.push(`${family}: ${route}`)
      }
    }
    expect(unowned, `Served routes with no serving registry owner — add or correct an entry in capability-registry.ts:\n${unowned.join('\n')}`).toEqual([])
  })

  it('claims no more than the evidence: no owner of these families is REAL', () => {
    expect(familyOwners.filter((capability) => capability.state === 'REAL').map((capability) => capability.id)).toEqual([])
  })

  it('names only files that exist, in ownedBy and in the evidence of every owner', () => {
    const FILE = /(?:app|lib|db|components|e2e|scripts)\/[\w@.()[\]-]+(?:\/[\w@.()[\]-]+)*\.(?:tsx?|mjs)/g
    const missing: string[] = []
    for (const capability of familyOwners) {
      expect(capability.evidence.length, capability.id).toBeGreaterThan(0)
      for (const owned of capability.ownedBy) if (!existsSync(path.join(APP_ROOT, normalize(owned)))) missing.push(`${capability.id} ownedBy ${owned}`)
      for (const line of capability.evidence) {
        for (const [file] of line.matchAll(FILE)) if (!existsSync(path.join(APP_ROOT, file))) missing.push(`${capability.id} evidence ${file}`)
      }
    }
    expect(missing).toEqual([])
  })
})

/** The helpers through which a handler answers HTTP 501, or states that a person must make the determination. */
const REFUSAL = /\bnotImplemented\(|\b501\b|\bNOT_IMPLEMENTED\b|\b(?:retiredHandler|emergencyNotImplemented|capabilityNotImplementedResponse|recordsASendOnly|retiredFinancialRoute|requireContainedStorageAuthority|containedStorageHandlers|containedStorageRefusal|requireBaseFinancialAuthority|requireRewardsInstitutionalAuthority)\(|LEGAL_REVIEW_REQUIRED/
const REFUSAL_HELPERS = [
  'lib/api/retired-route.ts', 'lib/emergency/not-implemented.ts', 'lib/finance/financial-authority.ts', 'lib/api/records-a-send-only.ts',
  'lib/reality/contained-storage.ts', 'lib/finance/base-release-boundary.ts',
]
const withoutComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const scheduledRoutes = new Set(scheduled.jobs.map((job) => `app${job.path}/route.ts`))

/** Withdrawn routes, as the route scanner classifies them (lib/__tests__/route-coverage-manifest.test.ts keeps the manifest current). */
const withdrawn = new Set(
  (JSON.parse(readFileSync(path.join(APP_ROOT, '../../docs/union-eyes/convergence/register/ue-route-coverage-manifest.json'), 'utf8')) as { routes: { route: string; guard: string }[] })
    .routes.filter((entry) => entry.guard === 'RETIRED').map((entry) => `app/api/${entry.route}`),
)
const refuses = (route: string) => withdrawn.has(route) || REFUSAL.test(withoutComments(readFileSync(path.join(APP_ROOT, route), 'utf8')))
/** An entry owns a route by naming its file or a folder above it. */
const owns = (capability: Pick<Capability, 'ownedBy'>, route: string) =>
  capability.ownedBy.map(normalize).some((owned) => owned === route || route.startsWith(`${owned.replace(/\/$/, '')}/`))

describe('every route against the registry', () => {
  const allRoutes = routeFiles('app/api')

  it('finds no route without an entry', () => {
    expect(allRoutes.length).toBeGreaterThan(1000)
    expect(allRoutes.filter((route) => !CAPABILITY_REGISTRY.some((capability) => owns(capability, route)))).toEqual([])
  })

  it('finds no route that serves and is owned only by entries that say it does not', () => {
    const contradicted = allRoutes.filter((route) => !refuses(route)
      && !CAPABILITY_REGISTRY.some((capability) => !NOT_SERVING.has(capability.state) && owns(capability, route)))
    expect(contradicted).toEqual([])
  })

  it('names in every area only folders that exist, each with a route, once, and tests that exist', () => {
    const folders = SERVED_AREAS.flatMap((area) => area.ownedBy)
    expect(folders.filter((folder) => routeFiles(folder).length === 0)).toEqual([])
    expect(new Set(folders).size).toBe(folders.length)
    const cited = SERVED_AREAS.flatMap((area) => area.evidence.map((line) => line.split(' ')[0]!))
    expect([...new Set(cited)].filter((file) => !existsSync(path.join(APP_ROOT, file)))).toEqual([])
    // Beyond the two checks every area cites, at least one test of its own.
    expect(SERVED_AREAS.filter((area) => area.evidence.length < 3).map((area) => area.id)).toEqual([])
  })

  it('claims of no area that it was observed on a deployment', () => {
    expect(SERVED_AREAS.filter((area) => !['LIMITED', 'NOT_IMPLEMENTED'].includes(area.state))).toEqual([])
  })
})

/** Why an entry that says NOT_IMPLEMENTED is wrong about the routes it owns. */
function staleRefusals(capability: Pick<Capability, 'id' | 'ownedBy'>): string[] {
  return capability.ownedBy.map(normalize).filter((owned) => owned.startsWith('app/api/')).flatMap((owned) => {
    const routes = routeFiles(owned)
    if (routes.length === 0) return [`${capability.id}: ${owned} does not exist`]
    return routes.flatMap((route) => [
      ...(refuses(route) ? [] : [`${capability.id}: ${route} never answers 501`]),
      ...(scheduledRoutes.has(route) ? [`${capability.id}: ${route} is scheduled`] : []),
    ])
  })
}

describe('entries that say NOT_IMPLEMENTED', () => {
  it('own only routes that answer 501 and that nothing schedules', () => {
    expect(CAPABILITY_REGISTRY.filter((capability) => capability.state === 'NOT_IMPLEMENTED').flatMap(staleRefusals)).toEqual([])
  })

  it('are caught when the route serves or is scheduled', () => {
    expect(staleRefusals({ id: 'STALE', ownedBy: ['app/api/cron/billing-lifecycle/route.ts'] })).toEqual([
      'STALE: app/api/cron/billing-lifecycle/route.ts never answers 501',
      'STALE: app/api/cron/billing-lifecycle/route.ts is scheduled',
    ])
    // A folder is only as withdrawn as every route in it.
    expect(staleRefusals({ id: 'STALE', ownedBy: ['app/api/worksites'] }).sort()).toEqual([
      'STALE: app/api/worksites/[id]/route.ts never answers 501',
      'STALE: app/api/worksites/route.ts never answers 501',
    ])
  })

  it.each(REFUSAL_HELPERS)('%s really answers 501', (helper) => {
    expect(withoutComments(readFileSync(path.join(APP_ROOT, helper), 'utf8'))).toMatch(/\b501\b|\bnotImplemented\(|ErrorCode\.NOT_IMPLEMENTED/)
  })
})

describe('entries that say REAL', () => {
  // The registry defines REAL as deployed and validated end to end. Both entries below carry the serving revision or the
  // build artifact they were checked on. An entry that rests on source review or local tests is LIMITED.
  it('are only those with a recorded check of the deployed build', () => {
    for (const capability of CAPABILITY_REGISTRY.filter((entry) => entry.state === 'REAL')) {
      expect(capability.evidence.some((line) => line.startsWith('reports/phase0/task-j/smoke.json')), `${capability.id} cites no staging record`).toBe(true)
    }
    expect(existsSync(path.join(APP_ROOT, '../../reports/phase0/task-j/smoke.json'))).toBe(true)
    expect(CAPABILITY_REGISTRY.filter((capability) => capability.state === 'REAL').map((capability) => capability.id).sort())
      .toEqual(['UE-BUILD-OPERATIONAL-ISOLATION', 'UE-DEMO-SEPARATE-PACKAGE'])
  })
})
