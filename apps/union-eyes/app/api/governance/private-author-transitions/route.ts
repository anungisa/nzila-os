/** Exact private namespace handover; request context supplies tenant and actor. */
import { z } from 'zod'
import { withApi } from '@/lib/api/framework'
import { persistAtomicAudit } from '@/lib/audit/atomic-audit'
import { kernelDeps } from '@/lib/authority/store/route-adapter'
import { acceptPrivateAuthorTransition, privateAuthorProposalBody, proposePrivateAuthorTransition, readPrivateAuthorTransition } from '@/lib/authority/store/private-author-transition'
import { GOVERNANCE_AUTHORITY_AUTH, parseBody, requireActor, runAuthority } from '@/lib/governance/authority-route-support'

export const dynamic = 'force-dynamic'
const namespace = z.string().regex(/^[a-z0-9][a-z0-9_.-]{0,99}$/)
const action = z.discriminatedUnion('action', [
  privateAuthorProposalBody.extend({ action: z.literal('propose') }),
  z.strictObject({ action: z.literal('accept'), instrumentKey: namespace, transitionVersionId: z.guid(), transitionContentSha256: z.string().regex(/^[a-f0-9]{64}$/) }),
])
export const GET = withApi({ auth: GOVERNANCE_AUTHORITY_AUTH, rlsOrgContext: false,
  openapi: { tags: ['Governance'], summary: 'Read one exact private author transition and nominee acceptance' } },
async ({ request, organizationId, userId }) => {
  const actor = requireActor({ organizationId, userId })
  const parsed = parseBody(Object.fromEntries(new URL(request.url).searchParams), z.strictObject({ instrumentKey: namespace }))
  if (!parsed.ok) return parsed.response
  return runAuthority(actor, exec => readPrivateAuthorTransition(exec, actor, parsed.data.instrumentKey))
})
export const POST = withApi({ auth: GOVERNANCE_AUTHORITY_AUTH, rlsOrgContext: false,
  openapi: { tags: ['Governance'], summary: 'Propose or personally accept an exact private author transition' } },
async ({ body, organizationId, userId }) => {
  const actor = requireActor({ organizationId, userId })
  const parsed = parseBody(body, action)
  if (!parsed.ok) return parsed.response
  return runAuthority(actor, async (exec, tx) => parsed.data.action === 'propose'
    ? proposePrivateAuthorTransition(exec, kernelDeps, actor, parsed.data, entry => persistAtomicAudit(tx, entry))
    : acceptPrivateAuthorTransition(exec, kernelDeps, actor, parsed.data, entry => persistAtomicAudit(tx, entry)))
})
