/**
 * The source files a person can actually be shown: every page under `app/[locale]` that some role may open (or that is public), the layouts above it, and what they import.
 *
 * The dashboard pages are judged by the application's own rules: the path allow-list of the role's experience (lib/dashboard/role-experience.ts) and the guards in the page and its
 * layouts (lib/nav-census/page-guards.ts). A page no role may open is not served, so an unfinished screen kept behind both is not held to the standard of one in use; opening it
 * brings it in. Imports are read from the source text, so a file that is only imported for its types is left out and a dynamic import is followed. Read-only.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { canAccessDashboardPath, canonicalPageGuardRoleLevel, getDashboardExperience } from '../../../lib/dashboard/role-experience'
import { UserRole, getRoleLevel } from '../../../lib/auth/roles'
import { isCaseHandlerRole } from '../../../lib/cases/case-role-access'
import { redirectingGuards, redirectsWithoutCaseHandlerRole } from '../nav-census/page-guards'

const PAGES = path.join('app', '[locale]')
const SAMPLE_ID = '11111111-1111-4111-8111-111111111111'
const IMPORT = /(?:import|export)\s+(?!type\b)[^'"`;]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]/g
const ROLES = (Object.values(UserRole) as string[]).filter((role) => role !== UserRole.GUEST)

export interface ServedPage {
  /** The page file, from the application root. */
  file: string
  /** Its address without the locale: `/dashboard/claims/[id]`. */
  route: string
}

const isFile = (file: string): boolean => existsSync(file) && statSync(file).isFile()
const posix = (file: string): string => file.replace(/\\/g, '/')

function pageFiles(root: string): string[] {
  const found: string[] = []
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (entry.name !== '__tests__') walk(path.join(directory, entry.name))
      } else if (entry.name === 'page.tsx') found.push(path.join(directory, entry.name))
    }
  }
  walk(path.join(root, PAGES))
  return found.sort()
}

/** The page and every layout above it, up to the locale's own. */
export function pageWithLayouts(root: string, page: string): string[] {
  const top = path.join(root, PAGES)
  const files = [page]
  for (let directory = path.dirname(page); directory.length >= top.length; directory = path.dirname(directory)) {
    const layout = path.join(directory, 'layout.tsx')
    if (isFile(layout)) files.push(layout)
  }
  return files
}

const routeOf = (root: string, page: string): string =>
  `/${posix(path.relative(path.join(root, PAGES), path.dirname(page))).split('/').filter((segment) => segment && !/^\(.*\)$/.test(segment)).join('/')}`

function someRoleOpens(root: string, page: string, route: string): boolean {
  if (route !== '/dashboard' && !route.startsWith('/dashboard/')) return true
  const address = route.replace(/\[[^\]]+\]/g, SAMPLE_ID)
  let level = 0
  let caseHandlers = false
  let membersOnly = false
  for (const file of pageWithLayouts(root, page)) {
    const source = readFileSync(file, 'utf8')
    const guards = [...redirectingGuards(source, file), ...[...source.matchAll(/requireDashboardAccess\(\s*['"](\w+)['"]/g)].map((match) => match[1])]
    for (const role of guards) level = Math.max(level, getRoleLevel(role as UserRole))
    if (redirectsWithoutCaseHandlerRole(source, file)) caseHandlers = true
    if (/await requireMemberPage\(/.test(source)) membersOnly = true
  }
  return ROLES.some((role) => {
    const experience = getDashboardExperience(role)
    if (!canAccessDashboardPath(address, experience, false, role)) return false
    if (membersOnly && experience !== 'member') return false
    if (caseHandlers && !isCaseHandlerRole(role)) return false
    return canonicalPageGuardRoleLevel(role) >= level
  })
}

/** The pages an e-mailed link opens. They stand outside the locale tree, word themselves in both languages, and need no role. */
const LINK_PAGES = ['app/invite/accept/page.tsx', 'app/magic-link/verify/page.tsx']

export function servedPages(root: string): ServedPage[] {
  const linkPages = LINK_PAGES.filter((file) => isFile(path.join(root, file))).map((file) => ({ file, route: `/${posix(path.dirname(file)).slice('app/'.length)}` }))
  return linkPages.concat(pageFiles(root)
    .map((page) => ({ page, route: routeOf(root, page) }))
    .filter(({ page, route }) => someRoleOpens(root, page, route))
    .map(({ page, route }) => ({ file: posix(path.relative(root, page)), route })))
}

/** The file an import names, or null for a package. `resolved` remembers each answer: the same modules are imported from hundreds of files. */
function resolveImport(root: string, from: string, specifier: string, resolved: Map<string, string | null>): string | null {
  const base = specifier.startsWith('@/') ? path.join(root, specifier.slice(2)) : specifier.startsWith('.') ? path.resolve(path.dirname(from), specifier) : null
  if (!base) return null
  let file = resolved.get(base)
  if (file === undefined) {
    file = [base, `${base}.tsx`, `${base}.ts`, path.join(base, 'index.tsx'), path.join(base, 'index.ts')].find(isFile) ?? null
    resolved.set(base, file)
  }
  return file
}

/** Every served file with the pages that show it (`layout` for the frame around all of them). */
export function servedFiles(root: string): Map<string, string[]> {
  const imports = new Map<string, string[]>()
  const resolved = new Map<string, string | null>()
  const importsOf = (file: string): string[] => {
    let found = imports.get(file)
    if (!found) {
      found = [...readFileSync(file, 'utf8').matchAll(IMPORT)].flatMap((match) => {
        const target = resolveImport(root, file, match[1] ?? match[2] ?? match[3], resolved)
        return target && /\.tsx?$/.test(target) && !/\.(?:test|stories)\.tsx?$/.test(target) ? [target] : []
      })
      imports.set(file, found)
    }
    return found
  }
  const served = new Map<string, string[]>()
  const include = (start: string[], route: string): void => {
    const seen = new Set(start)
    const queue = [...start]
    while (queue.length) {
      const file = queue.pop()!
      const name = posix(path.relative(root, file))
      served.set(name, [...(served.get(name) ?? []), route])
      for (const next of importsOf(file)) {
        if (seen.has(next)) continue
        seen.add(next)
        queue.push(next)
      }
    }
  }
  for (const page of servedPages(root)) include([path.join(root, page.file)], page.route)
  include([path.join(root, 'app', 'layout.tsx'), ...pageWithLayouts(root, path.join(root, PAGES, 'dashboard', 'page.tsx')).slice(1)].filter(isFile), 'layout')
  return served
}

/** The served files that draw a screen: components, pages, the hooks and contexts under them and the components kept in `lib`, without the primitives everything is built from. */
export function servedScreens(root: string): string[] {
  return [...servedFiles(root).keys()]
    .filter((file) => /^(?:app|components|contexts|hooks|lib\/hooks)\/|^lib\/.*\.tsx$/.test(file) && !/^(?:components\/ui|app\/api)\//.test(file))
    .sort()
}
