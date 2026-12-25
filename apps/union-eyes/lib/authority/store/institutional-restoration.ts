import { privateGovernanceCurrentIn } from '@/db/auth/private-governance-authority'
/** Target-owned transition evidence. Nothing here restores an office, imports parent authority or replays a business act. */
import { institutionalInterventionSchema, interventionInstrumentKey } from '@/lib/governance/institutional-intervention-contract'
import { institutionalRestorationSchema, institutionalRestorationReceiptSchema, restorationPolicyKey,
  RESTORATION_RECEIPT_MODE, RESTORATION_RECEIPT_PREFIX } from '@/lib/governance/institutional-restoration-contract'
import { ACTIVE_RECUSAL_SQL, assessMandate } from '../common'
import { AuthorityStoreError, bindSessionActor, type SqlExecutor } from './executor'
import { appendInstrumentVersion, instrumentContentHash, readInstrumentHistory } from './governance-instruments'
import { loadAuthorityFacts, loadHolderMandates, loadIssuanceApproval } from './facts'
import { lockAuthorityReadSet } from './read-lock'
import { assertAllowed, enforceAuthority, type EnforcementDeps } from './enforce'
import { auditAuthorityMutation } from './audit'
import type { AppointmentAudit } from './steward-appointment'
import { requireUuids } from './mutations'

type Ref = { policyVersionId: string; policyContentSha256: string; mandateId: string }
type Version = { id: string; content: unknown; digest: string; author: string; approver: string; request: string; approved: string }
const refuse = (code: string): never => { throw new AuthorityStoreError('PRECONDITION', code) }
const clock = (deps: EnforcementDeps) => {
  const now = deps.now?.() ?? new Date()
  if (!Number.isFinite(now.getTime())) return refuse('INTERVENTION_TRANSITION_CLOCK_INVALID')
  return now
}
/** Shared ordering prevents transition/admission lock inversion. */
export async function lockInterventionTransitionPolicies(exec: SqlExecutor, organizationId: string) {
  for (const key of [interventionInstrumentKey(organizationId),restorationPolicyKey(organizationId)].sort())
    await exec.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`ue_instrument:${organizationId}:policy:${key}`])
}
const source = (ref: Ref) => `institutional-intervention:${ref.policyVersionId}:${ref.policyContentSha256}`

async function adopted(exec: SqlExecutor, organizationId: string, key: string, versionId?: string) {
  const { rows: [row] } = await exec.query<Version>(`SELECT id::text,content,content_sha256 AS digest,authored_by AS author,
    approved_by AS approver,approval_request_id::text AS request,approved_at::text AS approved
    FROM public.ue_governance_instrument_versions WHERE organization_id=$1 AND instrument_kind='policy' AND instrument_key=$2
      AND approved_at IS NOT NULL AND ($3::uuid IS NULL OR id=$3::uuid) ORDER BY version DESC LIMIT 1`, [organizationId,key,versionId??null])
  if (!row || !row.approver || row.author === row.approver || !Number.isFinite(Date.parse(row.approved)) ||
    instrumentContentHash(row.content) !== row.digest) return refuse('INTERVENTION_TRANSITION_ADOPTED_POLICY_REQUIRED')
  if (!versionId && !(await privateGovernanceCurrentIn(exec,organizationId,key,{id:row.id,contentSha256:row.digest},'current')))
    return refuse('INTERVENTION_TRANSITION_PLAN_STALE')
  const approval = row.request ? await loadIssuanceApproval(exec,organizationId,row.request) : null
  if (!approval || approval.status !== 'satisfied' || approval.subjectType !== 'instrument_version' || approval.subjectId !== row.id ||
    !approval.approvingLines.includes(row.approver)) return refuse('INTERVENTION_TRANSITION_KERNEL_ADOPTION_REQUIRED')
  return row
}

