/** Opt-in actual provider settlement scope. Qualification evidence never grants current recovery/signing authority. */
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {z} from 'zod'
import {UE_TEST_ORGS} from '../../tests/fixtures/test-orgs'
import {VIEWPORT_PROFILES} from './viewport-profile'
import {narProviderQualificationPlanSchema,requireCompleteNarProviderQualification} from '../../../../tooling/scripts/nar-provider-qualification-contract.mjs'
const digest=z.string().regex(/^[a-f0-9]{64}$/),sha=z.string().regex(/^[a-f0-9]{40}$/),privatePath=z.string().startsWith('/').max(4096)
export const servedSettlementBindingSchema=z.strictObject({ownerPlanPath:privatePath,ownerPlanSha256:digest})
const evidence=z.strictObject({planPath:privatePath,planSha256:digest,providerReceiptPath:privatePath,providerReceiptSha256:digest,nativeReceiptPath:privatePath,nativeReceiptSha256:digest})
export const servedSettlementOwnerSchema=z.strictObject({schema:z.literal('ue.proof-recovery-served-settlement-owner.v1'),candidate:sha,
 artifactId:z.string().min(1).max(255),viewportProfile:z.enum(VIEWPORT_PROFILES),sourcePlanSha256:digest,databaseFingerprint:digest,containerId:digest,
 organizationId:z.literal(UE_TEST_ORGS.primary.id),authorizationReference:z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:_.\/-]{2,199}$/),
 expiresAt:z.iso.datetime(),account:z.string().regex(/^[a-z0-9]{3,24}$/),container:z.string().regex(/^ue-nar-qualification-[a-z0-9-]{1,40}$/),
 platformDatabaseName:z.string().regex(/^ue_nar_qualification_[a-z0-9_]{1,40}$/),platformPrincipal:z.string().regex(/^ue_nar_qualification_[a-z0-9_]{1,40}$/),
 acceptsNonDisposableImmutableObjects:z.literal(true),maxNewObjects:z.literal(2),providerQualification:evidence,
 decisions:z.array(z.strictObject({decisionId:z.uuid(),claimId:z.uuid(),envelopeDigest:digest})).length(2),
}).refine(p=>new Set(p.decisions.map(d=>d.decisionId)).size===2)
export type ServedSettlementOwner=z.infer<typeof servedSettlementOwnerSchema>
export function assertServedSettlementOwner(value:unknown,manifest:{gitSha:string;artifactId:string;viewportProfile:string;sourcePlanSha256:string;databaseFingerprint:string;containerId:string;producerFixtures:{en:{decisionId:string;claimId:string;envelopeDigest:string};fr:{decisionId:string;claimId:string;envelopeDigest:string}}},now=Date.now()){
 const owner=servedSettlementOwnerSchema.parse(value),remaining=Date.parse(owner.expiresAt)-now
 assert.ok(remaining>0&&remaining<=86400000,'CURRENT_BOUNDED_SERVED_SETTLEMENT_OWNER_REQUIRED')
 assert.equal(owner.candidate,manifest.gitSha)
 for(const field of ['artifactId','viewportProfile','sourcePlanSha256','databaseFingerprint','containerId']as const)assert.equal(owner[field],manifest[field],'EXACT_SERVED_SETTLEMENT_'+field)
 for(const producer of [manifest.producerFixtures.en,manifest.producerFixtures.fr])assert.deepEqual(owner.decisions.find(d=>d.decisionId===producer.decisionId),{decisionId:producer.decisionId,claimId:producer.claimId,envelopeDigest:producer.envelopeDigest},'EXACT_DECLARED_SERVED_PRODUCER_REQUIRED')
 return owner
}
const object=(v:unknown)=>{assert.ok(v&&typeof v==='object'&&!Array.isArray(v));return v as Record<string,unknown>}
export function assertPassedServedProviderQualification(owner:ServedSettlementOwner,value:{plan:unknown;provider:unknown[];native:unknown[]}){
 const plan=requireCompleteNarProviderQualification(narProviderQualificationPlanSchema.parse(value.plan))
 assert.equal(plan.candidate,owner.candidate);assert.equal(plan.account,owner.account);assert.equal(plan.container,owner.container);assert.equal(plan.fixtureOrganizationId,owner.organizationId)
 const provider=object(value.provider.at(-1)),native=object(value.native.at(-1))
 assert.equal(provider.candidate,owner.candidate);assert.equal(provider.planSha256,owner.providerQualification.planSha256)
 assert.equal(provider.scope,'PROVIDER_OBJECT_EXACT_CREDENTIAL_AND_NATIVE_SETTLEMENT');assert.equal(provider.productionActivated,false);assert.equal(provider.ledgerWritten,true)
 assert.equal(provider.ledgerOrphanAndConcurrencyQualification,'verified_in_separate_native_receipt')
 const outcome=z.enum(['verified','conflict','unavailable']),reason=z.union([z.string().min(1).max(128),z.null()])
 const cases=z.array(z.strictObject({id:z.string(),inputSha256:digest,mode:z.enum(['create_only','read_only']),expected:outcome,expectedReason:reason,status:outcome,reason,matched:z.literal(true)})).length(plan.cases.length).parse(provider.cases)
 for(const c of plan.cases){
  const results=cases.filter(result=>result.id===c.id)
  assert.equal(results.length,1,'EXACT_PROVIDER_SCENARIO_REQUIRED')
  assert.deepEqual(results[0],{id:c.id,inputSha256:createHash('sha256').update(JSON.stringify(c.envelope)).digest('hex'),mode:c.mode,expected:c.expected,expectedReason:c.expectedReason,status:c.expected,reason:c.expectedReason,matched:true},'EXACT_PROVIDER_SCENARIO_OBSERVATION_REQUIRED')
 }
 assert.equal(native.event,'qualification_verified');assert.equal(native.contract,'ue.nar.native-settlement-qualification.v1');assert.equal(native.candidate,owner.candidate)
 assert.equal(native.planSha256,owner.providerQualification.planSha256);assert.equal(native.nativePostgres,16);assert.equal(native.actualProvider,true);assert.equal(native.canonicalLeaseChecks,true)
 assert.equal(native.objects,2);assert.equal(native.ledgerRecords,2);assert.equal(native.productionActivated,false)
}
