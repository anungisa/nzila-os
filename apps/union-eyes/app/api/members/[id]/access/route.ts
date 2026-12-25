/**
 * GET /api/members/[id]/access — whether this member can still enter the organization
 * POST /api/members/[id]/access — end that access, or restore it
 */
import { ApiError, withApi } from '@/lib/api/framework'
import { changeMemberAccess, memberAccessCommand, readMemberAccess } from '@/lib/members/member-access'
import { lifecycleApiError } from '@/lib/membership/lifecycle/api'

export const dynamic = 'force-dynamic'

export const GET = withApi(
  { auth: { required: true, minRole: 'admin' }, openapi: { tags: ['Members'], summary: 'Read whether a member can still enter the organization' } },
  async ({ userId, organizationId, params }) => {
    if (!userId || !organizationId) throw ApiError.forbidden('Organization context required')
    try {
      return await readMemberAccess({ userId, organizationId }, params.id)
    } catch (error) {
      return lifecycleApiError(error)
    }
  },
)

export const POST = withApi(
  { auth: { required: true, minRole: 'admin' }, body: memberAccessCommand, openapi: { tags: ['Members'], summary: 'End or restore a member’s access to the organization' } },
  async ({ userId, organizationId, params, body }) => {
    if (!userId || !organizationId) throw ApiError.forbidden('Organization context required')
    try {
      return await changeMemberAccess({ userId, organizationId }, params.id, body)
    } catch (error) {
      return lifecycleApiError(error)
    }
  },
)
