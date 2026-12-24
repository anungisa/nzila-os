/**
 * What the registry says about the served routes.
 *
 * Complete for the families in SERVED_FAMILIES: every route in them is owned by a serving entry. Not complete for the whole
 * application: the top-level route families in FAMILIES_WITHOUT_AN_ENTRY have none yet. That list may only shrink, so a new
 * family without an entry fails. An entry that says NOT_IMPLEMENTED must own a route that refuses and that nothing schedules.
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

/** Top-level folders of app/api that no registry entry owns yet. Remove a name when its entry is written; never add one. */
const FAMILIES_WITHOUT_AN_ENTRY = [
  'activities', 'agreements', 'alerts', 'analytics', 'arbitration', 'arbitrations', 'arrears', 'assurance', 'audits',
  'auth_core', 'bargaining', 'bargaining-notes', 'billing', 'breaks', 'bulk-import', 'calendar', 'calendars', 'case-studies',
  'cba-intelligence', 'cbas', 'claim-deadlines', 'clause-library', 'clauses', 'clc', 'cnesst', 'cognition', 'committees',
  'compliance', 'consent', 'contact', 'content', 'continuity', 'contracts', 'cope', 'currency', 'dashboard', 'deadlines',
  'debug', 'deprecations', 'dispatch', 'docs', 'documents', 'education', 'employer-execution', 'employers', 'entitlements',
  'evidence', 'executive', 'exports', 'extensions', 'external', 'external-data', 'feature-flags', 'federations',
  'finance', 'gdpr', 'graphql', 'grievance-deadlines', 'health', 'healthwelfare', 'icra', 'intelligence', 'jurisdiction',
  'jurisdiction-rules', 'labour-standards', 'locals', 'location', 'meeting-rooms', 'member', 'messages', 'messaging',
  'metrics', 'ml', 'mobile', 'movement-insights', 'negotiations', 'oci', 'ocra', 'onboarding', 'org', 'organization',
  'payments', 'portal', 'precedents', 'profile', 'ready', 'reconciliation', 'reports', 'reviews', 'rewards', 'satisfaction',
  'scim', 'search', 'security', 'settings', 'signatures', 'staging-proof', 'status', 'storage', 'strike-fund', 'support',
  'targets', 'tenant', 'test-auth', 'testimonials', 'union-eyes', 'units', 'upload', 'users', 'v2',
  'version', 'vocabulary', 'voice', 'wcb', 'workbench', 'workbook', 'workflow', 'worksites', 'workspace',
] as const

describe('every route family against the registry', () => {
  const allRoutes = routeFiles('app/api')
  const ownedPaths = CAPABILITY_REGISTRY.flatMap((capability) => capability.ownedBy.map(normalize))
  const familyOf = (route: string) => route.split('/')[2]
  const families = [...new Set(allRoutes.map(familyOf))]
  const hasEntry = (family: string) =>
    allRoutes.some((route) => familyOf(route) === family && ownedPaths.some((owned) => owned === route || route.startsWith(`${owned.replace(/\/$/, '')}/`)))

  it('finds no route family without an entry beyond the named backlog, and no name in the backlog that has one', () => {
    expect(allRoutes.length).toBeGreaterThan(1000)
    expect(families.filter((family) => !hasEntry(family)).sort()).toEqual([...FAMILIES_WITHOUT_AN_ENTRY].sort())
  })
})

/** The helpers through which a handler answers HTTP 501, or states that a person must make the determination. */
const REFUSAL = /\bnotImplemented\(|\b501\b|\bNOT_IMPLEMENTED\b|\b(?:retiredHandler|emergencyNotImplemented|capabilityNotImplementedResponse|recordsASendOnly|retiredFinancialRoute|requireContainedStorageAuthority)\(|LEGAL_REVIEW_REQUIRED/
const REFUSAL_HELPERS = [
  'lib/api/retired-route.ts', 'lib/emergency/not-implemented.ts', 'lib/finance/financial-authority.ts', 'lib/api/records-a-send-only.ts',
  'lib/reality/contained-storage.ts',
]
const withoutComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const scheduledRoutes = new Set(scheduled.jobs.map((job) => `app${job.path}/route.ts`))

/** Why an entry that says NOT_IMPLEMENTED is wrong about the routes it owns. */
function staleRefusals(capability: Pick<Capability, 'id' | 'ownedBy'>): string[] {
  return capability.ownedBy.map(normalize).filter((owned) => owned.endsWith('/route.ts')).flatMap((route) => {
    if (!existsSync(path.join(APP_ROOT, route))) return [`${capability.id}: ${route} does not exist`]
    return [
      ...(REFUSAL.test(withoutComments(readFileSync(path.join(APP_ROOT, route), 'utf8'))) ? [] : [`${capability.id}: ${route} never answers 501`]),
      ...(scheduledRoutes.has(route) ? [`${capability.id}: ${route} is scheduled`] : []),
    ]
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
