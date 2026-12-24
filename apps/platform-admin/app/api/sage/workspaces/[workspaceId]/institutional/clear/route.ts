import { NextRequest, NextResponse } from 'next/server'
import { withOrgScope, withOrgWrite } from '@/lib/org-scope-guard'
import { getInstitutionalOverviewForScope, openClearQuestionForScope } from '@/lib/sage/institutional-service'
import { OpenClearQuestionRequest } from '@/lib/sage/institutional-schemas'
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
        data: {
          questions: overview.questions,
          clearAddsScore: false,
          method: overview.method,
        },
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
    let raw: unknown
    try {
      raw = await request.json()
    } catch {
      return NextResponse.json(
        { ok: false, error: { code: 'INVALID_JSON', message: 'Body must be JSON' } },
        { status: 400 },
      )
    }
    try {
      const { assertClearCanon } = await import('@nzila/sage-core')
      assertClearCanon(raw, 'CLEAR question')
    } catch (error) {
      return institutionalErrorResponse(error)
    }
    const parsed = OpenClearQuestionRequest.safeParse(raw)
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: 'VALIDATION_FAILED',
            message: 'Invalid CLEAR question payload',
            details: parsed.error.flatten(),
          },
        },
        { status: 400 },
      )
    }
    try {
      const data = await openClearQuestionForScope(ctx, workspaceId, parsed.data)
      if (!data) return sageNotFoundResponse()
      return NextResponse.json({ ok: true, data }, { status: 201 })
    } catch (error) {
      return institutionalErrorResponse(error)
    }
  })
}
