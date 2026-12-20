/**
 * Prospective read-only canonical authority adapter. Use ONLY inside a verified
 * tenant-bound transaction with a scope loaded from independent governed storage.
 * No caller-supplied facts, clock, alternate membership source or write capability.
 * This does not establish that the scope itself came from competent issuance.
 * No routes or grants expose this candidate.
 */
import 'server-only';
import { activeRecusal, validInstant } from '../authority/common';
import { isPrincipalId, isUuid, type SqlExecutor } from '../authority/store/executor';
import { lockAuthorityReadSet, assertAuthorityReadSetScope } from '../authority/store/read-lock';
import { loadAuthorityFacts } from '../authority/store/facts';
import { activeMembershipSource } from '../authority/store/active-membership-source';
import { inspectInstitutionalMandate, type InstitutionalMandateScope } from './institutional-mandate';

export interface StoredInstitutionalMandateScope extends InstitutionalMandateScope {
  readonly approvalRequestId: string;
  readonly workbookId: string;
  readonly assessmentId: string;
}
const refusal = () => Object.freeze({status:'unestablished' as const,mandateId:null,
  commandAuthorized:false as const,publicationAuthorized:false as const});

export async function inspectStoredInstitutionalMandate(exec:SqlExecutor, scope:StoredInstitutionalMandateScope) {
  if (!isUuid(scope.institutionId) || !isUuid(scope.ceremonyId) || !isUuid(scope.approvalRequestId) ||
      !isUuid(scope.workbookId) || !isUuid(scope.assessmentId) ||
      scope.ceremonyId.toLowerCase() === scope.approvalRequestId.toLowerCase() ||
      !isPrincipalId(scope.actorUserId) || !/^[a-f0-9]{64}$/.test(scope.governingInstrumentHash) ||
      !['open','vote','record','resolve_recourse'].includes(scope.operation)) return refusal();
  const session = (await exec.query<{actor:string|null;institution:string|null}>(
    `SELECT nullif(pg_catalog.current_setting('app.current_user_id',true),'') AS actor,
            nullif(pg_catalog.current_setting('app.current_org_id',true),'') AS institution`)).rows;
  if (session.length !== 1 || session[0]!.actor !== scope.actorUserId ||
      session[0]!.institution !== scope.institutionId) return refusal();
  const resources = [scope.ceremonyId,scope.approvalRequestId].sort();
  const lock = await lockAuthorityReadSet(exec,{
    principalUserId:scope.actorUserId,organizationId:scope.institutionId,resourceIds:resources,
  });
  const clock = (await exec.query<{as_of:Date|string}>('SELECT pg_catalog.clock_timestamp() AS as_of')).rows;
  if (clock.length !== 1) return refusal();
  const value = clock[0]!.as_of;
  const now = value instanceof Date ? value : typeof value === 'string' ? new Date(value) : new Date(NaN);
  if (!validInstant(now)) return refusal();
  const resource = {type:'approval_request' as const,id:scope.approvalRequestId,organizationId:scope.institutionId};
  const facts = await loadAuthorityFacts(exec,activeMembershipSource,{
    organizationId:scope.institutionId,principalUserId:scope.actorUserId,authenticated:true,resource,now,
  });
  for (const resourceId of resources) await assertAuthorityReadSetScope(exec,lock,{
    principalUserId:scope.actorUserId,organizationId:scope.institutionId,resourceId,
  });
  if (activeRecusal(facts.recusals,scope.actorUserId,resource,scope.institutionId,now)) return refusal();
  const match = inspectInstitutionalMandate(scope,facts,now);
  if (match.status !== 'matching_record' || !match.mandateId) return refusal();
  // Candidate schema is deliberately ungranted. Only the disposable/authorized
  // qualification context may execute this query; no fallback if unavailable.
  const receipts = (await exec.query<{receipt_hash:string|null}>(
    'SELECT oci_ce_candidate.current_mandate_receipt($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::text,$7::text,$8::uuid) AS receipt_hash',
    [scope.institutionId,scope.workbookId,scope.assessmentId,scope.ceremonyId,
      scope.actorUserId,scope.governingInstrumentHash,scope.operation,match.mandateId])).rows;
  for (const resourceId of resources) await assertAuthorityReadSetScope(exec,lock,{
    principalUserId:scope.actorUserId,organizationId:scope.institutionId,resourceId,
  });
  if (receipts.length !== 1 || typeof receipts[0]!.receipt_hash !== 'string' ||
      !/^[a-f0-9]{64}$/.test(receipts[0]!.receipt_hash)) return refusal();
  return match;
}
