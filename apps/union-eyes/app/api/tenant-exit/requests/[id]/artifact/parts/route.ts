/** Bounded selected-case parts only; checkpoints grant no authority or institutional transfer proof. */
import { z } from 'zod'
import { NextResponse } from 'next/server'
import { withCanonicalApiContext } from '@/lib/auth/canonical-context'
import { getCaseActor } from '@/lib/cases/case-authorization'
import { withRLSContext } from '@/lib/db/with-rls-context'
import { requireEntitlement } from '@/services/platform-economics/entitlement-guard'
import { downloadTenantExitArtifactPartIn, resumeTenantExitArtifactIn } from '@/lib/tenant-exit/service'
import { EXIT_PRIVATE_HEADERS, readTenantExitJson, tenantExitErrorResponse } from '@/lib/tenant-exit/http'

type Context = { params: Promise<{ id: string }> }
const input = z.strictObject({ checkpoint: z.unknown().optional() })
async function handle(request: Request, context: Context, readOnly: boolean) {
  try {
    return await withCanonicalApiContext(async () => {
      const actor = await getCaseActor(), { id } = await context.params
      z.uuid().parse(id)
      await requireEntitlement(actor.organizationId, 'grievance_case_suite')
      if (readOnly) {
        const value = await withRLSContext(tx => resumeTenantExitArtifactIn(tx, actor, id))
        return NextResponse.json(value, { headers: EXIT_PRIVATE_HEADERS })
      }
      const body = input.parse(await readTenantExitJson(request))
      const value = await withRLSContext(tx => downloadTenantExitArtifactPartIn(tx, actor, id, body.checkpoint))
      return NextResponse.json({ ...value, bytes: undefined, bytesBase64: value.bytes.toString('base64') }, { headers: EXIT_PRIVATE_HEADERS })
    })
  } catch (error) { return tenantExitErrorResponse(error) }
}
export const GET = (request: Request, context: Context) => handle(request, context, true)
export const POST = (request: Request, context: Context) => handle(request, context, false)
