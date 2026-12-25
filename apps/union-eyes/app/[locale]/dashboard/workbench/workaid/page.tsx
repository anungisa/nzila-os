export const dynamic = 'force-dynamic'

import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { hasMinRole, requireUser } from '@/lib/api-auth-guard'
import { isCaseHandlerRole } from '@/lib/cases/case-role-access'
import { WorkAidJourney } from '@/components/workaid/workaid-journey'

type PageProps = { params: Promise<{ locale: string }> }

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params
  const t = await getTranslations({ locale, namespace: 'workAidPage' })
  return { title: t('staffMetaTitle'), description: t('metaDescription') }
}

export default async function StaffWorkAidPage() {
  let user: Awaited<ReturnType<typeof requireUser>>
  try {
    user = await requireUser()
  } catch {
    redirect('/login')
  }
  const hasAccess = await hasMinRole('steward')
  if (!hasAccess) redirect('/dashboard')
  // Referrals are made from the workbench by someone who handles cases; seniority on the platform is not that.
  const handlerRole = user.roles.find(isCaseHandlerRole)
  if (!handlerRole) redirect('/dashboard')
  return <WorkAidJourney audience="staff" />
}
