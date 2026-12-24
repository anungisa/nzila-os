import { NextRequest, NextResponse } from 'next/server'
import { withOrgWrite } from '@/lib/org-scope-guard'
import { finalizeClearPackageForScope } from '@/lib/sage/institutional-service'
import { FinalizeClearPackageRequest } from '@/lib/sage/institutional-schemas'
import {
  institutionalErrorResponse,
  requireIdempotencyKey,
} from '@/lib/sage/institutional-route'
import { sageNotFoundResponse } from '@/lib/sage/route-helpers'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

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
      assertClearCanon(raw, 'CLEAR package finalization')
    } catch (error) {
      return institutionalErrorResponse(error)
    }
    const parsed = FinalizeClearPackageRequest.safeParse(raw)
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: 'VALIDATION_FAILED',
            message: 'Invalid CLEAR package finalization payload',
            details: parsed.error.flatten(),
          },
        },
        { status: 400 },
      )
    }
    try {
      const data = await finalizeClearPackageForScope(ctx, workspaceId, parsed.data)
      if (!data) return sageNotFoundResponse()
      return NextResponse.json({ ok: true, data })
    } catch (error) {
      return institutionalErrorResponse(error)
    }
  })
}
