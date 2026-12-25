import { redirect } from 'next/navigation'
import { publicAuthEmailLanding } from '@/lib/auth-email-landing'

export const dynamic = 'force-dynamic'
export default async function Page({ params, searchParams }: {
  params: Promise<{ locale: string }>
  searchParams: Promise<{ token?: string | string[] }>
}) {
  const [{locale},{token}] = await Promise.all([params,searchParams])
  redirect(publicAuthEmailLanding('/magic-link/verify',locale,token))
}
