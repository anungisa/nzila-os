import { NextRequest, NextResponse } from 'next/server'
import { withOrgWrite } from '@/lib/org-scope-guard'
import { mintInstitutionalMandateForScope } from '@/lib/sage/institutional-service'
import { MintMandateRequest } from '@/lib/sage/institutional-schemas'
import {
  institutionalErrorResponse,
  parseStrictBody,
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
    const parsed = await parseStrictBody(request, MintMandateRequest, 'Invalid mandate mint payload')
    if ('response' in parsed) return parsed.response
    try {
      const data = await mintInstitutionalMandateForScope(ctx, workspaceId, {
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
