import { withCanonicalApiContext } from '@/lib/auth/canonical-context'
import { getCaseActor } from '@/lib/cases/case-authorization'
import { TenantExitPanel } from '@/components/tenant-exit/tenant-exit-panel'
import { ProgrammeReviewPanel } from '@/components/tenant-exit/programme-review-panel'
import { hasMinRole } from '@/lib/api-auth-guard'
import { titled } from '@/lib/page-title'

export const generateMetadata = titled('tenantExit')
export const dynamic = 'force-dynamic'
async function tenantExitPageInCanonicalScope({ params }: { params: Promise<{ locale: string }> }) {
  const actor = await getCaseActor(),
    { locale } = await params
  const identity = { organizationId: actor.organizationId, userId: actor.userId }
  const language = locale.startsWith('fr') ? 'fr' : 'en'
  const canReviewProgramme = await hasMinRole('admin')
  return (
    <div className="space-y-4">
      <TenantExitPanel identity={identity} locale={language} />
      {canReviewProgramme && <ProgrammeReviewPanel identity={identity} locale={language} />}
    </div>
  )
}

export default function TenantExitPage(...args: Parameters<typeof tenantExitPageInCanonicalScope>) {
  return withCanonicalApiContext(() => tenantExitPageInCanonicalScope(...args))
}
