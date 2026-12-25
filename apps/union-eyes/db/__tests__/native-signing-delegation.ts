/**
 * A real signing delegation for native suites: the delegator holds an accepted executive-office mandate issued with an independent
 * approval, delegates `case:sign_on_behalf`, and the signatory accepts. Nothing here stands in for the kernel's own check.
 */
import { randomUUID } from 'node:crypto'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { DEFAULT_ISSUANCE_TEMPLATES } from '@/lib/authority/issuance'
import { drizzleExecutor, kernelDeps as deps } from '@/lib/authority/store/route-adapter'
import { acceptInstrument, issueDelegation, issueMandate, requestIssuanceApproval, revokeDelegationGoverned } from '@/lib/authority/store/lifecycle'
import { recordApprovalDecision } from '@/lib/authority/store/mutations'
import { adoptGuardedIssuanceRule, type GuardedWithin } from '@/scripts/bootstrap-v2/runtime-guarded-case-fixtures'

interface People { issuer: string; approver: string; delegator: string; signatory: string }
type As = <T>(userId: string, fn: (tx: RLSTx) => Promise<T>) => Promise<T>

export async function installSigningOffice(as: As, within: GuardedWithin, party: Parameters<typeof adoptGuardedIssuanceRule>[1], people: People, expiresAt: Date) {
  for (const [domain, operation] of [['executive_office', 'issue'], ['delegation', 'issue'], ['delegation', 'revoke']] as const) {
    const { rationale: _, ...template } = DEFAULT_ISSUANCE_TEMPLATES.find((t) => t.domain === domain && t.operation === operation)!
    await adoptGuardedIssuanceRule(within, party, template)
  }
  const { organizationId } = party
  const office = {
    id: randomUUID(), organizationId, issuerUserId: people.issuer, holderUserId: people.delegator, kind: 'executive_office' as const,
    powers: ['approve'], sourceInstrument: 'Synthetic constitution article only', effectiveAt: new Date(Date.now() - 1000), expiresAt,
  }
  const approvalRequestId = await as(people.issuer, (tx) =>
    requestIssuanceApproval(drizzleExecutor(tx), deps, { ...office, instrumentId: office.id, namedApproverIds: [people.approver] }))
  await as(people.approver, (tx) => recordApprovalDecision(drizzleExecutor(tx), deps, { organizationId, approvalRequestId, approverUserId: people.approver, decision: 'approved' }))
  await as(people.issuer, (tx) => issueMandate(drizzleExecutor(tx), deps, { ...office, approvalRequestId }))
  await as(people.delegator, (tx) => acceptInstrument(drizzleExecutor(tx), { organizationId, instrumentType: 'mandate', instrumentId: office.id, holderUserId: people.delegator }))
}

export async function delegateSigning(as: As, organizationId: string, people: Pick<People, 'delegator' | 'signatory'>, expiresAt: Date) {
  const { delegationId } = await as(people.delegator, (tx) => issueDelegation(drizzleExecutor(tx), deps, {
    organizationId, delegatorUserId: people.delegator, delegateUserId: people.signatory, office: 'Vice-president',
    actions: ['case:sign_on_behalf'], resourceTypes: ['case'], effectiveAt: new Date(Date.now() - 1000), expiresAt,
  }))
  await as(people.signatory, (tx) => acceptInstrument(drizzleExecutor(tx), { organizationId, instrumentType: 'delegation', instrumentId: delegationId, holderUserId: people.signatory }))
  return delegationId
}

export const endSigning = (as: As, organizationId: string, delegator: string, delegationId: string) =>
  as(delegator, (tx) => revokeDelegationGoverned(drizzleExecutor(tx), deps, { organizationId, delegationId, issuerUserId: delegator }))
