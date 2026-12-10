/**
 * GET  /api/admin/operations/incidents/[id]/notices   the notices of a privacy incident, their states and whether it may close
 * POST /api/admin/operations/incidents/[id]/notices   prepare a notice (recipient kind, approved scope, content kept as a digest)
 *
 * Only for a privacy incident whose review decided that notification is required. Approval, delivery evidence, failure and
 * acknowledgement are …/notices/[noticeId]. Internal workflow and evidence only: nothing is sent from here.
 */
import { withApi, ApiError } from '@/lib/api/framework'
import { withRLSContext } from '@/lib/db/with-rls-context'
import { assertOperationalRequestOrganization, operationalApiError } from '@/lib/operations/control-api'
import { listPrivacyNotices, prepareNoticeInput, preparePrivacyNotice } from '@/lib/operations/privacy-notices'
import { z } from 'zod'

export const dynamic = 'force-dynamic'

const incidentId = (params: Record<string, string | undefined>) => {
  const id = z.guid().safeParse(params.id)
  if (!id.success) throw ApiError.badRequest('A canonical incident identifier is required')
  return id.data
}

export const GET = withApi(
  { auth: { required: true, minRole: 'president' }, openapi: { tags: ['Operations', 'Privacy'], summary: 'Privacy incident notices' } },
  async ({ request, userId, organizationId, params }) => {
    assertOperationalRequestOrganization(request, organizationId)
    const id = incidentId(params)
    return withRLSContext({ organizationId: organizationId! }, (tx) => listPrivacyNotices(tx, { userId: userId!, organizationId: organizationId! }, id)).catch(operationalApiError)
  },
)

export const POST = withApi(
  {
    auth: { required: true, minRole: 'president' },
    body: prepareNoticeInput,
    successStatus: 201,
    openapi: { tags: ['Operations', 'Privacy'], summary: 'Prepare a privacy incident notice' },
  },
  async ({ request, userId, organizationId, body, params }) => {
    assertOperationalRequestOrganization(request, organizationId)
    const id = incidentId(params)
    return withRLSContext({ organizationId: organizationId! }, (tx) => preparePrivacyNotice(tx, { userId: userId!, organizationId: organizationId! }, id, body)).catch(operationalApiError)
  },
)
