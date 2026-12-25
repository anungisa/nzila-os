/**
 * Gives every page a person can be shown one title, in the language of the page, that no other page has.
 *
 * A finding is a page without a title of its own (NO_TITLE), a title that is the same words in every language because the source holds them once (ONE_LANGUAGE), a title that already
 * names the product, which `app/layout.tsx` then adds a second time (DOUBLED_SUFFIX), or a title two pages share in one language (SHARED_TITLE). A title read from data cannot be
 * compared: it is accepted by name in ACCEPTED, with where it comes from. A page that only redirects, or that re-exports another page, has none of its own to give. Read-only.
 *
 * CLIENT_TITLE is read over every page and layout, shown or not: Next.js refuses to build one that is marked "use client" and exports a title, and only the production build says so.
 *
 * Usage (from apps/union-eyes): npx tsx scripts/runtime/page-title-census.ts [--strict] [--list]
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { onlyRedirects, readTitle, TITLE_LOCALES, type Lookup, type PageTitle, type TitleLocale } from '../lib/frontend-census/page-titles'
import { pageWithLayouts, servedPages, type ServedPage } from '../lib/frontend-census/served-files'
import { APP_ROOT } from './frontend-api-census'

export type TitleFindingKind = 'NO_TITLE' | 'ONE_LANGUAGE' | 'DOUBLED_SUFFIX' | 'SHARED_TITLE' | 'UNREAD_TITLE' | 'CLIENT_TITLE'

export interface TitleFinding {
  kind: TitleFindingKind
  file: string
  text: string
}

/** Titles that come from data, with where they come from and why they differ from one page and one language to the next. */
export const ACCEPTED: ReadonlyArray<{ file: string; expression: string; reason: string }> = [
  { file: 'app/[locale]/(marketing)/insights/[slug]/page.tsx', expression: '`${article.title} |', reason: 'the article in the language of the address (lib/insights-parser.ts); each article has its own title' },
  { file: 'app/[locale]/(marketing)/insights/category/[slug]/page.tsx', expression: '`${getCategoryLabel(category.name, locale)} |', reason: 'the name of the category, translated in the page' },
  { file: 'app/[locale]/(marketing)/whitepapers/[slug]/page.tsx', expression: 'entryCopy.title', reason: 'the white paper in the language of the address (getWhitepaperLocaleContent)' },
  { file: 'app/[locale]/continuity-crisis/page.tsx', expression: '`${article.title} |', reason: 'one article at a short address, in the language of the address' },
  { file: 'app/[locale]/dashboard/executive/page.tsx', expression: 'getTodayCopy(locale).title', reason: 'the title of the page in lib/executive/today.ts, which has both languages' },
]

const PRODUCT = /UnionEyes|Union Eyes/

export function catalogLookup(root: string): Lookup {
  const read = (name: string): Record<string, unknown> => JSON.parse(readFileSync(path.join(root, 'messages', `${name}.json`), 'utf8'))
  const catalogs: Record<TitleLocale, Array<Record<string, unknown>>> = { 'en-CA': [read('en-CA'), read('en')], 'fr-CA': [read('fr-CA'), read('fr')] }
  return (locale, key) => {
    for (const catalog of catalogs[locale]) {
      const value = key.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined), catalog)
      if (typeof value === 'string') return value
    }
    return null
  }
}

function sourceOf(root: string, page: ServedPage): { file: string; own: boolean } {
  const [file, ...layouts] = pageWithLayouts(root, path.join(root, page.file))
  const top = path.join(root, 'app', '[locale]', 'layout.tsx')
  // An e-mailed link's page stands outside the locale tree; its layout is the one beside it.
  const above = page.file.startsWith('app/[locale]/') ? layouts.filter((layout) => layout !== top) : [path.join(path.dirname(file), 'layout.tsx')]
  for (const candidate of [file, ...above]) {
    if (existsSync(candidate) && /export (?:const metadata|(?:async )?function generateMetadata|const generateMetadata)|export \{[^}]*[mM]etadata/.test(readFileSync(candidate, 'utf8'))) return { file: candidate, own: candidate === file }
  }
  return { file, own: true }
}

export interface TitledPage extends ServedPage {
  titles: Partial<Record<TitleLocale, PageTitle>>
}

export function readTitles(root: string = APP_ROOT, pages: ServedPage[] = servedPages(root), lookup: Lookup = catalogLookup(root)): TitledPage[] {
  return pages.flatMap((page) => {
    const source = readFileSync(path.join(root, page.file), 'utf8')
    if (onlyRedirects(page.file, source)) return []
    const from = sourceOf(root, page).file
    const titles: TitledPage['titles'] = {}
    for (const locale of TITLE_LOCALES) {
      const title = readTitle(from, readFileSync(from, 'utf8'), locale, lookup)
      if (title && 'from' in title) return []
      if (title) titles[locale] = title
    }
    return [{ ...page, titles }]
  })
}

