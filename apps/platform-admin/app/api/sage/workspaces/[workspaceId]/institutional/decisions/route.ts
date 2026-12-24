import { NextRequest, NextResponse } from 'next/server'
import { withOrgScope, withOrgWrite } from '@/lib/org-scope-guard'
import {
  draftInstitutionalDecisionForScope,
  getInstitutionalOverviewForScope,
} from '@/lib/sage/institutional-service'
import { DraftInstitutionalDecisionRequest } from '@/lib/sage/institutional-schemas'
import {
  institutionalErrorResponse,
  parseStrictBody,
  requireIdempotencyKey,
} from '@/lib/sage/institutional-route'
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
      const overview = await getInstitutionalOverviewForScope(ctx, workspaceId)
      if (!overview) return sageNotFoundResponse()
      return NextResponse.json({ ok: true, data: { decisions: overview.decisions } })
    } catch (error) {
      return institutionalErrorResponse(error)
    }
  })
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ workspaceId: string }> },
) {
  const { workspaceId } = await context.params
  const missingKey = requireIdempotencyKey(request)
  if (missingKey) return missingKey
  return withOrgWrite(request, async (ctx) => {
    const parsed = await parseStrictBody(
      request,
      DraftInstitutionalDecisionRequest,
      'Invalid institutional decision payload',
    )
    if ('response' in parsed) return parsed.response
    try {
      const data = await draftInstitutionalDecisionForScope(ctx, workspaceId, parsed.data)
      if (!data) return sageNotFoundResponse()
      return NextResponse.json({ ok: true, data }, { status: 201 })
    } catch (error) {
      return institutionalErrorResponse(error)
    }
  })
}
