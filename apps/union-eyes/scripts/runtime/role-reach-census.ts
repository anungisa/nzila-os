/**
 * The role-reach census: what each role may open it can find by clicking, and no page offers a role a link the application would send them away from.
 *
 * The menus are fixed per role, so a finished page can be admitted to a role and still have nothing leading to it, and a shared component can offer a link one of its readers is refused.
 * Both were found by hand once; this keeps the answer. A page that is meant to be opened only from outside the application, or that has nothing to offer yet, is recorded in UNLINKED with
 * its reason; a link that only some states or readers see is recorded in CONDITIONAL with the condition. A record that no longer matches anything is itself a finding.
 * A relative link is a finding by itself: where it leads depends on the page that draws it, so it cannot be held to a guard.
 * It also holds the page directory (lib/dashboard/page-directory.ts) to the guards in the pages it lists. Read-only; needs no database.
 *
 * Usage (from apps/union-eyes):
 *   npx tsx scripts/runtime/role-reach-census.ts [--write=<json>] [--strict] [--quiet]
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { UserRole, getRoleLevel } from '../../lib/auth/roles'
import { isCaseHandlerRole } from '../../lib/cases/case-role-access'
import { ADMINISTRATION_PAGES, PAGE_AUTHORITY, PERSONAL_PAGES, mayOpenPage, pagesFor } from '../../lib/dashboard/page-directory'
import { canAccessDashboardPath, canonicalPageGuardRoleLevel, getDashboardExperience, getRoleLandingPath, getVisibleNavigationForExperience } from '../../lib/dashboard/role-experience'
import { inboxPathFor } from '../../lib/notifications/inbox-links'
import { isRelativeLink } from '../lib/frontend-census/page-links'
import { DYNAMIC_SEGMENT, linksIn, modulesOf, onlyForwards, readGuard, type DashboardPage, type GatedLink } from '../lib/nav-census/role-reach'
import { APP_ROOT } from './frontend-api-census'
import { CONDITIONAL, UNLINKED } from './role-reach-records'

export type RoleReachKind = 'LINK_REFUSED' | 'LINK_RELATIVE' | 'PAGE_UNREACHED' | 'DIRECTORY_DISAGREES' | 'RECORD_STALE'

export interface RoleReachFinding {
  kind: RoleReachKind
  target: string
  detail: string
  roles: string[]
}

export interface RoleReachReport {
  roles: number
  pages: number
  /** (role, page) pairs a click reaches. */
  reached: number
  /** Each page a click reaches, with the roles it is reached by. A page that only forwards is left out: it shows nothing itself. */
  reachedBy: Record<string, string[]>
  findings: RoleReachFinding[]
}

const SHELL = ['components/sidebar.tsx', 'components/dashboard/operational-shell.tsx', 'components/dashboard/union-eyes-app-shell.tsx']
const SAMPLE_ID = '11111111-1111-4111-8111-111111111111'

const directory = [...PERSONAL_PAGES, ...ADMINISTRATION_PAGES]

const pageFiles = (directory: string): string[] => readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
  entry.isDirectory() ? (entry.name === '__tests__' ? [] : pageFiles(path.join(directory, entry.name))) : entry.name === 'page.tsx' ? [path.join(directory, entry.name)] : [])

