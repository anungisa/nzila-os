/**
 * Inactive OCI recording composition candidate. Never expose as a route or
 * grant access to the qualification schema. The outer caller must own an
 * authenticated, tenant-bound TOP-LEVEL transaction and propagate all errors
 * through rollback. No success or publication decision is returned here.
 * The existing authority inspector validates the recorder; SQL composes
 * historical opening and voting receipts. Current institutional membership,
 * conflicts and competent issuance for every actor remain qualification gates.
 */
import 'server-only';
import type { RLSTx } from '../db/with-rls-context';
import { isUuid, isPrincipalId } from '../authority/store/executor';
import { drizzleExecutor } from '../authority/store/route-adapter';
import { inspectStoredInstitutionalMandate } from './institutional-mandate-source';
import { appendCanonicalAuditLog } from '../audit/canonical-audit-chain';

export interface InstitutionalRecordingInput {
  readonly institutionId:string;
  readonly ceremonyId:string;
}

export async function stageInstitutionalRecordingCandidate(tx:RLSTx,input:InstitutionalRecordingInput) {
  if (!input || Object.keys(input).sort().join(',') !== 'ceremonyId,institutionId' ||
      !isUuid(input.institutionId) || !isUuid(input.ceremonyId)) {
    throw new Error('OCI_RECORDING_INPUT_INVALID');
  }
  const institutionId=input.institutionId, ceremonyId=input.ceremonyId;
  const exec=drizzleExecutor(tx);
  // The source scope is immutable in the candidate schema. Do not take a
  // subject SHARE lock here: the recording function takes UPDATE after the
  // authority locks, and a premature share-to-update upgrade can deadlock.
  const rows=(await exec.query<{
    actor:string|null; institution:string; ceremony:string; approval:string;
    workbook:string; assessment:string; instrument:string;
  }>(`SELECT nullif(pg_catalog.current_setting('app.current_user_id',true),'') AS actor,
      c.organization_id::text AS institution,c.id::text AS ceremony,
      c.approval_request_id::text AS approval,s.workbook_id::text AS workbook,
      s.assessment_id::text AS assessment,c.instrument_hash AS instrument
    FROM oci_ce_candidate.ceremonies c
    JOIN oci_ce_candidate.subjects s ON s.id=c.subject_id AND s.organization_id=c.organization_id
    WHERE c.organization_id=$1::uuid AND c.id=$2::uuid
      AND nullif(pg_catalog.current_setting('app.current_org_id',true),'')=c.organization_id::text`,
    [institutionId,ceremonyId])).rows;
  const row=rows[0];
  if(rows.length!==1 || !row || row.institution!==institutionId || row.ceremony!==ceremonyId ||
      !isPrincipalId(row.actor) || !isUuid(row.approval) || !isUuid(row.workbook) ||
      !isUuid(row.assessment) || !/^[a-f0-9]{64}$/.test(row.instrument)) {
    throw new Error('OCI_RECORDING_SCOPE_UNESTABLISHED');
  }
  const match=await inspectStoredInstitutionalMandate(exec,{
    institutionId,ceremonyId,approvalRequestId:row.approval,workbookId:row.workbook,
    assessmentId:row.assessment,actorUserId:row.actor,governingInstrumentHash:row.instrument,operation:'record',
  });
  if(match.status!=='matching_record' || !isUuid(match.mandateId)) {
    throw new Error('OCI_RECORDING_MANDATE_UNESTABLISHED');
  }
  const result=(await exec.query<{event_hash:string}>(
    'SELECT oci_ce_candidate.record_bound_decision($1::uuid,$2::uuid,$3::uuid) AS event_hash',
    [institutionId,ceremonyId,match.mandateId])).rows;
  if(result.length!==1 || typeof result[0]?.event_hash!=='string' || !/^[a-f0-9]{64}$/.test(result[0].event_hash)) {
    throw new Error('OCI_RECORDING_RESULT_INVALID');
  }
  const eventHash=result[0].event_hash;
  await appendCanonicalAuditLog(tx,{
    organizationId:institutionId,userId:row.actor,action:'oci.decision.record',
    resourceType:'oci_decision_event',resourceId:ceremonyId,details:{eventHash},
  });
  return Object.freeze({eventHash,ceremonyId,staged:true as const,committed:false as const,publicationAuthorized:false as const});
}
