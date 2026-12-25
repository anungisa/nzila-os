import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import { z } from 'zod'
import { PageHeading } from '@/components/dashboard/page-heading'
import { IncidentRecord } from '@/components/health-safety/incident-record'
import { requireUser } from '@/lib/api-auth-guard'
import { isCaseHandlerRole } from '@/lib/cases/case-role-access'

export const dynamic = 'force-dynamic'
type Props = { params: Promise<{ locale: string; id: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params
  return locale.startsWith('fr')
    ? { title: 'Incident de santé et sécurité', description: 'Consulter, corriger et fermer un incident lié à un dossier que vous traitez.' }
    : { title: 'Health and safety incident', description: 'Read, correct and close an incident linked to a case you handle.' }
}

/** Offered to people who handle cases. Whether this one may read the incident is decided by the database, from the case it is linked to. */
export default async function IncidentPage({ params }: Props) {
  const { locale, id } = await params
  let user: Awaited<ReturnType<typeof requireUser>>
  try {
    user = await requireUser()
  } catch {
    redirect('/login')
  }
  if (!user.organizationId || !user.roles.some(isCaseHandlerRole)) redirect(`/${locale}/dashboard`)
  if (!z.guid().safeParse(id).success) notFound()
  const french = locale.startsWith('fr')
  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      <PageHeading
        eyebrow={french ? 'Santé et sécurité' : 'Health and safety'}
        title={french ? 'Incident' : 'Incident'}
        description={french ? 'Seules les personnes qui traitent le dossier lié peuvent consulter cette fiche.' : 'Only the people who handle the linked case can read this record.'}
      />
      <IncidentRecord key={`${user.organizationId}:${id}`} incidentId={id} organizationId={user.organizationId} />
    </div>
  )
}
