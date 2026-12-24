/**
 * GET /api/sage/workspaces/[workspaceId]/institutional
 * Operator overview of K1–K8 fictional institutional contracts.
 */
import { NextRequest, NextResponse } from 'next/server'
import { withOrgScope } from '@/lib/org-scope-guard'
import { getInstitutionalOverviewForScope } from '@/lib/sage/institutional-service'
import { institutionalErrorResponse } from '@/lib/sage/institutional-route'
import { sageNotFoundResponse } from '@/lib/sage/route-helpers'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ workspaceId: string }> },
) {
  const { workspaceId } = await context.params
  return withOrgScope(request, async (ctx) => {
    try {
      const data = await getInstitutionalOverviewForScope(ctx, workspaceId)
      if (!data) return sageNotFoundResponse()
      return NextResponse.json({ ok: true, data })
    } catch (error) {
      return institutionalErrorResponse(error)
    }
  })
}
