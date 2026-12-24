import { NextRequest, NextResponse } from 'next/server'
import { withOrgScope, withOrgWrite } from '@/lib/org-scope-guard'
import {
  getInstitutionalOverviewForScope,
  seedInstitutionalMandateForScope,
} from '@/lib/sage/institutional-service'
import { SeedMandateRequest } from '@/lib/sage/institutional-schemas'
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
      return NextResponse.json({ ok: true, data: { mandates: overview.mandates, actors: overview.actors } })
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
    const parsed = await parseStrictBody(request, SeedMandateRequest, 'Invalid mandate payload')
    if ('response' in parsed) return parsed.response
    try {
      const data = await seedInstitutionalMandateForScope(ctx, workspaceId, {
        ...parsed.data,
        mandateKind: parsed.data.mandateKind ?? 'ordinary',
      })
      if (!data) return sageNotFoundResponse()
      return NextResponse.json({ ok: true, data }, { status: 201 })
    } catch (error) {
      return institutionalErrorResponse(error)
    }
  })
}
