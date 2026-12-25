import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { ContactMessagesConsole } from '@/components/admin/contact-messages-console'
import { PageHeading } from '@/components/dashboard/page-heading'
import { hasMinRole, requireUser } from '@/lib/api-auth-guard'

export const dynamic = 'force-dynamic'
type Props = { params: Promise<{ locale: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params
  return locale.startsWith('fr')
    ? { title: 'Messages reçus du site public', description: 'Ce que les visiteurs ont écrit au moyen du formulaire de contact public.' }
    : { title: 'Contact messages', description: 'What visitors wrote through the public contact form.' }
}

/** Platform staff only; the API asks for the platform authority itself and records each reading. */
export default async function ContactMessagesPage({ params }: Props) {
  const { locale } = await params
  let user: Awaited<ReturnType<typeof requireUser>>
  try {
    user = await requireUser()
  } catch {
    redirect('/login')
  }
  if (!(await hasMinRole('platform_lead'))) redirect(`/${locale}/dashboard`)
  const heading = locale.startsWith('fr')
    ? { eyebrow: 'Plateforme', title: 'Messages reçus du site public', description: 'Ce que les visiteurs ont écrit au moyen du formulaire de contact public. Répondez par courriel; chaque consultation est consignée.' }
    : { eyebrow: 'Platform', title: 'Contact messages', description: 'What visitors wrote through the public contact form. Answer by email; each reading is recorded.' }
  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      <PageHeading {...heading} />
      <ContactMessagesConsole key={user.userId} />
    </div>
  )
}
