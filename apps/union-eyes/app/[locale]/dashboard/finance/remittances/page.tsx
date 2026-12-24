import { PrincipalFinancialAuthorityPanel } from '@/components/finance/principal-financial-authority-panel'
import { titled } from '@/lib/page-title'

export const generateMetadata = titled('financeRemittances')

export const dynamic = 'force-dynamic'

export default function UnionRemittancesPage() {
  return (
    <div>
      <PrincipalFinancialAuthorityPanel />
    </div>
  )
}