export function runCensus(root: string = APP_ROOT): RoleReachReport {
  const dashboard = path.join(root, 'app', '[locale]', 'dashboard')
  const pages: DashboardPage[] = pageFiles(dashboard).map((file) => ({
    file,
    route: ['/dashboard', ...path.relative(dashboard, path.dirname(file)).split(path.sep).filter((s) => s && !/^\(.*\)$/.test(s))].join('/'),
    guard: readGuard(root, file, (role) => getRoleLevel(role as UserRole)),
    forwards: onlyForwards(file, readFileSync(file, 'utf8')),
  }))
  const pageFor = (link: string): DashboardPage | null => {
    const segments = link.split('/').filter(Boolean)
    const matching = pages.filter((page) => {
      const own = page.route.split('/').filter(Boolean)
      return own.length === segments.length && own.every((s, i) => (s.startsWith('[') ? true : s === segments[i]))
    })
    const dynamics = (page: DashboardPage) => page.route.split('/').filter((s) => s.startsWith('[')).length
    return matching.sort((a, b) => dynamics(a) - dynamics(b))[0] ?? null
  }
  const concrete = (route: string) => route.replaceAll(DYNAMIC_SEGMENT, SAMPLE_ID).replace(/\[[^\]]+\]/g, SAMPLE_ID)
  const admits = (role: string, page: DashboardPage, route: string): boolean => {
    const experience = getDashboardExperience(role)
    if (!canAccessDashboardPath(concrete(route), experience, false, role)) return false
    if (page.guard.memberOnly && experience !== 'member') return false
    if (page.guard.handler && !isCaseHandlerRole(role)) return false
    if (PAGE_AUTHORITY[page.route] && !PAGE_AUTHORITY[page.route](role)) return false
    const contentRole = directory.find((entry) => entry.href === page.route)?.contentRole
    if (contentRole && canonicalPageGuardRoleLevel(role) < getRoleLevel(contentRole)) return false
    return canonicalPageGuardRoleLevel(role) >= page.guard.level
  }

  const modules = modulesOf(root)
  const shell = new Set(SHELL.map((file) => path.join(root, file)))
  const linkCache = new Map<string, GatedLink[]>()
  const linksOf = (file: string): GatedLink[] => {
    const known = linkCache.get(file) ?? linksIn(file, readFileSync(file, 'utf8'))
    linkCache.set(file, known)
    return known
  }
  const pageLinks = new Map<string, { path: string; site: string; gates: string[] }[]>()
  const linksOn = (page: DashboardPage) => {
    const known = pageLinks.get(page.route)
    if (known) return known
    const all: { path: string; site: string; gates: string[] }[] = []
    const layouts: string[] = []
    for (let directory = path.dirname(page.file); directory.length >= dashboard.length; directory = path.dirname(directory)) {
      const layout = path.join(directory, 'layout.tsx')
      if (directory !== dashboard && existsSync(layout)) layouts.push(layout)
    }
    for (const file of new Set([page.file, ...layouts].flatMap((own) => [...modules(own)])))
      if (!shell.has(file)) for (const link of linksOf(file)) all.push({ path: link.path, site: path.relative(root, file), gates: link.gates })
    pageLinks.set(page.route, all)
    return all
  }

  const roles = (Object.values(UserRole) as string[]).filter((role) => role !== UserRole.GUEST)
  const refused = new Map<string, RoleReachFinding>()
  const unreached = new Map<string, RoleReachFinding>()
  const usedConditional = new Set<string>()
  const usedUnlinked = new Set<string>()
  const add = (into: Map<string, RoleReachFinding>, kind: RoleReachKind, target: string, detail: string, role: string) => {
    const key = `${target} ${detail}`
    const known = into.get(key) ?? { kind, target, detail, roles: [] }
    if (!known.roles.includes(role)) known.roles.push(role)
    into.set(key, known)
  }
  let reachedPairs = 0
  const reachedBy = new Map<string, string[]>()
  for (const role of roles) {
    const experience = getDashboardExperience(role)
    const reached = new Set<string>()
    const queue: DashboardPage[] = []
    const arrive = (link: string) => {
      const page = pageFor(link)
      if (page && admits(role, page, link) && !reached.has(page.route)) { reached.add(page.route); queue.push(page) }
    }
    const inbox = inboxPathFor(role)
    for (const link of [getRoleLandingPath(role), '/dashboard/profile', ...getVisibleNavigationForExperience(experience, false, role).map((item) => item.href), ...(inbox ? [inbox] : [])]) arrive(link.split('?')[0])
    while (queue.length) {
      const page = queue.shift()!
      // The root sends everyone but a member on to their landing: what it draws is the member's Home.
      if (page.route === '/dashboard' && experience !== 'member') continue
      if (page.route === '/dashboard/profile') pagesFor(directory, role, false).forEach((entry) => arrive(entry.href))
      for (const link of linksOn(page)) {
        if (isRelativeLink(link.path)) { add(refused, 'LINK_RELATIVE', link.path.replaceAll(DYNAMIC_SEGMENT, '{}'), link.site, role); continue }
        if (link.gates.some((gate) => !mayOpenPage(role, gate, false))) continue
        const target = pageFor(link.path)
        if (!target || target.route === '/dashboard') continue
        if (admits(role, target, link.path)) { arrive(link.path); continue }
        const record = CONDITIONAL.find((r) => r.site === link.site && (!r.target || r.target === target.route))
        if (record) { usedConditional.add(`${record.site} ${record.target ?? ''}`); continue }
        add(refused, 'LINK_REFUSED', target.route, link.site, role)
      }
    }
    reachedPairs += reached.size
    for (const page of pages) if (reached.has(page.route) && !page.forwards) reachedBy.set(page.route, [...(reachedBy.get(page.route) ?? []), role])
    for (const page of pages) {
      // A page about one record is reached from its list; the root and a page that only forwards show nothing themselves.
      if (page.route.includes('[') || page.route === '/dashboard' || page.forwards || reached.has(page.route) || !admits(role, page, page.route)) continue
      const record = UNLINKED.find((r) => r.route === page.route)
      if (record) usedUnlinked.add(record.route)
      else add(unreached, 'PAGE_UNREACHED', page.route, 'admitted, and nothing leads to it', role)
    }
  }

  const findings: RoleReachFinding[] = [...refused.values(), ...unreached.values()]
  for (const entry of directory) {
    const page = pageFor(entry.href)
    const wrong = roles.filter((role) => mayOpenPage(role, entry.href, false) !== Boolean(page && admits(role, page, entry.href)))
    if (!page || wrong.length) findings.push({ kind: 'DIRECTORY_DISAGREES', target: entry.href, detail: page ? 'the directory and the page’s guard admit different roles' : 'no such page', roles: wrong })
  }
  for (const record of CONDITIONAL) if (!usedConditional.has(`${record.site} ${record.target ?? ''}`)) findings.push({ kind: 'RECORD_STALE', target: record.target ?? '*', detail: `CONDITIONAL ${record.site}`, roles: [] })
  for (const record of UNLINKED) if (!usedUnlinked.has(record.route)) findings.push({ kind: 'RECORD_STALE', target: record.route, detail: 'UNLINKED', roles: [] })
  findings.sort((a, b) => a.kind.localeCompare(b.kind) || a.target.localeCompare(b.target) || a.detail.localeCompare(b.detail))
  return { roles: roles.length, pages: pages.length, reached: reachedPairs, reachedBy: Object.fromEntries([...reachedBy].sort(([a], [b]) => a.localeCompare(b))), findings }
}

function main(): void {
  const args = process.argv.slice(2)
  const report = runCensus()
  const write = args.find((arg) => arg.startsWith('--write='))?.slice('--write='.length)
  if (write) writeFileSync(write, JSON.stringify(report, null, 2))
  if (!args.includes('--quiet')) {
    console.log(`${report.roles} roles; ${report.pages} dashboard pages; ${report.reached} role-page pairs reached by clicking; ${report.findings.length} findings`)
    for (const f of report.findings) console.log(`  ${f.kind.padEnd(20)} ${f.target}  ${f.detail}  [${f.roles.join(', ')}]`)
  }
  if (args.includes('--strict') && report.findings.length > 0) process.exit(1)
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) main()