async function priorIntervention(exec: SqlExecutor, organizationId: string, ref: Ref, now: Date) {
  const version = await adopted(exec,organizationId,interventionInstrumentKey(organizationId),ref.policyVersionId)
  const policy = institutionalInterventionSchema.safeParse(version.content)
  if (version.digest !== ref.policyContentSha256 || !policy.success || policy.data.constituentOrganizationId !== organizationId ||
    policy.data.targetMandate?.id !== ref.mandateId) return refuse('INTERVENTION_PREDECESSOR_BINDING_INVALID')
  const target = policy.data.targetMandate
  const { rows: [row] } = await exec.query<{ holder: string; issuer: string; state: string; revoked: string | null; revoker: string | null;
    expires: string; effective:string; instrument: string; scope: {resourceIds?:string[]}; powers: string[] }>(`SELECT principal_user_id AS holder,granted_by AS issuer,status AS state,
    revoked_at::text AS revoked,revoked_by AS revoker,expires_at::text AS expires,effective_at::text AS effective,source_instrument AS instrument,scope,powers
    FROM public.ue_authority_mandates WHERE organization_id=$1 AND id=$2 AND kind='governance_review' FOR SHARE`,[organizationId,ref.mandateId])
  if (!row || row.holder !== target.trusteeUserId || row.instrument !== source(ref) ||
    instrumentContentHash(row.scope) !== instrumentContentHash({resourceIds:target.reviewIds}) ||
    instrumentContentHash(row.powers) !== instrumentContentHash(target.powers)) return refuse('INTERVENTION_PREDECESSOR_MANDATE_INVALID')
  if(!Number.isFinite(Date.parse(row.effective))||!Number.isFinite(Date.parse(row.expires))||Date.parse(row.expires)<=Date.parse(row.effective)||Date.parse(version.approved)>now.getTime())return refuse('INTERVENTION_PREDECESSOR_MANDATE_INVALID')
  const revoked = row.state === 'revoked' && row.revoker && row.revoker!==row.holder && row.revoked && Number.isFinite(Date.parse(row.revoked)) && Date.parse(row.revoked) <= now.getTime()
  const expired = ['active','suspended'].includes(row.state) && !row.revoked && !row.revoker && Number.isFinite(Date.parse(row.expires)) && Date.parse(row.expires) <= now.getTime()
  if (!revoked && !expired) return refuse('INTERVENTION_PREDECESSOR_STILL_EFFECTIVE_OR_UNRESOLVED')
  return { version, policy: policy.data, row, closedBy: revoked ? 'revoked' : 'expired' }
}

/** Called by successor admission before the existing kernel may request or issue any new mandate. */
export async function assertInterventionSuccessorAdmission(exec: SqlExecutor, deps: EnforcementDeps,
  input: { organizationId:string; actorUserId:string; previous:Ref; successor:Ref }) {
  await bindSessionActor(exec,input.actorUserId)
  await lockInterventionTransitionPolicies(exec,input.organizationId)
  const version = await adopted(exec,input.organizationId,restorationPolicyKey(input.organizationId))
  const parsed = institutionalRestorationSchema.safeParse(version.content)
  if (!parsed.success || parsed.data.organizationId !== input.organizationId || parsed.data.purpose !== 'successor' ||
    instrumentContentHash(parsed.data.predecessor) !== instrumentContentHash(input.previous) ||
    instrumentContentHash(parsed.data.successor) !== instrumentContentHash(input.successor)) return refuse('INTERVENTION_SUCCESSOR_PLAN_REQUIRED')
  const prior = await priorIntervention(exec,input.organizationId,input.previous,clock(deps))
  const successor = await adopted(exec,input.organizationId,interventionInstrumentKey(input.organizationId),input.successor.policyVersionId)
  if(!(await privateGovernanceCurrentIn(exec,input.organizationId,interventionInstrumentKey(input.organizationId),
    {id:successor.id,contentSha256:successor.digest},'current')))return refuse('INTERVENTION_SUCCESSOR_POLICY_STALE')
  const policy = institutionalInterventionSchema.safeParse(successor.content)
  if (!policy.success || successor.digest !== input.successor.policyContentSha256 || policy.data.targetMandate?.id !== input.successor.mandateId ||
    policy.data.targetMandate.trusteeUserId === prior.row.holder) return refuse('INTERVENTION_SUCCESSOR_IDENTITY_REQUIRED')
  const parent=(await exec.query<{parent:string|null}>('SELECT parent_id::text AS parent FROM public.organizations WHERE id=$1 FOR SHARE',[input.organizationId])).rows[0]?.parent
  if(parent!==policy.data.parentOrganizationId||parent!==prior.policy.parentOrganizationId)return refuse('INTERVENTION_TRANSITION_PARENT_CHANGED')
  if(Date.parse(version.approved)>clock(deps).getTime()||Date.parse(successor.approved)>clock(deps).getTime())return refuse('INTERVENTION_TRANSITION_ADOPTED_POLICY_REQUIRED')
  await reviewDispositions(exec,input.organizationId,parsed.data.reviewDispositions,prior.policy.targetMandate!.reviewIds,clock(deps),policy.data.targetMandate.reviewIds)
}

