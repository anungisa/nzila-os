/**
 * Prospective OCI mandate inspection. Reuses the kernel's liveness, membership
 * and recusal semantics. No new issuance rule, grant, route or authorization.
 * Inputs must eventually be loaded from canonical storage under authority locks.
 * A matching record is not proof of competent issuance or legal applicability.
 */
import { activeMembership, activeRecusal, assessMandate, validInstant } from '../authority/common';
import type { AuthorityFacts } from '../authority/ontology';
import { isPrincipalId, isUuid } from '../authority/store/executor';

const operations = ['open','vote','record','resolve_recourse'] as const;
export interface InstitutionalMandateScope {
  readonly institutionId: string;
  readonly ceremonyId: string;
  readonly actorUserId: string;
  readonly governingInstrumentHash: string;
  readonly operation: typeof operations[number];
}
type Inspection = Readonly<{
  status:'unestablished' | 'matching_record';
  mandateId:string | null;
  commandAuthorized:false;
  publicationAuthorized:false;
}>;
const refuse = (): Inspection => Object.freeze({
  status:'unestablished',mandateId:null,commandAuthorized:false,publicationAuthorized:false,
});

export function inspectInstitutionalMandate(
  scope: InstitutionalMandateScope, facts: AuthorityFacts, now: Date,
): Inspection {
  if (!isUuid(scope.institutionId) || !isUuid(scope.ceremonyId) ||
      !isPrincipalId(scope.actorUserId) || !/^[a-f0-9]{64}$/.test(scope.governingInstrumentHash) ||
      !operations.includes(scope.operation) || !validInstant(now) ||
      facts.principal.authenticated !== true || facts.principal.userId !== scope.actorUserId ||
      !activeMembership(facts,scope.institutionId,scope.actorUserId)) return refuse();
  if (activeRecusal(facts.recusals,scope.actorUserId,{
    type:'approval_request',id:scope.ceremonyId,organizationId:scope.institutionId,
  },scope.institutionId,now)) return refuse();
  const matching = facts.mandates.filter(m =>
    isUuid(m.id) && isPrincipalId(m.grantedBy) &&
    m.principalUserId === scope.actorUserId && m.kind === 'executive_office' &&
    assessMandate(m,scope.institutionId,now).effective &&
    m.powers.includes('oci:'+scope.operation) &&
    m.scope.resourceIds?.includes(scope.ceremonyId) &&
    m.sourceInstrument === 'sha256:'+scope.governingInstrumentHash);
  if (matching.length !== 1) return refuse();
  return Object.freeze({status:'matching_record',mandateId:matching[0]!.id,
    commandAuthorized:false,publicationAuthorized:false});
}
