/**
 * Page titles (UEQ-UX-01 C2, UEQ-UX-03 C1): each page a person can open has its own title, in the language of the page, and the product's name once.
 *
 * The first part pins how a title is read out of source and what is a finding. The second reads every served page of the application.
 */
import { describe, expect, it } from 'vitest'
import { onlyRedirects, readTitle, type Lookup, type PageTitle } from '../lib/frontend-census/page-titles'
import { ACCEPTED, findTitleProblems, readTitles, staleAcceptances, type TitledPage, clientTitle, clientTitles } from '../runtime/page-title-census'

const MESSAGES: Record<string, Record<string, string>> = {
  'en-CA': { 'claims.metaTitle': 'Cases', 'pageTitles.claimNew.title': 'Create a case' },
  'fr-CA': { 'claims.metaTitle': 'Dossiers', 'pageTitles.claimNew.title': 'Créer un dossier' },
}
const lookup: Lookup = (locale, key) => MESSAGES[locale][key] ?? null
const both = (source: string) => (['en-CA', 'fr-CA'] as const).map((locale) => (readTitle('page.tsx', source, locale, lookup) as PageTitle | null)?.value)

describe('reading a title out of source', () => {
  it('reads a message, with the namespace given either way', () => {
    expect(both(`export async function generateMetadata({ params }) { const { locale } = await params; const t = await getTranslations({ locale, namespace: 'claims' }); return { title: t('metaTitle') } }`)).toEqual(['Cases', 'Dossiers'])
    expect(both(`export async function generateMetadata() { const t = await getTranslations('claims'); return { title: \`\${t('metaTitle')} | Work\` } }`)).toEqual(['Cases | Work', 'Dossiers | Work'])
    expect(both(`export const generateMetadata = titled('claimNew')`)).toEqual(['Create a case', 'Créer un dossier'])
  })

  it('takes the side of a choice that the locale takes, in an expression, a branch or a table', () => {
    expect(both(`export async function generateMetadata() { const isFr = locale === 'fr-CA'; return { title: isFr ? 'Aide' : 'Help' } }`)).toEqual(['Help', 'Aide'])
    expect(both(`export async function generateMetadata() { if (locale.startsWith('fr')) { return { title: 'Aide' } } return { title: 'Help' } }`)).toEqual(['Help', 'Aide'])
    expect(both(`const COPY = { 'en-CA': { title: 'Help' }, 'fr-CA': { title: 'Aide' } }; export async function generateMetadata() { const copy = COPY[locale] ?? COPY['en-CA']; return { title: copy.title } }`)).toEqual(['Help', 'Aide'])
  })

  it('reads the title of the page and not of a record that was not found, and says when a title comes from data', () => {
    expect(both(`export async function generateMetadata() { const article = find(); if (!article) { return { title: 'Not found' } } return { title: article.title } }`)).toEqual([null, null])
    expect(both(`export default function Page() { return <p /> }`)).toEqual([undefined, undefined])
  })

  it('knows a page that only sends the person on', () => {
    expect(onlyRedirects('page.tsx', `export default function Page() { redirect('/x') }`)).toBe(true)
    expect(onlyRedirects('page.tsx', `export default function Page() { if (!user) redirect('/x'); return <Console /> }`)).toBe(false)
  })
})

describe('what is wrong with a title', () => {
  const page = (route: string, en: string | null, fr: string | null, more: Partial<PageTitle> = {}): TitledPage => {
    const title = (value: string | null): PageTitle => ({ value, absolute: false, localized: true, expression: 'x', ...more })
    return { file: `app/[locale]${route}/page.tsx`, route, titles: { 'en-CA': title(en), 'fr-CA': title(fr) } }
  }
  const kinds = (...pages: TitledPage[]) => findTitleProblems(pages, []).map((finding) => finding.kind)

  it('finds none, one language, the product twice, and two pages with one title', () => {
    expect(kinds({ file: 'app/[locale]/a/page.tsx', route: '/a', titles: {} })).toEqual(['NO_TITLE'])
    expect(kinds(page('/a', 'Inbox', 'Inbox', { localized: false }))).toEqual(['ONE_LANGUAGE'])
    expect(kinds(page('/a', 'Inbox | UnionEyes', 'Boîte de réception | UnionEyes'))).toEqual(['DOUBLED_SUFFIX'])
    expect(kinds(page('/a', 'Inbox | UnionEyes', 'Boîte de réception | UnionEyes', { absolute: true }))).toEqual([])
    expect(kinds(page('/a', 'Login', 'Connexion'), page('/b', 'Sign in', 'Connexion'))).toEqual(['SHARED_TITLE'])
    expect(kinds(page('/a', null, null))).toEqual(['UNREAD_TITLE'])
    expect(kinds(page('/a', 'Inbox', 'Boîte de réception'), page('/b', 'Cases', 'Dossiers'))).toEqual([])
  })
})

describe('the served pages', () => {
  const pages = readTitles()

  it('reads them', () => {
    expect(pages.length).toBeGreaterThan(150)
  })

  it('finds a title of its own in both languages on each, with the product named once', () => {
    expect(findTitleProblems(pages).map((finding) => `${finding.kind} ${finding.file} ${finding.text}`)).toEqual([])
  })

  it('accepts a title from data only with where it comes from, and only while it is there', () => {
    expect(ACCEPTED.filter((entry) => entry.reason.length < 20)).toEqual([])
    expect(staleAcceptances(pages)).toEqual([])
  })
})

describe('a page marked "use client" that exports a title', () => {
  it('is found in every form, behind a comment or a byte-order mark too', () => {
    for (const title of ['export const metadata = {}', "export const generateMetadata = titled('x')", 'export async function generateMetadata() {}', "export { generateMetadata } from './y'"]) {
      expect(clientTitle(`"use client";\n${title}`), title).toBe(true)
      expect(clientTitle(`\ufeff/** A page */\n'use client'\nimport x from 'x'\n${title}`), title).toBe(true)
      expect(clientTitle(title), title).toBe(false)
    }
    expect(clientTitle("'use client'\nconst metadata = {}\nexport default function Page() { return metadata }")).toBe(false)
  })

  it('exists nowhere in the application: the production build would refuse it', () => {
    expect(clientTitles()).toEqual([])
  })
})
