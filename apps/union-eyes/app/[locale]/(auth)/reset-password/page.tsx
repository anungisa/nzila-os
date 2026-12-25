import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import AuthPageLayout from '@/components/auth/auth-page-layout'
import { ResetPasswordForm } from '@/components/auth/reset-password-form'

export const dynamic = 'force-dynamic'
type Props = { params: Promise<{ locale: string }> }
export async function generateMetadata({params}:Props):Promise<Metadata> {
  const {locale}=await params, t=await getTranslations({locale,namespace:'passwordRecovery'})
  return {title:t('resetMetaTitle'),description:t('resetMetaDescription')}
}
export default async function ResetPasswordPage({params}:Props) {
  const {locale}=await params, t=await getTranslations({locale,namespace:'passwordRecovery'})
  return <AuthPageLayout appName={t('appName')} tagline={t('tagline')} subtitle={t('resetSubtitle')}><ResetPasswordForm /></AuthPageLayout>
}
