import { withApi, ApiError } from '@/lib/api/framework'
import { withRLSContext } from '@/lib/db/with-rls-context'
import { assertOperationalRequestOrganization, operationalApiError } from '@/lib/operations/control-api'
import { readRetentionExecutionPlan } from '@/lib/retention/retention-execution-plan'
export const dynamic = 'force-dynamic'
export const GET = withApi({ auth: { required: true, minRole: 'admin' }, openapi: { tags: ['Privacy', 'Retention'], summary: 'Read the adopted bounded retention execution plan' } },
  async ({ request, userId, organizationId }) => {
    if (!userId || !organizationId) throw ApiError.unauthorized()
    assertOperationalRequestOrganization(request, organizationId)
    return withRLSContext({ organizationId }, tx => readRetentionExecutionPlan(tx, { userId, organizationId })).catch(operationalApiError)
  })
