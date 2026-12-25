import { compileInstrumentApprovalInstallationSql } from '../../../db/auth/instrument-approval-authority'
/** Actual kernel/source SQL on an isolated component engine. Canonical hashed
 * session fixture and real audit writers; no canned authorization decisions.
 * Installation uses the component operator; transferred relation custody does not
 * prove genuine restricted-installer/current-constructor admission.
 */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { generateDrizzleJson, generateMigration } from 'drizzle-kit/api'
import { freshDb, kit, minutesAgo, daysAhead } from '../../../db/__tests__/authority-kernel-testkit'
import { ORG, ORG_B, U } from '../../../db/__tests__/authority-kernel-harness'
import { CASE_DOMAIN_ROW_CURRENT_BODY } from '../../../db/auth/case-primary-domain-guards'
import { compileCaseDecisionJsonSql } from '../../../db/auth/case-decision-json-source'
import { compileDecisionProofRecoveryAuthoritySql } from '../../../db/auth/decision-proof-recovery-authority'
import { compileGuardFunction } from '../../../db/auth/physical-guard-catalog'
import { PROOF_RECOVERY_GUARDS, PROOF_ORIGINAL_ATTEMPT_HISTORY_GUARD } from '../../../db/auth/decision-proof-recovery-guards'
import { decisionProofObligations } from '../../../db/schema/decision-proof-obligations-schema'
import * as recoverySchema from '../../../db/schema/decision-proof-recovery-schema'
import { draftIssuanceRule, changeMandate } from '../../authority/store/lifecycle'
import { recordApprovalDecision } from '../../authority/store/mutations'
import { appendInstrumentVersion, approveInstrumentVersion } from '../../authority/store/governance-instruments'
import { asRlsTx } from '../../authority/store/audit'
import { appendCanonicalAuditLog } from '../canonical-audit-chain'
import { enqueueDecisionProof } from '../decision-proof-registry'
import { authorizePlatformDecision } from '../platform-decision-obligation'
import type { SqlExecutor } from '../../authority/store/executor'
import type { ProofRecoveryInput } from '../decision-proof-recovery-contract'

