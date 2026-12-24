import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { KnowledgeSourcesConsole } from '@/components/admin/knowledge-sources-console'
import { PageHeading } from '@/components/dashboard/page-heading'
import { hasMinRole, requireUser } from '@/lib/api-auth-guard'

export const dynamic = 'force-dynamic'
type Props = { params: Promise<{ locale: string }> }
const WORDS = {
  en: { eyebrow: 'Administration', title: 'Knowledge sources', description: 'The documents searches and AI assistance may use. Revoke one that should no longer be used.' },
  fr: { eyebrow: 'Administration', title: 'Sources documentaires', description: 'Les documents que peuvent utiliser les recherches et l’assistance par IA. Révoquez une source qui ne doit plus servir.' },
}
const words = (locale: string) => WORDS[locale.startsWith('fr') ? 'fr' : 'en']

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params
  return locale.startsWith('fr')
    ? { title: 'Sources documentaires', description: 'Les documents que peuvent utiliser les recherches et l’assistance par IA. Révoquez une source qui ne doit plus servir.' }
    : { title: 'Knowledge sources', description: 'The documents searches and AI assistance may use. Revoke one that should no longer be used.' }
}

export default async function KnowledgeSourcesPage({ params }: Props) {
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
      <KnowledgeSourcesConsole key={`${user.organizationId}:${user.userId}`} />
    </div>
  )
}
