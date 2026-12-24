import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getLocale } from 'next-intl/server'
import { PageHeading } from '@/components/dashboard/page-heading'
import { VotingAdministration } from '@/components/voting/voting-administration'
import { hasMinRole, requireUser } from '@/lib/api-auth-guard'

export const dynamic = 'force-dynamic'

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params
  return locale.startsWith('fr')
    ? { title: 'Préparer et consigner les votes', description: 'Règle de décision, liste électorale et résultat certifié d’un vote tenu sur papier ou par un fournisseur.' }
    : { title: 'Prepare and record votes', description: 'The decision rule, voter list and certified result of a vote held on paper or by a provider.' }
}

/** Officers prepare a vote and record what it decided. The voter list belongs to membership administrators; the routes decide each act. */
export default async function VotingAdministrationPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  let user: Awaited<ReturnType<typeof requireUser>>
  try {
    user = await requireUser()
  } catch {
    redirect('/login')
  }
  if (!user.organizationId) redirect(`/${locale}/dashboard`)
  if (!(await hasMinRole('officer'))) redirect(`/${locale}/dashboard/voting`)
  const french = (await getLocale()) === 'fr-CA'
  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      <PageHeading
        eyebrow={french ? 'Gouvernance' : 'Governance'}
        title={french ? 'Préparer et consigner les votes' : 'Prepare and record votes'}
        description={french
          ? 'Le vote électronique en direct n’est pas activé. Préparez ici un vote tenu sur papier ou par un fournisseur : sa règle, sa liste électorale, puis son résultat certifié.'
          : 'Live electronic voting is not activated. Prepare here a vote held on paper or by a provider: its rule, its voter list, then its certified result.'}
      />
      <VotingAdministration key={`${user.organizationId}:${user.userId}`} />
    </div>
  )
}