export function findTitleProblems(pages: readonly TitledPage[], accepted: ReadonlyArray<{ file: string; expression: string }> = ACCEPTED): TitleFinding[] {
  const findings: TitleFinding[] = []
  const taken = new Map<string, string[]>()
  for (const { file, route, titles } of pages) {
    const [en, fr] = TITLE_LOCALES.map((locale) => titles[locale])
    if (!en || !fr) {
      findings.push({ kind: 'NO_TITLE', file, text: route })
      continue
    }
    if (en.value === null || fr.value === null) {
      if (PRODUCT.test(en.expression)) findings.push({ kind: 'DOUBLED_SUFFIX', file, text: en.expression })
      if (!accepted.some((entry) => entry.file === file && en.expression.startsWith(entry.expression))) findings.push({ kind: 'UNREAD_TITLE', file, text: en.expression })
      continue
    }
    // An e-mailed link's page has no locale and says both languages at once.
    if (!fr.localized && !(en.value.includes(' / ') && !file.startsWith('app/[locale]/'))) findings.push({ kind: 'ONE_LANGUAGE', file, text: en.value })
    if ([en, fr].some((title) => !title.absolute && PRODUCT.test(title.value ?? ''))) findings.push({ kind: 'DOUBLED_SUFFIX', file, text: `${en.value} / ${fr.value}` })
    for (const [locale, title] of [['en-CA', en], ['fr-CA', fr]] as const) {
      const key = `${locale} ${(title.value ?? '').trim().toLowerCase()}`
      taken.set(key, [...(taken.get(key) ?? []), file])
    }
  }
  for (const [key, files] of taken) {
    if (files.length > 1) findings.push({ kind: 'SHARED_TITLE', file: files[0], text: `${key}: ${files.slice(1).join(', ')}` })
  }
  return findings
}

/** True for a module marked "use client" that exports page metadata. */
export function clientTitle(source: string): boolean {
  const file = ts.createSourceFile('page.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const [first] = file.statements
  if (!first || !ts.isExpressionStatement(first) || !ts.isStringLiteral(first.expression) || first.expression.text !== 'use client') return false
  const names = new Set(['metadata', 'generateMetadata'])
  return file.statements.some((statement) => {
    if (ts.isExportDeclaration(statement)) return !!statement.exportClause && ts.isNamedExports(statement.exportClause) && statement.exportClause.elements.some((element) => names.has(element.name.text))
    if (!ts.canHaveModifiers(statement) || !ts.getModifiers(statement)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)) return false
    if (ts.isFunctionDeclaration(statement)) return names.has(statement.name?.text ?? '')
    return ts.isVariableStatement(statement) && statement.declarationList.declarations.some((declaration) => ts.isIdentifier(declaration.name) && names.has(declaration.name.text))
  })
}

export function clientTitles(root: string = APP_ROOT): TitleFinding[] {
  return readdirSync(path.join(root, 'app'), { recursive: true, encoding: 'utf8' })
    .filter((file) => /(?:^|\/)(?:page|layout)\.tsx$/.test(file))
    .map((file) => `app/${file}`)
    .filter((file) => clientTitle(readFileSync(path.join(root, file), 'utf8')))
    .map((file) => ({ kind: 'CLIENT_TITLE', file, text: 'move the client part to its own file' }))
}

export function staleAcceptances(pages: readonly TitledPage[]): string[] {
  return ACCEPTED.filter((entry) => !pages.some((page) => page.file === entry.file && page.titles['en-CA']?.value === null && page.titles['en-CA'].expression.startsWith(entry.expression))).map((entry) => entry.file)
}

function main(): void {
  const pages = readTitles()
  const findings = [...findTitleProblems(pages), ...clientTitles()]
  const stale = staleAcceptances(pages)
  if (process.argv.includes('--list')) for (const page of pages) console.log(`${page.route}\t${page.titles['en-CA']?.value ?? '?'}\t${page.titles['fr-CA']?.value ?? '?'}`)
  console.log(`${pages.length} served pages read; ${findings.length} findings; ${ACCEPTED.length} titles read from data`)
  for (const finding of findings) console.log(`  ${finding.kind.padEnd(15)} ${finding.file}  ${finding.text}`)
  for (const entry of stale) console.log(`  STALE           ${entry}`)
  if (process.argv.includes('--strict') && findings.length + stale.length > 0) process.exitCode = 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) main()