async function reviewDispositions(exec: SqlExecutor, org:string, dispositions: Array<{reviewId:string;disposition:string}>, required:string[], now:Date, next:string[] = []) {
  if (instrumentContentHash(dispositions.map(row=>row.reviewId).sort()) !== instrumentContentHash([...required].sort())) return refuse('INTERVENTION_REVIEW_COVERAGE_INCOMPLETE')
  const { rows } = await exec.query<{ id:string; status:string; closed:string|null }>(`SELECT id::text,status,closed_at::text AS closed
    FROM public.ue_authority_reviews WHERE organization_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR SHARE`,[org,required])
  for (const disposition of dispositions) {
    const row = rows.find(row=>row.id===disposition.reviewId)
    if (!row || (disposition.disposition==='closed' && (row.status!=='closed' || !row.closed || !Number.isFinite(Date.parse(row.closed)) || Date.parse(row.closed)>now.getTime())) ||
      (disposition.disposition==='transfer_to_successor' && (row.status!=='open' || row.closed!==null || !next.includes(row.id)))) return refuse('INTERVENTION_REVIEW_DISPOSITION_UNVERIFIED')
  }
  return rows
}

/** Closing a review requires its existing personal exact-scope enforce mandate, never an administrative title. */
export async function readInterventionReviewClosure(exec: SqlExecutor, deps: EnforcementDeps,
  input: { organizationId: string; actorUserId: string; reviewId: string }) {
  requireUuids(input.organizationId, input.reviewId)
  await bindSessionActor(exec, input.actorUserId)
  assertAllowed(await enforceAuthority(exec, deps, { principalUserId: input.actorUserId, organizationId: input.organizationId,
    action: 'review:enforce', resource: { type: 'governance_review', id: input.reviewId, organizationId: input.organizationId } }, { authenticated: true }))
  const row = (await exec.query<{ id: string; status: string; closed: string | null }>(`SELECT id::text,status,closed_at::text AS closed
    FROM public.ue_authority_reviews WHERE organization_id=$1 AND id=$2`, [input.organizationId, input.reviewId])).rows[0]
  if (!row || !['open', 'closed'].includes(row.status) || (row.status === 'closed') !== (row.closed !== null) ||
      (row.closed !== null && !Number.isFinite(Date.parse(row.closed)))) return refuse('INTERVENTION_REVIEW_CLOSURE_UNAVAILABLE')
  return { reviewId: row.id, status: row.status as 'open' | 'closed', closedAt: row.closed === null ? null : new Date(row.closed).toISOString() }
}

export async function closeInterventionReview(exec: SqlExecutor,deps:EnforcementDeps,
  input:{organizationId:string;actorUserId:string;reviewId:string;evidence:string}) {
  requireUuids(input.organizationId, input.reviewId)
  await bindSessionActor(exec,input.actorUserId)
  if (input.evidence.trim().length<10 || input.evidence.length>2000) return refuse('INTERVENTION_REVIEW_CLOSURE_EVIDENCE_REQUIRED')
  assertAllowed(await enforceAuthority(exec,deps,{principalUserId:input.actorUserId,organizationId:input.organizationId,
    action:'review:enforce',resource:{type:'governance_review',id:input.reviewId,organizationId:input.organizationId}},{authenticated:true}))
  const {rows}=await exec.query(`UPDATE public.ue_authority_reviews SET status='closed',closed_at=statement_timestamp()
    WHERE organization_id=$1 AND id=$2 AND status='open' AND closed_at IS NULL RETURNING id`,[input.organizationId,input.reviewId])
  if(rows.length!==1)return refuse('INTERVENTION_REVIEW_ALREADY_CLOSED_OR_MISSING')
  await auditAuthorityMutation(exec,{organizationId:input.organizationId,action:'review.intervention_closed',resourceType:'ue_authority_reviews',
    resourceId:input.reviewId,details:{evidenceSha256:instrumentContentHash(input.evidence)}})
  return readInterventionReviewClosure(exec, deps, input)
}

