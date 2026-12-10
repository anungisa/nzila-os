import { withApi } from '@/lib/api/framework'
import { persistAtomicAudit } from '@/lib/audit/atomic-audit'
import {
  acceptParentTrusteeship,
  parentTrusteeshipAcceptanceBody,
  parentTrusteeshipProposalBody,
  proposeParentTrusteeship,
  readParentTrusteeshipProposals,
} from '@/lib/authority/store/parent-trusteeship'
import { kernelDeps } from '@/lib/authority/store/route-adapter'
import { GOVERNANCE_AUTHORITY_AUTH, parseBody, requireActor, requireRouteId, runAuthority } from '@/lib/governance/authority-route-support'
import { verifiedParentOf } from '@/lib/organizations/read-authority'

export const dynamic = 'force-dynamic'

export const GET = withApi(
  { auth: GOVERNANCE_AUTHORITY_AUTH, rlsOrgContext: false, openapi: { tags: ['Governance'], summary: 'Read parent trusteeship proposals in the acting organization' } },
  async ({ organizationId, userId, params }) => {
    const actor = requireActor({ organizationId, userId })
    const constituentId = requireRouteId(params, 'constituentId')
    return runAuthority(actor, (exec) => readParentTrusteeshipProposals(exec, kernelDeps, actor, constituentId))
  },
)

export const POST = withApi(
  { auth: GOVERNANCE_AUTHORITY_AUTH, rlsOrgContext: false, openapi: { tags: ['Governance'], summary: 'Record or replay a parent trusteeship proposal without granting authority; replacement after expiry requires a new review' } },
  async ({ organizationId, userId, params, body }) => {
    const actor = requireActor({ organizationId, userId })
    const constituentId = requireRouteId(params, 'constituentId')
    const parsed = parseBody(body, parentTrusteeshipProposalBody)
    if (!parsed.ok) return parsed.response
    return runAuthority(actor, (exec, tx) =>
      proposeParentTrusteeship(exec, kernelDeps, actor, constituentId, parsed.data, verifiedParentOf, (entry) => persistAtomicAudit(tx, entry)), 201)
  },
)

export const PUT = withApi(
  { auth: GOVERNANCE_AUTHORITY_AUTH, rlsOrgContext: false, openapi: { tags: ['Governance'], summary: 'Record the nominee’s acceptance of a reviewed proposal without granting authority' } },
  async ({ organizationId, userId, params, body }) => {
    const actor = requireActor({ organizationId, userId })
    const constituentId = requireRouteId(params, 'constituentId')
    const parsed = parseBody(body, parentTrusteeshipAcceptanceBody)
    if (!parsed.ok) return parsed.response
    return runAuthority(actor, (exec, tx) =>
      acceptParentTrusteeship(exec, kernelDeps, actor, constituentId, parsed.data, verifiedParentOf, (entry) => persistAtomicAudit(tx, entry)))
  },
)
