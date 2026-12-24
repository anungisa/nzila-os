import { NextRequest, NextResponse } from 'next/server'
import { withOrgWrite } from '@/lib/org-scope-guard'
import { recordMissingInstitutionalSourceForScope } from '@/lib/sage/institutional-service'
import { RecordMissingSourceRequest } from '@/lib/sage/institutional-schemas'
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
    const parsed = await parseStrictBody(request, RecordMissingSourceRequest, 'Invalid missing-source payload')
    if ('response' in parsed) return parsed.response
    try {
      const data = await recordMissingInstitutionalSourceForScope(ctx, workspaceId, parsed.data)
      if (!data) return sageNotFoundResponse()
      return NextResponse.json({ ok: true, data }, { status: 201 })
    } catch (error) {
      return institutionalErrorResponse(error)
    }
  })
}