export async function recordInterventionTransition(exec:SqlExecutor,deps:EnforcementDeps,
  input:{organizationId:string;actorUserId:string;transitionVersionId:string;transitionContentSha256:string},audit:AppointmentAudit) {
  await bindSessionActor(exec,input.actorUserId)
  await lockInterventionTransitionPolicies(exec,input.organizationId)
  const version=await adopted(exec,input.organizationId,restorationPolicyKey(input.organizationId))
  const parsed=institutionalRestorationSchema.safeParse(version.content)
  if(!parsed.success||version.id!==input.transitionVersionId||version.digest!==input.transitionContentSha256||parsed.data.organizationId!==input.organizationId)return refuse('INTERVENTION_TRANSITION_PLAN_STALE')
  const plan=parsed.data,now=clock(deps)
  if(plan.recorderUserId!==input.actorUserId||[version.author,version.approver,...plan.officeMandates.map(row=>row.holderUserId)].includes(input.actorUserId))return refuse('INTERVENTION_TRANSITION_INDEPENDENT_RECORDER_REQUIRED')
  const oldVersion=await adopted(exec,input.organizationId,interventionInstrumentKey(input.organizationId),plan.predecessor.policyVersionId)
  const oldPolicy=institutionalInterventionSchema.parse(oldVersion.content)
  const rawOld=(await exec.query<{issuer:string}>('SELECT granted_by AS issuer FROM public.ue_authority_mandates WHERE organization_id=$1 AND id=$2',[input.organizationId,plan.predecessor.mandateId])).rows[0]
  if(!rawOld||[rawOld.issuer,oldPolicy.targetMandate?.trusteeUserId].includes(input.actorUserId))return refuse('INTERVENTION_TRANSITION_INDEPENDENT_RECORDER_REQUIRED')
  const nextVersion=plan.successor?await adopted(exec,input.organizationId,interventionInstrumentKey(input.organizationId),plan.successor.policyVersionId):null
  const nextTarget=nextVersion?institutionalInterventionSchema.parse(nextVersion.content).targetMandate:null
  if(nextTarget?.trusteeUserId===input.actorUserId)return refuse('INTERVENTION_TRANSITION_INDEPENDENT_RECORDER_REQUIRED')
  await lockAuthorityReadSet(exec,{organizationId:input.organizationId,principalUserId:input.actorUserId,
    relatedPrincipalIds:[version.author,version.approver,rawOld.issuer,oldPolicy.targetMandate!.trusteeUserId,...(nextTarget?[nextTarget.trusteeUserId]:[]),...plan.officeMandates.map(row=>row.holderUserId)],
    resourceIds:[plan.recorderMandateId,version.id,...(nextTarget?[nextTarget.id]:[]),...plan.reviewDispositions.map(row=>row.reviewId),plan.predecessor.mandateId,...plan.officeMandates.map(row=>row.mandateId)]})
  await exec.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`ue_instrument:${input.organizationId}:policy:${restorationPolicyKey(input.organizationId)}`])
  await exec.query(`SELECT id FROM public.ue_governance_instrument_versions WHERE organization_id=$1 AND instrument_kind='policy'
    AND instrument_key=$2 FOR SHARE`,[input.organizationId,restorationPolicyKey(input.organizationId)])
  if((await adopted(exec,input.organizationId,restorationPolicyKey(input.organizationId))).id!==version.id)return refuse('INTERVENTION_TRANSITION_PLAN_STALE')
  const principal=await loadAuthorityFacts(exec,deps.memberships,{organizationId:input.organizationId,principalUserId:input.actorUserId,authenticated:true,now})
  const recorder=principal.mandates.find(m=>m.id===plan.recorderMandateId)
  const memberships=principal.memberships.filter(m=>m.userId===input.actorUserId&&m.organizationId===input.organizationId)
  const recusals=(await exec.query(`SELECT 1 FROM public.ue_authority_recusals WHERE organization_id=$1 AND principal_user_id=$2
    AND resource_id=ANY($3::uuid[]) AND ${ACTIVE_RECUSAL_SQL}`,[input.organizationId,input.actorUserId,[version.id,...plan.reviewDispositions.map(row=>row.reviewId)]])).rows
  if(Date.parse(version.approved)>now.getTime()||memberships.length!==1||memberships[0].status!=='active'||recusals.length||
    !recorder||recorder.kind!=='executive_office'||!recorder.powers.includes('approve')||!recorder.acceptedAt||
    instrumentContentHash(recorder.scope)!==plan.recorderScopeSha256||!assessMandate(recorder,input.organizationId,now).effective)
    return refuse('INTERVENTION_TRANSITION_OFFICE_AUTHORITY_REQUIRED')
  const prior=await priorIntervention(exec,input.organizationId,plan.predecessor,now)
  const parent=(await exec.query<{parent:string|null}>('SELECT parent_id::text AS parent FROM public.organizations WHERE id=$1 FOR SHARE',[input.organizationId])).rows[0]?.parent
  if(parent!==prior.policy.parentOrganizationId)return refuse('INTERVENTION_TRANSITION_PARENT_CHANGED')
  let nextIds:string[]=[]
  let successorFacts:{id:string;holder:string;acceptedAt:string;sourceInstrument:string;scope:unknown;powers:readonly string[]}|null=null
  if(plan.successor){
    await assertInterventionSuccessorAdmission(exec,deps,{organizationId:input.organizationId,actorUserId:input.actorUserId,previous:plan.predecessor,successor:plan.successor})
    const next=await adopted(exec,input.organizationId,interventionInstrumentKey(input.organizationId),plan.successor.policyVersionId)
    const successor=institutionalInterventionSchema.parse(next.content).targetMandate!
    const issued=(await loadHolderMandates(exec,input.organizationId,successor.trusteeUserId)).find(m=>m.id===successor.id)
    if(!issued||!assessMandate(issued,input.organizationId,now).effective||!issued.acceptedAt||issued.kind!=='governance_review'||issued.sourceInstrument!==source(plan.successor)||instrumentContentHash(issued.scope)!==instrumentContentHash({resourceIds:successor.reviewIds})||instrumentContentHash(issued.powers)!==instrumentContentHash(successor.powers))return refuse('INTERVENTION_SUCCESSOR_ACCEPTANCE_REQUIRED')
    const members=(await deps.memberships(exec,input.organizationId,[successor.trusteeUserId])).filter(m=>m.userId===successor.trusteeUserId&&m.organizationId===input.organizationId)
    if(members.length!==1||members[0].status!=='active')return refuse('INTERVENTION_SUCCESSOR_ACCEPTANCE_REQUIRED')
    successorFacts={id:issued.id,holder:issued.principalUserId,acceptedAt:issued.acceptedAt!.toISOString(),sourceInstrument:issued.sourceInstrument,scope:issued.scope,powers:issued.powers}
    nextIds=successor.reviewIds
  }
  const reviews=await reviewDispositions(exec,input.organizationId,plan.reviewDispositions,prior.policy.targetMandate!.reviewIds,now,nextIds)
  const {rows:trusteeships}=await exec.query<{id:string;status:string;trustee:string;endRequest:string|null;ended:string|null;suspended:string[];restored:string[];revoked:string[]}>(`SELECT id::text,status,trustee_user_id AS trustee,end_approval_request_id::text AS "endRequest",ended_at::text AS ended,
    suspended_mandate_ids::text[] AS suspended,restored_mandate_ids::text[] AS restored,revoked_mandate_ids::text[] AS revoked
    FROM public.ue_governance_trusteeships WHERE organization_id=$1 AND (status IN ('pending','active') OR source_instrument=$2) ORDER BY id FOR SHARE`,[input.organizationId,source(plan.predecessor)])
  if(trusteeships.some(row=>row.status!=='ended'))return refuse('INTERVENTION_TRUSTEESHIP_ENDING_REQUIRED')
  const suspended=[...new Set(trusteeships.flatMap(row=>row.suspended))].sort()
  if(instrumentContentHash(suspended)!==instrumentContentHash([...plan.suspendedMandateIds].sort())||
    trusteeships.some(row=>instrumentContentHash([...new Set([...row.restored,...row.revoked])].sort())!==instrumentContentHash([...row.suspended].sort())))return refuse('INTERVENTION_SUSPENDED_MANDATE_RECONCILIATION_REQUIRED')
  if(trusteeships.length){
    const restored=[...new Set(trusteeships.flatMap(row=>row.restored))].sort()
    const revoked=[...new Set(trusteeships.flatMap(row=>row.revoked))].sort()
    if(restored.some(id=>revoked.includes(id))||instrumentContentHash(restored)!==instrumentContentHash(plan.officeMandates.map(row=>row.mandateId).sort()))
      return refuse('INTERVENTION_RESTORED_OFFICE_COVERAGE_REQUIRED')
    for(const trusteeship of trusteeships){
      const ending=trusteeship.endRequest?await loadIssuanceApproval(exec,input.organizationId,trusteeship.endRequest):null
      if(!trusteeship.ended||!Number.isFinite(Date.parse(trusteeship.ended))||Date.parse(trusteeship.ended)>now.getTime()||!ending||ending.status!=='satisfied'||
        ending.subjectType!=='trusteeship_end'||ending.subjectId!==trusteeship.id||!ending.approvingLines.some(line=>line!==trusteeship.trustee))
        return refuse('INTERVENTION_TRUSTEESHIP_ENDING_AUTHORITY_REQUIRED')
    }
    const ended=(await exec.query<{id:string;status:string;revoked:string|null;revoker:string|null}>(`SELECT id::text,status,revoked_at::text AS revoked,revoked_by AS revoker
      FROM public.ue_authority_mandates WHERE organization_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR SHARE`,[input.organizationId,revoked])).rows
    if(ended.length!==revoked.length||ended.some(row=>row.status!=='revoked'||!row.revoker||!row.revoked||!Number.isFinite(Date.parse(row.revoked))||Date.parse(row.revoked)>now.getTime()))
      return refuse('INTERVENTION_REVOKED_MANDATE_FACTS_REQUIRED')
  }
  const offices=[]
  for(const expected of plan.officeMandates){
    const office=(await loadHolderMandates(exec,input.organizationId,expected.holderUserId)).find(m=>m.id===expected.mandateId)
    const members=(await deps.memberships(exec,input.organizationId,[expected.holderUserId])).filter(m=>m.userId===expected.holderUserId&&m.organizationId===input.organizationId)
    if(!office||office.kind!=='executive_office'||!office.acceptedAt||instrumentContentHash(office.scope)!==expected.scopeSha256||!assessMandate(office,input.organizationId,now).effective||
      (members.length!==1||members[0].status!=='active'))return refuse('INTERVENTION_RESTORED_OFFICE_ACCEPTANCE_REQUIRED')
    offices.push({id:office.id,holder:office.principalUserId,acceptedAt:office.acceptedAt.toISOString()})
  }
  const facts=instrumentContentHash({recorder:{id:recorder.id,scope:recorder.scope,acceptedAt:recorder.acceptedAt!.toISOString()},predecessor:plan.predecessor,closedBy:prior.closedBy,reviews,trusteeships,offices,successor:plan.successor??null,successorFacts})
  const key=`${RESTORATION_RECEIPT_PREFIX}${plan.predecessor.mandateId}`
  const history=await readInstrumentHistory(exec,{organizationId:input.organizationId,kind:'policy',key})
  if(history.versions.length){
    const row=history.versions[0],receipt=institutionalRestorationReceiptSchema.safeParse(row.content)
    if(history.versions.length!==1||!receipt.success||row.authoredBy!==input.actorUserId||row.approvalRequestId!==null||row.approvedAt!==null||
      row.contentSha256!==instrumentContentHash(row.content)||receipt.data.organizationId!==input.organizationId||receipt.data.recorderUserId!==input.actorUserId||receipt.data.predecessorMandateId!==plan.predecessor.mandateId||receipt.data.transitionContentSha256!==version.digest||receipt.data.purpose!==plan.purpose||receipt.data.transitionVersionId!==version.id||receipt.data.observedFactsSha256!==facts)return refuse('INTERVENTION_TRANSITION_RECEIPT_RECONCILIATION_REQUIRED')
    return{receiptId:row.id,receiptKey:key,replayed:true,grantsAuthority:false as const}
  }
  const receipt=await appendInstrumentVersion(exec,deps,{organizationId:input.organizationId,authorUserId:input.actorUserId,kind:'policy',key,
    approval:RESTORATION_RECEIPT_MODE,content:{schema:'ue.institutional-restoration.receipt.v1',organizationId:input.organizationId,
      transitionVersionId:version.id,transitionContentSha256:version.digest,predecessorMandateId:plan.predecessor.mandateId,
      purpose:plan.purpose,observedFactsSha256:facts,observedAt:now.toISOString(),recorderUserId:input.actorUserId,grantsAuthority:false}},audit)
  return{receiptId:receipt.versionId,receiptKey:key,replayed:false,grantsAuthority:false as const}
}
