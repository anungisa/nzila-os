/** Read actual committed authority and canonical proof, never infer either
 * from an HTTP error range or a truthy response field. */
import assert from 'node:assert/strict'
import type {APIRequestContext} from '@playwright/test'
import type {NarRecord} from '@nzila/nar'
import {z} from 'zod'
import {queryOwnedRuntime} from '../../scripts/runtime/db-inspect'
import {inspectCanonicalCaseProof} from '../../lib/audit/canonical-case-proof-status'

export async function invitationAuthoritySnapshot(email:string){
 const [snapshot]=await queryOwnedRuntime(`SELECT
  coalesce((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id) FROM (
   SELECT id::text,email,organization_id::text,role,invited_by,token_hash,expires_at,accepted_at,accepted_user_id,revoked_at
   FROM user_management.invites WHERE email=$1) i),'[]'::jsonb) AS invitations,
  coalesce((SELECT jsonb_agg(to_jsonb(u) ORDER BY u.user_id) FROM (
   SELECT user_id,email,is_active,lifecycle_state,is_system_admin,email_verified,two_factor_enabled,
    encode(sha256(convert_to(coalesce(password_hash,''),'UTF8')),'hex') AS password_state_sha256
   FROM user_management.users WHERE lower(email)=$1) u),'[]'::jsonb) AS users,
  coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.organization_id,m.user_id) FROM (
   SELECT m.organization_id::text,m.user_id,m.role,m.is_active,m.is_primary
   FROM user_management.organization_users m JOIN user_management.users u ON u.user_id=m.user_id WHERE lower(u.email)=$1) m),'[]'::jsonb) AS memberships,
  coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.session_id) FROM (
   SELECT s.session_id::text,s.user_id,s.organization_id::text,s.is_active,s.expires_at,s.session_token_hash,s.device_info
   FROM user_management.user_sessions s JOIN user_management.users u ON u.user_id=s.user_id WHERE lower(u.email)=$1) s),'[]'::jsonb) AS sessions,
  coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.user_id) FROM (
   SELECT m.user_id,m.enabled_at,m.disabled_at,encode(sha256(convert_to(m.secret_encrypted,'UTF8')),'hex') AS enrollment_state_sha256,
    encode(sha256(convert_to(m.recovery_codes_hashed::text,'UTF8')),'hex') AS recovery_state_sha256
   FROM user_management.mfa_totp m JOIN user_management.users u ON u.user_id=m.user_id WHERE lower(u.email)=$1) m),'[]'::jsonb) AS mfa,
  coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM (
   SELECT c.id::text,c.user_id,c.token_hash,c.method,c.expires_at,c.consumed_at,c.attempts
   FROM user_management.mfa_challenges c JOIN user_management.users u ON u.user_id=c.user_id WHERE lower(u.email)=$1) c),'[]'::jsonb) AS challenges`,[email.toLowerCase()])
 assert.ok(snapshot,'ACTUAL_INVITATION_AUTHORITY_SNAPSHOT_REQUIRED');return snapshot
}

/** Every page request holds a 30-second organization binding and closes it when it answers. Let the ones a page the
 * journey has left behind finish, so the comparison below sees only what the refused request did. Sign-in sessions are untouched.
 * One page answers several requests in turn, so a moment without an open binding is not the end: none may open for a full second. */
async function pageRequestsSettled(email:string){
 let quietSince=0,seen=-1
 for(let attempt=0;attempt<80;attempt++){
  const [bindings]=await queryOwnedRuntime<{open:number;total:number}>(`SELECT count(*) FILTER (WHERE s.is_active)::int AS open,count(*)::int AS total FROM user_management.user_sessions s
   JOIN user_management.users u ON u.user_id=s.user_id WHERE lower(u.email)=$1 AND s.device_info->>'purpose'='business-org-binding'`,[email.toLowerCase()])
  assert.ok(Number.isInteger(bindings?.open)&&Number.isInteger(bindings?.total),'PAGE_REQUEST_COUNT_REQUIRED')
  if(bindings.open||bindings.total!==seen){seen=bindings.total;quietSince=Date.now()}
  else if(Date.now()-quietSince>=1000)return
  await new Promise(resolve=>setTimeout(resolve,250))
 }
 assert.fail('PAGE_REQUESTS_DID_NOT_SETTLE')
}

export async function refuseInvalidInvitation(context:APIRequestContext,email:string,data:{token:string|undefined;firstName?:string;lastName?:string}){
 await pageRequestsSettled(email)
 const before=await invitationAuthoritySnapshot(email)
 const response=await context.post('/api/auth/invite/accept',{data})
 assert.equal(response.status(),400,'INVALID_INVITATION_MUST_RETURN_BUSINESS_REFUSAL')
 assert.deepEqual(await response.json(),{error:'Invalid or expired invite'})
 assert.deepEqual(await invitationAuthoritySnapshot(email),before,'REFUSED_INVITATION_CHANGED_COMMITTED_AUTHORITY')
 return response
}

const filingShape=z.object({claimId:z.uuid(),filing:z.object({state:z.literal('committed')}),
 evidence:z.object({state:z.literal('verified'),resubmissionRequired:z.literal(false)}),
 decision:z.object({proof:z.object({auditRecordId:z.uuid()})})})
export async function verifyInvitationFirstCase(raw:unknown,userId:string,organizationId:string){
 const body=filingShape.parse(raw)
 const proofs=await queryOwnedRuntime<{stage:'intake';auditRecordId:string;actorId:string;resourceType:string;record:NarRecord|null}>(
  `SELECT 'intake' AS stage,id::text AS "auditRecordId",user_id AS "actorId",resource_type AS "resourceType",details->'narRecord' AS record
   FROM public.audit_logs WHERE organization_id=$1 AND resource_id=$2 AND action='nar.decision.proof'`,[organizationId,body.claimId])
 assert.equal(proofs.length,1,'ONE_ACTUAL_CANONICAL_INTAKE_PROOF_REQUIRED')
 assert.equal(proofs[0].actorId,userId,'INVITED_MEMBER_PROOF_ACTOR_REQUIRED')
 const proof=await inspectCanonicalCaseProof(proofs,'intake',{organizationId,claimId:body.claimId})
 assert.ok(proof?.state==='verified','ACTUAL_CANONICAL_INVITATION_FILING_SEAL_REQUIRED')
 assert.equal(proof.auditRecordId,body.decision.proof.auditRecordId,'RETURNED_PROOF_MUST_BE_THE_ACTUAL_PERSISTED_RECORD')
 return proof
}
