import { withApi, ApiError } from '@/lib/api/framework'
import { withRLSContext } from '@/lib/db/with-rls-context'
import { assertOperationalRequestOrganization, operationalApiError } from '@/lib/operations/control-api'
import { readInformationInventory } from '@/lib/retention/information-inventory'
export const dynamic = 'force-dynamic'
export const GET = withApi({ auth: { required: true, minRole: 'admin' }, openapi: { tags: ['Privacy', 'Retention'], summary: 'Adopted institutional information and copy inventory' } },
  async ({ request, userId, organizationId }) => {
    if (!userId || !organizationId) throw ApiError.unauthorized()
    assertOperationalRequestOrganization(request, organizationId)
    return withRLSContext({ organizationId }, tx => readInformationInventory(tx, { userId, organizationId })).catch(operationalApiError)
  })
