import { redirect } from 'next/navigation'

export const dynamic = 'force-dynamic'

/** Governed matters moved to /dashboard/matters, which every account may open; a link kept to the earlier address still arrives. */
export default async function GovernanceMattersPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params
  redirect(`/${locale}/dashboard/matters`)
}
