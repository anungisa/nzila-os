/**
 * A union signature on a grievance (the final-level handoff) is given under an explicit signing delegation, never by
 * role title alone: the signatory names a live delegation they have accepted they hold for `case:sign_on_behalf` on cases, from
 * a delegator who still holds an effective executive-office mandate that reaches this case. A revoked, expired, unaccepted or foreign
 * delegation, or one whose source office has lapsed, signs nothing. A delegate signs for the delegator, so a delegator who could not
 * act on the case (no longer a member, a respondent to it, or recused from it) cannot have it signed for them either: the same
 * conditions the authority kernel puts on every delegated case act (lib/authority/policies/case.ts).
 */
import type { RLSTx } from '@/lib/db/with-rls-context'
import { drizzleExecutor, kernelDeps } from '@/lib/authority/store/route-adapter'
import { loadAuthorityFacts } from '@/lib/authority/store/facts'
import { loadCase } from '@/lib/authority/store/resources'
import { activeMembership, activeRecusal, assessDelegation, assessMandate } from '@/lib/authority/common'
import type { MandateScope } from '@/lib/authority/ontology'

export const SIGNING_ACTION = 'case:sign_on_behalf'

export type SigningRefusal = 'signing_delegation_required' | 'signing_delegation_invalid'

/** An office mandate limited to units, territories or cases signs only for those; one without a limit is the office of the whole organization. */
function officeReaches(scope: MandateScope, target: { id: string; unitId?: string | null; territoryId?: string | null }): boolean {
  const limits = [[scope.resourceIds, target.id], [scope.unitIds, target.unitId], [scope.territoryIds, target.territoryId]] as const
  const stated = limits.filter(([ids]) => ids && ids.length > 0)
  return stated.length === 0 || stated.some(([ids, id]) => !!id && ids!.includes(id))
}

export async function signingDelegationRefusalIn(
  tx: RLSTx,
  actor: { organizationId: string; userId: string },
  delegationId: unknown,
  caseId: string,
  now = new Date(),
): Promise<SigningRefusal | null> {
  if (typeof delegationId !== 'string' || !/^[0-9a-f-]{36}$/i.test(delegationId)) return 'signing_delegation_required'
  const { organizationId, userId } = actor
  const exec = drizzleExecutor(tx)
  const resource = { type: 'case' as const, id: caseId, organizationId }
  const facts = await loadAuthorityFacts(exec, kernelDeps.memberships, { organizationId, principalUserId: userId, authenticated: true, resource, now })
  const delegation = facts.delegations.find((d) => d.id === delegationId.toLowerCase())
  if (!delegation || delegation.delegateUserId !== userId || !delegation.acceptedAt
    || !delegation.actions.includes(SIGNING_ACTION) || !delegation.resourceTypes.includes('case')
    || !assessDelegation(delegation, organizationId, now).effective)
    return 'signing_delegation_invalid'
  const target = (await loadCase(exec, { principalUserId: userId, organizationId, action: 'case:read', resource }, now))?.resource
  if (target?.kind !== 'case') return 'signing_delegation_invalid'
  const delegator = delegation.delegatorUserId
  if (!activeMembership(facts, organizationId, delegator) || target.adverseUserIds.includes(delegator)
    || activeRecusal(facts.recusals, delegator, resource, organizationId, now))
    return 'signing_delegation_invalid'
  return facts.mandates.some((m) => m.principalUserId === delegator && m.kind === 'executive_office'
    && assessMandate(m, organizationId, now).effective && officeReaches(m.scope, target))
    ? null : 'signing_delegation_invalid'
}
