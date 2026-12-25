import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getLocale } from 'next-intl/server'
import { PageHeading } from '@/components/dashboard/page-heading'
import { GovernedMatterConsole } from '@/components/governed-matters/matter-console'
import { hasMinRole, requireUser } from '@/lib/api-auth-guard'

export const dynamic = 'force-dynamic'

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params
  return locale.startsWith('fr')
    ? { title: 'Dossiers régis', description: 'Dossiers confidentiels distincts des griefs : discipline, différends, libérations, avis, renvois et services aux membres.' }
    : { title: 'Governed matters', description: 'Confidential governed matters kept apart from grievances: discipline, disputes, releases, notices, referrals and member services.' }
}

/**
 * Every account may be a party to a governed matter: the member a discipline or an accommodation concerns, the member asking for release from duty, a
 * steward handling one. The page therefore stands outside the governance area, which begins at steward. It decides nothing: every read and write is
 * decided by /api/governed-matters/**, its storage guards and the kernel. `mayHandle` only chooses which matters the opening form offers.
 */
export default async function GovernedMattersPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  let user: Awaited<ReturnType<typeof requireUser>>
  try {
    user = await requireUser()
  } catch {
    redirect('/login')
  }
  if (!user.organizationId) redirect(`/${locale}/dashboard`)
  const mayHandle = await hasMinRole('steward')
  const french = (await getLocale()) === 'fr-CA'
  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      <PageHeading
        eyebrow={mayHandle ? (french ? 'Gouvernance' : 'Governance') : (french ? 'Mon compte' : 'My account')}
        title={french ? 'Dossiers régis' : 'Governed matters'}
        description={french
          ? 'Dossiers confidentiels distincts des griefs. Seules les parties d’un dossier le voient; chaque décision exige le pouvoir adopté par l’organisation et le mandat de la personne qui décide.'
          : 'Confidential matters kept apart from grievances. Only a matter’s parties see it; every decision needs the authority the organization adopted and the decider’s own mandate.'}
      />
      <GovernedMatterConsole key={`${user.organizationId}:${user.userId}`} organizationId={user.organizationId} userId={user.userId} mayHandle={mayHandle} />
    </div>
  )
}
