'use client'

import Link from 'next/link'
import { useLocale } from 'next-intl'

/** The way to the incident report form from where a person starts: their home, help, inbox or workbench. The form accepts any current member of the organization. */
export function ReportIncidentLink({ className = 'inline-flex min-h-11 items-center text-sm underline' }: { className?: string }) {
  const locale = useLocale()
  return (
    <Link href={`/${locale}/dashboard/health-safety/incidents/new`} className={className}>
      {locale.startsWith('fr') ? 'Signaler un incident de santé et sécurité' : 'Report a health and safety incident'}
    </Link>
  )
}
