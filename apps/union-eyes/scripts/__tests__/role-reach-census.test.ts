/**
 * The role-reach census: a page a role may open has a way to it, and no page offers a role a link it would be sent away from.
 *
 * Found by it: an administrator offered the negotiation pages the dashboard refuses them, a back link to a case list the reader cannot open, a conversion button to a page no role may
 * open, and officers who may answer member conversations with nothing leading to them.
 */
import { describe, expect, it } from 'vitest'
import { ADMINISTRATION_PAGES, PERSONAL_PAGES, mayOpenPage, pagesFor } from '@/lib/dashboard/page-directory'
import { linksIn, onlyForwards } from '../lib/nav-census/role-reach'
import { REACHED_PAGES } from '../../e2e/accessibility/pages'
import { UE_TEST_USERS } from '../../tests/fixtures/test-users'
import { runCensus } from '../runtime/role-reach-census'
import { CONDITIONAL, UNLINKED } from '../runtime/role-reach-records'

const links = (body: string) => linksIn('x.tsx', body).map(({ path, gates }) => ({ path, gates }))

describe('reading the links a module draws', () => {
  it('reads literals, templates with a locale, and router calls', () => {
    expect(links('const a = <a href="/dashboard/claims">x</a>')).toEqual([{ path: '/dashboard/claims', gates: [] }])
    expect(links('const a = <Link href={`/${locale}/dashboard/claims?tab=a`}>x</Link>')).toEqual([{ path: '/dashboard/claims', gates: [] }])
    expect(links('router.push(`/${locale}/dashboard/claims/${id}`)')).toEqual([{ path: '/dashboard/claims/\u0001', gates: [] }])
  })

  it('does not read a comparison, a redirect or another application path', () => {
    expect(links(`if (pathname === '/dashboard/claims') x()`)).toEqual([])
    expect(links(`redirect('/dashboard/claims')`)).toEqual([])
    expect(links(`fetch('/api/dashboard/claims')`)).toEqual([])
  })

  it('knows what a gate asks: the wrapping element, a condition, a choice between two', () => {
    expect(links('const a = <MayOpen page="/dashboard/members"><a href="/dashboard/members">x</a></MayOpen>')).toEqual([{ path: '/dashboard/members', gates: ['/dashboard/members'] }])
    expect(links(`const a = mayOpen('/dashboard/members') && <a href="/dashboard/members">x</a>`)).toEqual([{ path: '/dashboard/members', gates: ['/dashboard/members'] }])
    expect(links('const a = mayOpen(path) ? <a href="/dashboard/members">x</a> : <span>x</span>')).toEqual([{ path: '/dashboard/members', gates: ['/dashboard/members'] }])
  })

  it('does not take a gate for one page as a gate for another', () => {
    expect(links('const a = <MayOpen page="/dashboard/members"><a href="/dashboard/claims">x</a></MayOpen>')).toEqual([{ path: '/dashboard/claims', gates: ['/dashboard/members'] }])
  })

  it('reads a relative link as written: it names no page of its own', () => {
    expect(links('const a = <Link href="../organizational-memory">x</Link>')).toEqual([{ path: '../organizational-memory', gates: [] }])
    expect(links('router.push("../members")')).toEqual([{ path: '../members', gates: [] }])
    expect(links('const a = <Link href="?tab=a">x</Link>; const b = "../lib/x"')).toEqual([])
  })

  it('tells a page that only forwards from one that draws', () => {
    expect(onlyForwards('page.tsx', `export default function P() { redirect('/dashboard') }`)).toBe(true)
    expect(onlyForwards('page.tsx', `export default function P() { if (!x) redirect('/dashboard'); return <main /> }`)).toBe(false)
  })
})

describe('the application', () => {
  it('leads every role to every page it may open, and offers it nothing it may not', () => {
    const report = runCensus()
    expect(report.findings).toEqual([])
    expect(report.reached).toBeGreaterThan(900)
  })

  it('is checked for accessibility on every page a click reaches, as someone it admits', () => {
    const { reachedBy } = runCensus()
    expect(REACHED_PAGES.map(({ route }) => route).sort()).toEqual(Object.keys(reachedBy).sort())
    for (const { route, user, role } of REACHED_PAGES) expect(reachedBy[route], `${route} as ${user}`).toContain(role ?? UE_TEST_USERS[user].role)
  })

  it('records a reason for every exception', () => {
    for (const { reason } of UNLINKED) expect(reason.length).toBeGreaterThan(30)
    for (const { condition } of CONDITIONAL) expect(condition.length).toBeGreaterThan(30)
  })
})

describe('the page directory', () => {
  const hrefs = (role: string) => [...pagesFor(PERSONAL_PAGES, role, false), ...pagesFor(ADMINISTRATION_PAGES, role, false)].map((page) => page.href)

  it('gives a member their own records and no administration', () => {
    expect(hrefs('member')).toEqual(['/dashboard/notifications', '/dashboard/matters', '/dashboard/voting', '/dashboard/health-safety/incidents/new', '/dashboard/settings/representation'])
  })

  it('gives an officer the member conversations they may be assigned', () => {
    expect(hrefs('officer')).toContain('/dashboard/messages/staff')
    expect(hrefs('steward')).not.toContain('/dashboard/messages/staff')
    expect(mayOpenPage('steward', '/dashboard/messages/staff', false)).toBe(true)
  })

  it('gives the organization administrator its administration pages and none of the platform operator’s', () => {
    expect(hrefs('admin')).toEqual(expect.arrayContaining(['/dashboard/settings', '/dashboard/settings/data-sharing', '/dashboard/operations/controls', '/dashboard/bargaining',
      '/dashboard/admin/migrations', '/dashboard/admin/duplicates', '/dashboard/admin/ai-usage', '/dashboard/correspondence']))
    for (const platform of ['/dashboard/admin', '/dashboard/admin/pilots', '/dashboard/admin/governance']) expect(hrefs('admin')).not.toContain(platform)
    expect(hrefs('platform_lead')).toEqual(expect.arrayContaining(['/dashboard/admin', '/dashboard/admin/pilots']))
    // Its data refuses every role that can open the page, so no list offers it.
    expect(hrefs('platform_lead')).not.toContain('/dashboard/admin/governance')
  })

  it('offers nothing without a role', () => {
    for (const role of [undefined, null, '']) expect(mayOpenPage(role, '/dashboard/matters', false)).toBe(false)
  })

  it('says each page in both languages', () => {
    for (const page of [...PERSONAL_PAGES, ...ADMINISTRATION_PAGES]) for (const words of [page.title, page.description]) {
      expect(words[0]).not.toBe('')
      expect(words[1]).not.toBe('')
      expect(words[0]).not.toBe(words[1])
    }
  })
})
