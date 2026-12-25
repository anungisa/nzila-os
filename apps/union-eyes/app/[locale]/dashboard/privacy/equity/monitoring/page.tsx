import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { PageHeading } from '@/components/dashboard/page-heading'
import { EquityMonitoring } from '@/components/equity/equity-monitoring'
import { hasMinRole, requireUser } from '@/lib/api-auth-guard'

export const dynamic = 'force-dynamic'

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params
  return locale.startsWith('fr')
    ? { title: 'Totaux sur l’équité', description: 'Totaux de ce que les membres ont choisi de déclarer, et autorisations de les lire.' }
    : { title: 'Equity totals', description: 'Totals of what members chose to share, and who may read them.' }
}

/** Officers hold the page; a live grant opens the totals and a mandate opens the grants, both decided by the routes. */
export default async function EquityMonitoringPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  let user: Awaited<ReturnType<typeof requireUser>>
  try {
    user = await requireUser()
  } catch {
    redirect('/login')
  }
  if (!user.organizationId) redirect(`/${locale}/dashboard`)
  if (!(await hasMinRole('officer'))) redirect(`/${locale}/dashboard/privacy/equity`)
  const administers = await hasMinRole('admin')
  const french = locale.startsWith('fr')
  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      <PageHeading
        eyebrow={french ? 'Gouvernance' : 'Governance'}
        title={french ? 'Totaux sur l’équité' : 'Equity totals'}
        description={french ? 'Totaux de ce que les membres ont choisi de déclarer. Aucune réponse individuelle n’est accessible ici.' : 'Totals of what members chose to share. No one’s own answers can be reached here.'}
      />
      <EquityMonitoring key={`${user.organizationId}:${user.userId}`} organizationId={user.organizationId} administers={administers} />
    </div>
  )
}
