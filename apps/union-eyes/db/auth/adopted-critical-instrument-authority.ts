import {EXIT_CLOSURE_EXECUTOR} from './institution-exit-roles'
import { BRANCH_REPORTING_CUSTODIAN } from './branch-reporting-roles'
import { DOCUMENT_COPY_CUSTODIAN } from './document-copy-roles'
import { RETENTION_PRIMARY_EXECUTOR } from './retention-primary-roles'
/** Current consumption of an already adopted critical instrument uses the same
 * canonical quorum body, locks, snapshots, membership, mandate and recusal rules
 * as pending adoption. Retained historical adoption is never rewritten. */
import {
  INSTRUMENT_APPROVAL_BODY, INSTRUMENT_APPROVAL_AUTHORITY_CATALOG_QUERY,
  INSTRUMENT_APPROVAL_READER, instrumentApprovalAuthorityViolations,
} from './instrument-approval-authority'
const replaceExactly = (source: string, before: string, after: string) => {
  if (source.split(before).length !== 2) throw Error('ADOPTED_CRITICAL_CANONICAL_QUORUM_SOURCE_DRIFT')
  return source.replace(before, after)
}
export const ADOPTED_CRITICAL_INSTRUMENT_BODY = replaceExactly(replaceExactly(INSTRUMENT_APPROVAL_BODY,
  'instrument_row.approved_at IS NOT NULL OR', 'instrument_row.approved_at IS NULL OR NOT isfinite(instrument_row.approved_at) OR instrument_row.approved_at>clock_timestamp() OR'),
  "r.required_approvals<1 OR(r.risk_class IN('high','critical') AND r.required_approvals<2)",
  "r.required_approvals<2 OR r.risk_class<>'critical'")
export const ADOPTED_CRITICAL_INSTRUMENT_NAME = 'ue_adopted_critical_instrument_current'
export function compileAdoptedCriticalInstrumentSql(): string {
  const name = ADOPTED_CRITICAL_INSTRUMENT_NAME, owner = INSTRUMENT_APPROVAL_READER
  return `DO $adopted$ BEGIN IF to_regprocedure('public.ue_instrument_approval_current(uuid,uuid,text)') IS NULL
    THEN RAISE EXCEPTION 'CANONICAL_PENDING_APPROVAL_SOURCE_REQUIRED'; END IF; END $adopted$;
GRANT CREATE ON SCHEMA public TO ${owner};
CREATE FUNCTION public.${name}(row_org uuid,target_version uuid,authority_line text) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $adopted$${ADOPTED_CRITICAL_INSTRUMENT_BODY}$adopted$;
ALTER FUNCTION public.${name}(uuid,uuid,text) OWNER TO ${owner};
REVOKE ALL ON FUNCTION public.${name}(uuid,uuid,text) FROM PUBLIC,union_eyes_runtime,union_eyes_system;
GRANT EXECUTE ON FUNCTION public.${name}(uuid,uuid,text) TO union_eyes_runtime,ue_v2_owner,${RETENTION_PRIMARY_EXECUTOR},${DOCUMENT_COPY_CUSTODIAN},${BRANCH_REPORTING_CUSTODIAN},${EXIT_CLOSURE_EXECUTOR};
REVOKE CREATE ON SCHEMA public FROM ${owner};`
}
export const ADOPTED_CRITICAL_INSTRUMENT_CATALOG_QUERY = INSTRUMENT_APPROVAL_AUTHORITY_CATALOG_QUERY.replace(
  "p.proname='ue_instrument_approval_current'", `p.proname='${ADOPTED_CRITICAL_INSTRUMENT_NAME}'`)
export function adoptedCriticalInstrumentViolations(rows: Record<string, unknown>[]): string[] {
  if (rows.length !== 1 || rows[0].name !== ADOPTED_CRITICAL_INSTRUMENT_NAME || rows[0].body !== ADOPTED_CRITICAL_INSTRUMENT_BODY || JSON.stringify(rows[0].callers) !== JSON.stringify([INSTRUMENT_APPROVAL_READER,'ue_v2_owner','union_eyes_runtime',RETENTION_PRIMARY_EXECUTOR,DOCUMENT_COPY_CUSTODIAN,BRANCH_REPORTING_CUSTODIAN,EXIT_CLOSURE_EXECUTOR].sort()))
    return ['Adopted critical instrument differs from the exact canonical quorum source']
  return instrumentApprovalAuthorityViolations([{ ...rows[0], name: 'ue_instrument_approval_current', body: INSTRUMENT_APPROVAL_BODY, callers: [INSTRUMENT_APPROVAL_READER,'ue_v2_owner','union_eyes_runtime'].sort() }])
}
