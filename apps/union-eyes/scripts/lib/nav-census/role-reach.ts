/**
 * What a role can reach by clicking, from the pages its menu, landing and sidebar give it.
 *
 * Links are read from every module a page imports (a component drawn only in some state still counts, so a link can be read for a role that never sees that state). A link inside
 * `<MayOpen page="…">`, or drawn on the condition `mayOpen(…)`, is followed only for a role `mayOpenPage` admits. Each page is judged as the application judges it: the dashboard's path policy,
 * then the guards in the page and in every layout above it.
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { relativeLinksAt } from '../frontend-census/page-links'
import { redirectingGuards, redirectsWithoutCaseHandlerRole } from './page-guards'

const DYNAMIC = '\u0001'
const LOCALE = '\u0002'
const LINK = /^(?:\/?[\u0001\u0002])?(\/dashboard(?:\/[^\s?#]*)?)(?:[?#].*)?$/
const HREF_TABLE_FILES = /\/lib\/(?:dashboard|executive\/executive-navigation|reality)\b/

export interface GatedLink {
  /** A dashboard path; or, where the module navigates to a relative address, that address as written. */
  path: string
  line: number
  /** The pages a wrapping `MayOpen` or `mayOpen(…)` asks about, when the link is drawn only for those who may open them. */
  gates: string[]
}

const textOf = (node: ts.Node): string | null => {
  if (ts.isStringLiteralLike(node)) return node.text
  if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map((span) => DYNAMIC + span.literal.text).join('')
  return null
}

const mayOpenCall = (node: ts.Expression, source: ts.SourceFile): string | null => {
  let found: string | null = null
  const visit = (child: ts.Node): void => {
    if (ts.isCallExpression(child) && ts.isIdentifier(child.expression) && /^mayOpen/.test(child.expression.text)) found = textOf(child.arguments[0] ?? child) ?? child.getText(source)
    ts.forEachChild(child, visit)
  }
  visit(node)
  return found
}

/** Every dashboard path a module names, with what stands between it and the viewer. Imports, comparisons and `page=` attributes are not links. */
export function linksIn(file: string, text: string): GatedLink[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const links: GatedLink[] = []
  const visit = (node: ts.Node, gates: string[]): void => {
    let inside = gates
    if (ts.isJsxElement(node) && node.openingElement.tagName.getText(source) === 'MayOpen') {
      const page = node.openingElement.attributes.properties.find((a): a is ts.JsxAttribute => ts.isJsxAttribute(a) && a.name.getText(source) === 'page')
      const value = page?.initializer && ts.isJsxExpression(page.initializer) ? page.initializer.expression : page?.initializer
      const named: string[] = []
      const collect = (child: ts.Node): void => { const t = textOf(child); if (t?.startsWith('/dashboard')) named.push(t); ts.forEachChild(child, collect) }
      if (value) collect(value)
      inside = [...gates, ...named]
      for (const child of node.children) visit(child, inside)
      return
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      const gate = mayOpenCall(node.left, source)
      visit(node.left, gates)
      visit(node.right, gate ? [...gates, gate] : gates)
      return
    }
    if (ts.isConditionalExpression(node)) {
      const gate = mayOpenCall(node.condition, source)
      visit(node.condition, gates)
      visit(node.whenTrue, gate ? [...gates, gate] : gates)
      visit(node.whenFalse, gates)
      return
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && /^(?:mayOpen|canAccessDashboardPath|revalidatePath|redirect|permanentRedirect)/.test(node.expression.text)) return
    if (ts.isBinaryExpression(node) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(node.operatorToken.kind)) return
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && ['startsWith', 'endsWith', 'includes', 'has', 'replace'].includes(node.expression.name.text)) {
      visit(node.expression.expression, gates)
      return
    }
    for (const relative of relativeLinksAt(node)) links.push({ path: relative, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, gates: inside })
    const named = textOf(node)
    const match = named === null ? null : LINK.exec(named.startsWith('/') || named.startsWith(DYNAMIC) || named.startsWith(LOCALE) ? named : '')
    if (match) {
      const target = match[1].replace(/\/+$/, '')
      // A gate that names this very page among several, or that is a variable, asks about the page the link goes to.
      const asks = inside.includes(target) || inside.some((gate) => !gate.startsWith('/dashboard')) ? [target] : inside
      links.push({ path: target, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, gates: asks })
    }
    ts.forEachChild(node, (child) => visit(child, inside))
  }
  visit(source, [])
  return links
}

/** A page that draws nothing and sends every caller on. */
export function onlyForwards(file: string, text: string): boolean {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let draws = false
  const visit = (node: ts.Node): void => { draws ||= ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node); ts.forEachChild(node, visit) }
  visit(source)
  return !draws && /\bredirect\(/.test(text)
}

export interface PageGuard {
  level: number
  requires: string
  /** The page admits only a role that handles cases. */
  handler: boolean
  /** The page admits only the member experience. */
  memberOnly: boolean
}

export interface DashboardPage {
  file: string
  route: string
  guard: PageGuard
  forwards: boolean
}

export function readGuard(root: string, pageFile: string, levelOf: (role: string) => number): PageGuard {
  const dashboard = path.join(root, 'app', '[locale]', 'dashboard')
  const files = [pageFile]
  for (let directory = path.dirname(pageFile); directory.length >= dashboard.length; directory = path.dirname(directory)) {
    const layout = path.join(directory, 'layout.tsx')
    if (existsSync(layout)) files.push(layout)
  }
  const guard: PageGuard = { level: 0, requires: '', handler: false, memberOnly: false }
  for (const file of files) {
    const text = readFileSync(file, 'utf8')
    const roles = [...redirectingGuards(text, file), ...[...text.matchAll(/requireDashboardAccess\(\s*['"](\w+)['"]/g)].map((m) => m[1])]
    for (const role of roles) if (levelOf(role) > guard.level) Object.assign(guard, { level: levelOf(role), requires: `${role} (${path.relative(root, file)})` })
    if (redirectsWithoutCaseHandlerRole(text, file)) guard.handler = true
    if (/await requireMemberPage\(/.test(text)) guard.memberOnly = true
  }
  return guard
}

/** The modules a page draws, itself included. The menus' own tables are not links on the page. */
export function modulesOf(root: string): (page: string) => ReadonlySet<string> {
  const direct = new Map<string, string[]>()
  const resolve = (from: string, specifier: string): string | null => {
    const base = specifier.startsWith('@/') ? path.join(root, specifier.slice(2)) : specifier.startsWith('.') ? path.resolve(path.dirname(from), specifier) : null
    if (!base) return null
    return [base, `${base}.tsx`, `${base}.ts`, `${base}/index.tsx`, `${base}/index.ts`].find((c) => /\.tsx?$/.test(c) && existsSync(c) && statSync(c).isFile()) ?? null
  }
  const importsOf = (file: string): string[] => {
    const known = direct.get(file)
    if (known) return known
    const found: string[] = []
    const pattern = /(?:import|export)\s+(?!type\b)[^'"`;]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]/g
    for (const match of readFileSync(file, 'utf8').matchAll(pattern)) {
      const target = resolve(file, match[1] ?? match[2] ?? match[3])
      if (target && !/\.test\./.test(target) && !HREF_TABLE_FILES.test(target) && !/\/db\//.test(target)) found.push(target)
    }
    direct.set(file, found)
    return found
  }
  return (page) => {
    const all = new Set([page])
    const queue = [page]
    while (queue.length) for (const next of importsOf(queue.pop()!)) if (!all.has(next)) { all.add(next); queue.push(next) }
    return all
  }
}

export const DYNAMIC_SEGMENT = DYNAMIC
