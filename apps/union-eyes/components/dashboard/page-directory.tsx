'use client'

import Link from 'next/link'
import { useLocale } from 'next-intl'
import { usePilotMode } from '@/contexts/pilot-mode-context'
import { ADMINISTRATION_PAGES, PERSONAL_PAGES, pagesFor } from '@/lib/dashboard/page-directory'
import { useDashboardRole } from './dashboard-role'

const DIRECTORIES = {
  personal: { pages: PERSONAL_PAGES, title: ['Your pages', 'Vos pages'] },
  administration: { pages: ADMINISTRATION_PAGES, title: ['Administration', 'Administration'] },
} as const

/** The pages the viewer may open that no menu lists (lib/dashboard/page-directory.ts). Nothing is drawn when there is none. */
export function PageDirectory({ kind, className }: { kind: keyof typeof DIRECTORIES; className?: string }) {
  const locale = useLocale()
  const french = locale.startsWith('fr') ? 1 : 0
  const role = useDashboardRole()
  const { isPilotMode } = usePilotMode()
  const pages = pagesFor(DIRECTORIES[kind].pages, role, isPilotMode)
  if (pages.length === 0) return null
  const headingId = `page-directory-${kind}`
  return (
    <section aria-labelledby={headingId} className={className} data-testid={headingId}>
      <h2 id={headingId} className="mb-3 text-lg font-semibold text-gray-900">{DIRECTORIES[kind].title[french]}</h2>
      <ul className="grid gap-2 sm:grid-cols-2">
        {pages.map((page) => (
          <li key={page.href}>
            <Link href={`/${locale}${page.href}`} className="block h-full rounded-lg border border-gray-200 p-4 transition-colors hover:bg-gray-50">
              <span className="block text-sm font-medium text-gray-900">{page.title[french]}</span>
              <span className="block text-sm text-gray-600">{page.description[french]}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
