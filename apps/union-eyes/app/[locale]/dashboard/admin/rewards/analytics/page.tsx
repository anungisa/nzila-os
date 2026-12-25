export const dynamic = 'force-dynamic'

import { RewardsUnavailablePage } from '@/lib/rewards/unavailable-page'
import { titled } from '@/lib/page-title'

export const generateMetadata = titled('rewardsAnalytics')

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  return RewardsUnavailablePage({ params, administrator: true })
}
