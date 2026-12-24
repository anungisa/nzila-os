import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { TriageConsole } from '@/components/admin/triage-console'
import { PageHeading } from '@/components/dashboard/page-heading'
import { hasMinRole, requireUser } from '@/lib/api-auth-guard'

export const dynamic = 'force-dynamic'
type Props = { params: Promise<{ locale: string }> }
const WORDS = {
  en: { eyebrow: 'Administration', title: 'Triage coordinators', description: 'Who may see and assign the cases or conversations no one handles yet, and until when.' },
  fr: { eyebrow: 'Administration', title: 'Responsables du triage', description: 'Qui peut voir et attribuer les dossiers ou conversations sans responsable, et jusqu’à quand.' },
}
const words = (locale: string) => WORDS[locale.startsWith('fr') ? 'fr' : 'en']

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params
  return locale.startsWith('fr')
    ? { title: 'Responsables du triage', description: 'Qui peut voir et attribuer les dossiers ou conversations sans responsable, et jusqu’à quand.' }
    : { title: 'Triage coordinators', description: 'Who may see and assign the cases or conversations no one handles yet, and until when.' }
}

export default async function TriagePage({ params }: Props) {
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
      <TriageConsole key={`${user.organizationId}:${user.userId}`} organizationId={user.organizationId} today={new Date().toISOString()} />
    </div>
  )
}