export async function recoveryFixture(installStorage: (db: Awaited<ReturnType<typeof freshDb>>) => Promise<void>, options: { failure?: string; generations?: number; attempts?: number; forwardRecovery?: boolean } = {}) {
  const db = await freshDb({ canonicalAudit: true }), k = kit(db), claimId = randomUUID()
  try {
  const producerActor = U.steward
  const envelope = authorizePlatformDecision('union.case.escalated', claimId, {
    organizationId: ORG, resourceId: claimId, actionType: 'case:escalate',
    actor: { id: producerActor, type: 'user', authorityScope: ['case:escalate'] }, authorityScope: ['case:escalate'],
    input: { caseId: claimId, reason: 'Synthetic component fixture escalation' },
    policy: { id: 'labour.case.escalation', version: '1.0.0', domain: 'labour' },
  }, { operation: 'POST /api/cases/[caseId]/escalate' })
  await k.asAdmin(async () => {
    await db.exec(`CREATE TABLE organizations(id uuid PRIMARY KEY);INSERT INTO organizations VALUES('${ORG}'),('${ORG_B}');
      CREATE FUNCTION public.ue_case_domain_row_current(row_xmin xid) RETURNS boolean LANGUAGE plpgsql VOLATILE AS $guard$${CASE_DOMAIN_ROW_CURRENT_BODY}$guard$;`)
    await db.exec(readFileSync(new URL('../../../db/migrations-platform/0130_decision_proof_obligations.sql', import.meta.url), 'utf8'))
    await db.query('INSERT INTO claims(claim_id,organization_id,member_id) VALUES($1,$2,$3)',[claimId,ORG,U.member])
    await db.exec('GRANT SELECT ON claims TO union_eyes_system')
  })
  await k.as(producerActor)(async tx => {
    await tx.query("UPDATE claims SET status='resolved',resolution_outcome='escalated_to_grievance',metadata=jsonb_build_object('escalationDecisionProof',$2::jsonb) WHERE claim_id=$1",[claimId,JSON.stringify(envelope)])
    await enqueueDecisionProof(tx,{organizationId:ORG,claimId,operation:'escalation',actorId:producerActor},envelope)
  })
  let systemDepth=0
  const system = <T>(work: (tx: SqlExecutor) => Promise<T>) => k.asAdmin(async () => {
    await db.exec('BEGIN');systemDepth++
    try { await db.exec('SET LOCAL ROLE union_eyes_system');const result=await work(db);await db.exec('COMMIT');return result }
    catch(error) { await db.exec('ROLLBACK');throw error } finally {systemDepth--}
  })
  // Retained pre-installation producer state crosses the actual0130 lease/terminal guard.
  // This does not claim execution of twelve original provider attempts.
  await system(tx => tx.query(`UPDATE ue_decision_proof_obligations SET status='processing',attempts=1,
    lease_id=$2,lease_expires_at=clock_timestamp()+interval '5 minutes' WHERE decision_id=$1`,[envelope.decisionId,randomUUID()]))
  await system(tx => tx.query(`UPDATE ue_decision_proof_obligations SET status='quarantined',lease_id=NULL,lease_expires_at=NULL,
    finished_at=clock_timestamp(),failure_code=$2 WHERE decision_id=$1`,[envelope.decisionId,options.failure??'PROVIDER_OBJECT_UNAVAILABLE_RETRY_EXHAUSTED']))
  await k.asAdmin(async()=>{
    await db.exec(readFileSync(new URL('../../../db/migrations-platform/0093_governance_instrument_versions.sql',import.meta.url),'utf8'))
    await db.exec(`ALTER TABLE ue_governance_instrument_versions ENABLE ROW LEVEL SECURITY;ALTER TABLE ue_governance_instrument_versions FORCE ROW LEVEL SECURITY;
      CREATE POLICY component_instrument_tenant ON ue_governance_instrument_versions TO union_eyes_runtime
       USING(organization_id::text=current_setting('app.current_org_id',true)) WITH CHECK(organization_id::text=current_setting('app.current_org_id',true));
      GRANT SELECT,INSERT ON ue_governance_instrument_versions TO union_eyes_runtime;
      GRANT UPDATE(approved_by,approved_at) ON ue_governance_instrument_versions TO union_eyes_runtime;`)
    // Match source-owned relation custody while retaining the explicit component installer.
    await db.exec('ALTER SCHEMA public OWNER TO ue_v2_owner; ALTER TABLE public.ue_decision_proof_obligations OWNER TO ue_v2_owner')
    await db.exec('ALTER TABLE public.ue_governance_instrument_versions OWNER TO ue_v2_owner')
    await db.exec(compileInstrumentApprovalInstallationSql())
    await db.exec(compileCaseDecisionJsonSql())
    if(options.forwardRecovery) {
      await db.exec(readFileSync(new URL('../../../db/migrations-platform/0133_decision_proof_recovery.sql',import.meta.url),'utf8'))
    } else {
    const before=generateDrizzleJson({decisionProofObligations}),after=generateDrizzleJson({decisionProofObligations,...recoverySchema})
    for(const sql of await generateMigration(before,after)) await db.exec(sql)
    await db.exec(compileDecisionProofRecoveryAuthoritySql())
    await installStorage(db)
    const contracts=[PROOF_ORIGINAL_ATTEMPT_HISTORY_GUARD,PROOF_RECOVERY_GUARDS]
    const installed=new Set<string>()
    for(const contract of contracts) for(const fn of contract.functions) {
      if(installed.has(fn.name)) continue
      for(const sql of compileGuardFunction(fn)) await db.exec(sql)
      installed.add(fn.name)
    }
    for(const contract of contracts) for(const trigger of contract.triggers) await db.exec(trigger.definition)
    }
    await db.exec(`ALTER TABLE public.ue_decision_proof_recovery_requests OWNER TO ue_v2_owner;
      ALTER TABLE public.ue_decision_proof_recovery_attempts OWNER TO ue_v2_owner;
      ALTER TABLE public.ue_decision_proof_attempt_events OWNER TO ue_v2_owner;
      ALTER VIEW public.ue_decision_proof_recovery_inventory OWNER TO ue_v2_owner;`)
    for(const name of ['ue_decision_proof_obligation_guard',...PROOF_ORIGINAL_ATTEMPT_HISTORY_GUARD.functions.map(fn=>fn.name),...PROOF_RECOVERY_GUARDS.functions.map(fn=>fn.name)])
      await db.exec(`ALTER FUNCTION public.${name}() OWNER TO ue_v2_owner`)
  })
  const ruleId=await k.as(U.president)(tx=>draftIssuanceRule(tx,k.deps,{organizationId:ORG,domain:'governance_review',operation:'issue',
    issuerCapacities:['executive'],allowedPowers:['recover_proof'],maxTermDays:30,requiresAcceptance:true,requiredIndependentApprovals:1,
    draftedBy:U.president,sourceInstrument:'Synthetic component recovery instrument; not institutional adoption'}))
  await k.adoptRule(ruleId,'Synthetic adopted component recovery instrument')
  const authorityMandateId=await k.grantMandate('governance_review',U.reviewer,['recover_proof'],{scope:{resourceIds:[envelope.decisionId]},effectiveAt:minutesAgo(5),expiresAt:daysAhead(1)})
  const policyContent={schema:'ue.proof-recovery-policy.v1' as const,organizationId:ORG,
    allowedFailureClasses:['transient_provider','signing_key_unavailable','transient_ledger','unknown_exhausted'],
    maxRecoveryGenerations:options.generations??2,maxAttemptsPerRecovery:options.attempts??1,authorizationMinutes:60,
    approverIds:[U.vp,U.treasurer].sort()}
  const adoptPolicy=async(content:typeof policyContent)=>{
    const saved=await k.as(U.president)(tx=>appendInstrumentVersion(tx,k.deps,{organizationId:ORG,authorUserId:U.president,kind:'policy',key:'proof-recovery',
    content,sourceInstrument:'Synthetic component policy',approval:'kernel',namedApproverIds:[U.vp]}, entry=>appendCanonicalAuditLog(asRlsTx(tx),entry).then(()=>undefined)))
  await k.as(U.vp)(tx=>recordApprovalDecision(tx,k.deps,{organizationId:ORG,approvalRequestId:saved.approvalRequestId!,approverUserId:U.vp,decision:'approved'}))
  await k.as(U.vp)(tx=>approveInstrumentVersion(tx,k.deps,{organizationId:ORG,actorUserId:U.vp,kind:'policy',key:'proof-recovery',versionId:saved.versionId,approval:'kernel'},entry=>appendCanonicalAuditLog(asRlsTx(tx),entry).then(()=>undefined)))
    return saved
  }
  const policy=await adoptPolicy(policyContent)
  const input=(over:Partial<ProofRecoveryInput>={}):ProofRecoveryInput=>({operationId:randomUUID(),envelopeDigest:envelope.envelopeDigest,baseGeneration:0,
    expectedFailureCode:options.failure??'PROVIDER_OBJECT_UNAVAILABLE_RETRY_EXHAUSTED',policyVersionId:policy.versionId,
    purpose:'provider_restored',evidenceReference:'component:provider-restored',...over})
  const review=async(approvalRequestId:string)=>{
    for(const approverUserId of [U.vp,U.treasurer]) await k.as(approverUserId)(tx=>recordApprovalDecision(tx,k.deps,{organizationId:ORG,approvalRequestId,approverUserId,decision:'approved'}))
  }
  const revokeAuthority=async()=>{
    const id=await k.as(U.president)(tx=>draftIssuanceRule(tx,k.deps,{organizationId:ORG,domain:'governance_review',operation:'revoke',
      issuerCapacities:['executive'],allowedPowers:[],maxTermDays:null,requiresAcceptance:false,requiredIndependentApprovals:0,
      draftedBy:U.president,sourceInstrument:'Synthetic component revocation instrument'}))
    await k.adoptRule(id,'Synthetic adopted component revocation instrument')
    await k.as(U.president)(tx=>changeMandate(tx,k.deps,{organizationId:ORG,issuerUserId:U.president,mandateId:authorityMandateId,change:'revoke'}))
  }
  return {db,k,system,systemDepth:()=>systemDepth,org:ORG,foreignOrg:ORG_B,U,claimId,envelope,policy,policyContent,adoptPolicy,authorityMandateId,input,review,revokeAuthority,actor:{organizationId:ORG,userId:U.reviewer}}
  } catch(error) { await db.close();throw error }
}
