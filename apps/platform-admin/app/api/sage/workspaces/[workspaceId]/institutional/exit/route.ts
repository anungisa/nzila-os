import { NextRequest, NextResponse } from 'next/server'
import { withOrgScope, withOrgWrite } from '@/lib/org-scope-guard'
import {
  getInstitutionalOverviewForScope,
  materializeExitPackageForScope,
  recordExitConsentForScope,
} from '@/lib/sage/institutional-service'
import { MaterializeExitPackageRequest, RecordExitConsentRequest } from '@/lib/sage/institutional-schemas'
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
      return NextResponse.json({
        ok: true,
        data: { consent: overview.consent, packages: overview.exitPackages },
      })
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
    const url = new URL(request.url)
    const action = url.searchParams.get('action') ?? 'consent'
    try {
      if (action === 'materialize') {
        const parsed = await parseStrictBody(
          request,
          MaterializeExitPackageRequest,
          'Invalid exit package payload',
        )
        if ('response' in parsed) return parsed.response
        const data = await materializeExitPackageForScope(ctx, workspaceId, parsed.data)
        if (!data) return sageNotFoundResponse()
        return NextResponse.json({ ok: true, data }, { status: 201 })
      }
      const parsed = await parseStrictBody(request, RecordExitConsentRequest, 'Invalid exit consent payload')
      if ('response' in parsed) return parsed.response
      const data = await recordExitConsentForScope(ctx, workspaceId, parsed.data)
      if (!data) return sageNotFoundResponse()
      return NextResponse.json({ ok: true, data }, { status: 201 })
    } catch (error) {
      return institutionalErrorResponse(error)
    }
  })
}
