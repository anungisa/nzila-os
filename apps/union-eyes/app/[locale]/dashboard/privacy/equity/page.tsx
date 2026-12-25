import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { PageHeading } from '@/components/dashboard/page-heading'
import { MayOpen } from '@/components/dashboard/dashboard-role'
import { EquitySelfIdentification } from '@/components/equity/self-identification'
import { requireUser } from '@/lib/api-auth-guard'
import Link from 'next/link'

export const dynamic = 'force-dynamic'

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params
  return locale.startsWith('fr')
    ? { title: 'Mes renseignements sur l’équité', description: 'Déclarer volontairement votre identité, la consulter ou retirer votre accord.' }
    : { title: 'My equity information', description: 'Share how you identify if you wish, read what you shared, or withdraw it.' }
}

/** Every member's own choice. The routes return the caller's record alone, whatever the caller's role. */
export default async function EquityPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  let user: Awaited<ReturnType<typeof requireUser>>
  try {
    user = await requireUser()
  } catch {
    redirect('/login')
  }
  if (!user.organizationId) redirect(`/${locale}/dashboard`)
  const french = locale.startsWith('fr')
  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      <PageHeading
        eyebrow={french ? 'Vie privée' : 'Privacy'}
        title={french ? 'Mes renseignements sur l’équité' : 'My equity information'}
        description={french ? 'Vous décidez de ce que vous déclarez, et vous pouvez tout effacer en tout temps.' : 'You decide what to share, and you can erase all of it at any time.'}
      />
      <EquitySelfIdentification key={`${user.organizationId}:${user.userId}`} />
      <MayOpen page="/dashboard/privacy/equity/monitoring">
        <p className="text-sm"><Link className="inline-flex min-h-11 items-center underline" href={`/${locale}/dashboard/privacy/equity/monitoring`}>{french ? 'Totaux sur l’équité, pour les personnes autorisées' : 'Equity totals, for people with a grant'}</Link></p>
      </MayOpen>
    </div>
  )
}
