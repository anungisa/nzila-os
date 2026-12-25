import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { RepresentationProtocolConsole } from '@/components/admin/representation-protocol-console'
import { PageHeading } from '@/components/dashboard/page-heading'
import { hasMinRole, requireUser } from '@/lib/api-auth-guard'

export const dynamic = 'force-dynamic'
type Props = { params: Promise<{ locale: string }> }
const WORDS = {
  en: { eyebrow: 'Administration', title: 'Representation protocol', description: 'Who represents members and what stewards may do. A second administrator approves each version.' },
  fr: { eyebrow: 'Administration', title: 'Protocole de représentation', description: 'Qui représente les membres et ce que peuvent faire les délégués. Un second administrateur approuve chaque version.' },
}
const words = (locale: string) => WORDS[locale.startsWith('fr') ? 'fr' : 'en']

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params
  return locale.startsWith('fr')
    ? { title: 'Protocole de représentation', description: 'Qui représente les membres et ce que peuvent faire les délégués. Un second administrateur approuve chaque version.' }
    : { title: 'Representation protocol', description: 'Who represents members and what stewards may do. A second administrator approves each version.' }
}

export default async function RepresentationProtocolPage({ params }: Props) {
  const { locale } = await params
  let user: Awaited<ReturnType<typeof requireUser>>
  try {
    user = await requireUser()
  } catch {
    redirect('/login')
  }
  if (!user.organizationId || !(await hasMinRole('admin'))) redirect(`/${locale}/dashboard`)
  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      <PageHeading {...words(locale)} />
      <RepresentationProtocolConsole key={`${user.organizationId}:${user.userId}`} userId={user.userId} />
    </div>
  )
}
