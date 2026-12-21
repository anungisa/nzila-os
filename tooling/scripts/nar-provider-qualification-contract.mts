import { z } from 'zod'
const lease=z.union([z.strictObject({decisionId:z.uuid(),leaseId:z.uuid()}),z.strictObject({decisionId:z.uuid(),leaseId:z.uuid(),recoveryAttemptId:z.uuid(),recoveryGeneration:z.number().int().min(1).max(3)})])
const nativeSettlement=z.strictObject({contract:z.literal('ue.nar.native-settlement-qualification.v1'),canonicalDatabaseName:z.string().regex(/^ue_nar_qualification_[a-z0-9_]{1,40}$/),platformDatabaseName:z.string().regex(/^ue_nar_qualification_[a-z0-9_]{1,40}$/),fixtureOrganizationId:z.uuid(),maxNewObjects:z.literal(2),cases:z.array(z.strictObject({id:z.enum(['ledger_failure_orphan','same_decision_concurrency']),decisionId:z.uuid(),envelope:z.unknown(),lease})).length(2)}).refine(p=>new Set(p.cases.map(c=>c.id)).size===2&&new Set(p.cases.map(c=>c.decisionId)).size===2&&p.canonicalDatabaseName!==p.platformDatabaseName)
const scenario=z.enum(['create_locked','existing_locked_retry','existing_unlocked_refusal','same_path_wrong_content','short_retention','missing_hold','provider_outage','exact_historical_key_version','disabled_historical_key'])
export const REQUIRED_NAR_PROVIDER_SCENARIOS=scenario.options
export const NAR_NATIVE_PROVIDER_RETENTION_YEARS=7
/** The full gate names observations, rather than allowing an owner to redefine success. */
export const NAR_PROVIDER_SCENARIO_CONTRACTS={
 create_locked:{mode:'create_only',expected:'verified',expectedReason:null},
 existing_locked_retry:{mode:'create_only',expected:'verified',expectedReason:null},
 existing_unlocked_refusal:{mode:'create_only',expected:'conflict',expectedReason:'PROVIDER_OBJECT_POLICY_UNLOCKED'},
 same_path_wrong_content:{mode:'create_only',expected:'conflict',expectedReason:'NAR_IMMUTABLE_STORAGE_CONTENT_UNVERIFIED'},
 short_retention:{mode:'read_only',expected:'conflict',expectedReason:'PROVIDER_OBJECT_RETENTION_TOO_SHORT'},
 missing_hold:{mode:'read_only',expected:'conflict',expectedReason:'PROVIDER_OBJECT_LEGAL_HOLD_MISSING'},
 provider_outage:{mode:'read_only',expected:'unavailable',expectedReason:'PROVIDER_OBJECT_READ_UNAVAILABLE'},
 exact_historical_key_version:{mode:'read_only',expected:'verified',expectedReason:null},
 disabled_historical_key:{mode:'read_only',expected:'unavailable',expectedReason:'NAR_EXACT_CREDENTIAL_UNAVAILABLE'},
} as const
export const narProviderQualificationPlanSchema=z.strictObject({contract:z.literal('ue.nar.provider-recovery-qualification.v1'),candidate:z.string().regex(/^[a-f0-9]{40}$/),
 authorizationReference:z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_.\/-]{2,199}$/),expiresAt:z.iso.datetime(),
 account:z.string().regex(/^[a-z0-9]{3,24}$/),container:z.string().regex(/^ue-nar-qualification-[a-z0-9-]{1,40}$/),fixtureOrganizationId:z.uuid(),
 acceptsNonDisposableImmutableObjects:z.literal(true),retentionYears:z.number().int().min(1).max(100),maxNewObjects:z.number().int().min(0).max(9),
 nativeSettlement:nativeSettlement.optional(),
 cases:z.array(z.strictObject({id:scenario,mode:z.enum(['create_only','read_only']),expected:z.enum(['verified','conflict','unavailable']),expectedReason:z.string().regex(/^[A-Z][A-Z0-9_]{2,127}$/).nullable().optional(),envelope:z.unknown()})).min(1).max(9)
}).refine(p=>new Set(p.cases.map(c=>c.id)).size===p.cases.length)

export function admitNarProviderQualificationPlan(value:unknown,now=Date.now()) {
 const plan=narProviderQualificationPlanSchema.parse(value)
 const lifetime=Date.parse(plan.expiresAt)-now
 if(lifetime<=0||lifetime>86400000)throw Error('CURRENT_BOUNDED_OWNER_AUTHORITY_REQUIRED')
 if(plan.cases.filter(c=>c.mode==='create_only').length+(plan.nativeSettlement?.maxNewObjects??0)>plan.maxNewObjects)throw Error('OWNER_OBJECT_BUDGET_EXCEEDED')
 if(plan.nativeSettlement&&plan.nativeSettlement.fixtureOrganizationId!==plan.fixtureOrganizationId)throw Error('NATIVE_FIXTURE_SCOPE_REQUIRED')
 for(const c of plan.cases){const e=c.envelope as {record?:{organizationId?:string;decisionType?:string;resourceType?:string}}
  if(e.record?.organizationId!==plan.fixtureOrganizationId||e.record.decisionType!=='nar.provider.qualification'||e.record.resourceType!=='qualification')throw Error('SYNTHETIC_OWNED_RECORD_REQUIRED')
 }
 return plan
}
/** A subset receipt remains a component observation; it cannot satisfy the composite provider/native gate. */
export function requireCompleteNarProviderQualification(plan:ReturnType<typeof admitNarProviderQualificationPlan>){
 if(!plan.nativeSettlement||plan.cases.length!==REQUIRED_NAR_PROVIDER_SCENARIOS.length||REQUIRED_NAR_PROVIDER_SCENARIOS.some(id=>!plan.cases.some(c=>c.id===id)))throw Error('COMPLETE_PROVIDER_AND_NATIVE_SCENARIOS_REQUIRED')
 if(plan.retentionYears!==NAR_NATIVE_PROVIDER_RETENTION_YEARS)throw Error('EXACT_OWNER_PROVIDER_POLICY_REQUIRED')
 for(const c of plan.cases){const required=NAR_PROVIDER_SCENARIO_CONTRACTS[c.id]
  if(c.mode!==required.mode||c.expected!==required.expected||c.expectedReason!==required.expectedReason)throw Error('FIXED_PROVIDER_SCENARIO_OBSERVATION_REQUIRED')
 }
 return plan
}
