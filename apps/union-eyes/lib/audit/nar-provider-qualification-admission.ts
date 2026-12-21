/** Bounded native qualification hook. Owner scope supplements the real producer/lease admission; it never replaces it. */
import { isDeepStrictEqual } from 'node:util'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { getDecisionType, type DecisionProofAdapterRequest, type DecisionRecord } from '@nzila/decision-core'
import { admitNarProviderQualificationPlan } from '../../../../tooling/scripts/nar-provider-qualification-contract.mjs'
import { withSystemContext } from '@/lib/db/system-transaction-scope'
import { getActiveSystemDb } from '@/db/system-context-storage'
import { databaseResultRows } from '@/lib/db/result-rows'
import { assertDecisionProofSigningAdmission, type DecisionProofSigningLease } from './decision-proof-signing-admission'
import { readPlatformDecisionEnvelope } from './platform-decision-obligation'

const leaseSchema = z.union([
  z.strictObject({ decisionId:z.uuid(), leaseId:z.uuid() }),
  z.strictObject({ decisionId:z.uuid(), leaseId:z.uuid(), recoveryAttemptId:z.uuid(), recoveryGeneration:z.number().int().min(1).max(3) }),
])
const databaseName = z.string().regex(/^ue_nar_qualification_[a-z0-9_]{1,40}$/)
const nativeSchema = z.strictObject({
  contract:z.literal('ue.nar.native-settlement-qualification.v1'),canonicalDatabaseName:databaseName,platformDatabaseName:databaseName,
  fixtureOrganizationId:z.uuid(),maxNewObjects:z.literal(2),
  cases:z.array(z.strictObject({ id:z.enum(['ledger_failure_orphan','same_decision_concurrency']),decisionId:z.uuid(),envelope:z.unknown(),lease:leaseSchema })).length(2),
}).superRefine((value,ctx)=>{
  if(value.canonicalDatabaseName===value.platformDatabaseName||new Set(value.cases.map(c=>c.id)).size!==2||new Set(value.cases.map(c=>c.decisionId)).size!==2)
    ctx.addIssue({code:'custom',message:'Distinct finite databases, scenarios and decisions are required.'})
})
export class NarProviderQualificationAdmissionError extends Error {
  constructor(readonly code:string) { super(code); this.name='NarProviderQualificationAdmissionError' }
}
const refuse=(code:string):never=>{throw new NarProviderQualificationAdmissionError(code)}
export interface NarProviderQualificationAdmission {
  admit(lease:DecisionProofSigningLease,decision:DecisionRecord,context:DecisionProofAdapterRequest):Promise<void>
  aroundProvider<T>(lease:DecisionProofSigningLease,decision:DecisionRecord,context:DecisionProofAdapterRequest,operation:()=>Promise<T>):Promise<T>
}

/** The CLI supplies its verified checkout candidate. Every invocation re-admits the captured owner plan and reads native authority afresh. */
export function createNarProviderQualificationAdmission(value:unknown,expectedCandidate:string):NarProviderQualificationAdmission {
  z.string().regex(/^[a-f0-9]{40}$/).parse(expectedCandidate)
  const captured:unknown=structuredClone(value)
  function scope() {
    const owner=admitNarProviderQualificationPlan(captured)
    if(owner.candidate!==expectedCandidate)refuse('NAR_QUALIFICATION_CANDIDATE_MISMATCH')
    const native=nativeSchema.parse((owner as {nativeSettlement?:unknown}).nativeSettlement)
    if(native.fixtureOrganizationId!==owner.fixtureOrganizationId)refuse('NAR_QUALIFICATION_ORGANIZATION_MISMATCH')
    for(const scenario of native.cases){
      const parsed=readPlatformDecisionEnvelope(scenario.envelope)
      if(parsed.kind!=='envelope'||parsed.envelope.decisionId!==scenario.decisionId||scenario.lease.decisionId!==scenario.decisionId||
        parsed.envelope.decision.organizationId!==native.fixtureOrganizationId||!['union.grievance.intake.submitted','union.case.escalated'].includes(parsed.envelope.decisionType))
        refuse('NAR_QUALIFICATION_DECLARED_PRODUCER_REQUIRED')
    }
    return {owner,native}
  }
  scope() // Refuse an invalid owner plan before returning any runtime hook.
  const admit=async(lease:DecisionProofSigningLease,decision:DecisionRecord,context:DecisionProofAdapterRequest):Promise<void>=>{
    const {native}=scope(),identity=leaseSchema.parse(lease)
    if(getActiveSystemDb())refuse('NAR_QUALIFICATION_COMMITTED_LEASE_REQUIRED')
    const scenario=native.cases.find(c=>c.decisionId===decision.id)
    if(!scenario)return refuse('NAR_QUALIFICATION_DECLARED_LEASE_REQUIRED')
    if(decision.organizationId!==native.fixtureOrganizationId||identity.decisionId!==decision.id||!isDeepStrictEqual(identity,scenario.lease))
      refuse('NAR_QUALIFICATION_DECLARED_LEASE_REQUIRED')
    const parsed=readPlatformDecisionEnvelope(scenario.envelope)
    if(parsed.kind!=='envelope'||parsed.envelope.decisionId!==scenario.decisionId||!isDeepStrictEqual(parsed.envelope.decision,decision)||
      context.decisionType!==parsed.envelope.decisionType||context.actionType!==parsed.envelope.actionType||!isDeepStrictEqual(context.entry,getDecisionType(parsed.envelope.decisionType)))
      refuse('NAR_QUALIFICATION_DECLARED_PRODUCER_REQUIRED')
    const rows=await withSystemContext(async tx=>databaseResultRows<{database:string;role:string;version:string}>(await tx.execute(sql`SELECT current_database() AS database,
      coalesce(nullif(current_setting('role',true),'none'),session_user) AS role,current_setting('server_version_num') AS version`)))
    if(rows.length!==1||rows[0].database!==native.canonicalDatabaseName||rows[0].role!=='union_eyes_system'||!/^16\d{4}$/.test(rows[0].version))
      refuse('NAR_QUALIFICATION_OWNED_NATIVE_DATABASE_REQUIRED')
    await assertDecisionProofSigningAdmission(identity,decision,context)
    scope() // A slow native read may cross the finite owner deadline.
  }
  return Object.freeze({admit,aroundProvider:async<T>(lease:DecisionProofSigningLease,decision:DecisionRecord,context:DecisionProofAdapterRequest,operation:()=>Promise<T>):Promise<T>=>{
    await admit(lease,decision,context)
    try { return await operation() }
    finally { await admit(lease,decision,context) }
  }})
}
