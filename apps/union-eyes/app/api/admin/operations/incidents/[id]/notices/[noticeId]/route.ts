/**
 * POST /api/admin/operations/incidents/[id]/notices/[noticeId]   approve (another administrator than the preparer), record
 * delivery with evidence, record a failure, or record the recipient's acknowledgement. Each once; audited.
 */
import { withApi, ApiError } from '@/lib/api/framework'
import { withRLSContext } from '@/lib/db/with-rls-context'
import { assertOperationalRequestOrganization, operationalApiError } from '@/lib/operations/control-api'
import { changePrivacyNotice, noticeAction } from '@/lib/operations/privacy-notices'
import { z } from 'zod'

export const dynamic = 'force-dynamic'

export const POST = withApi(
  {
    auth: { required: true, minRole: 'president' },
    body: noticeAction,
    openapi: { tags: ['Operations', 'Privacy'], summary: 'Approve, deliver, fail or acknowledge a privacy incident notice' },
  },
  async ({ request, userId, organizationId, body, params }) => {
    assertOperationalRequestOrganization(request, organizationId)
    const id = z.guid().safeParse(params.id)
    const noticeId = z.guid().safeParse(params.noticeId)
    if (!id.success || !noticeId.success) throw ApiError.badRequest('Canonical incident and notice identifiers are required')
    return withRLSContext({ organizationId: organizationId! }, (tx) =>
      changePrivacyNotice(tx, { userId: userId!, organizationId: organizationId! }, id.data, noticeId.data, body)).catch(operationalApiError)
  },
)
