/** Pure admission contract shared by the actual owned-host fixture and negative
 * source tests. It grants no business, signing, installer or provider authority.
 */
import assert from 'node:assert/strict'
import {z} from 'zod'
import {UE_TEST_ORGS} from '../../tests/fixtures/test-orgs'
import {hasOwnedContainerLabels} from '../../../../tooling/scripts/lib/ue-disposable-container-ownership.mjs'
import {isOwnedRuntimeDatabasePath,RUNTIME_LOGIN_BINDINGS} from '../../../../tooling/scripts/lib/ue-runtime-canonical-auth.mjs'
import {VIEWPORT_PROFILES,type ViewportProfile} from './viewport-profile'
import {servedSettlementBindingSchema} from './settlement-contract'
const digest=z.string().regex(/^[a-f0-9]{64}$/),sha=z.string().regex(/^[a-f0-9]{40}$/)
const producer=z.strictObject({decisionId:z.guid(),claimId:z.guid(),envelopeDigest:digest,
 producerAuditId:z.guid(),producerEvidencePath:z.string().min(1),producerEvidenceSha256:digest})
export const manifestShape=z.strictObject({schema:z.literal('ue.proof-recovery-served-fixture.v1'),
 viewportProfile:z.enum(VIEWPORT_PROFILES),
 gitSha:sha,buildId:z.string().min(1).max(255),artifactId:z.string().min(1).max(255),sourcePlanSha256:digest,databaseFingerprint:digest,
 containerId:digest,ownerTokenPath:z.string().min(1),cloneCustody:z.strictObject({path:z.string().min(1),sha256:digest}).optional(),producerFixtures:z.strictObject({en:producer,fr:producer,revoked:producer,foreign:producer}),settlement:servedSettlementBindingSchema.optional()})
export type Producer=z.infer<typeof producer>
export const ORG=UE_TEST_ORGS.primary.id
export function assertEnabledOrigin(value:string){
 const origin=new URL(value)
 assert.equal(origin.protocol,'http:');assert.equal(origin.hostname,'127.0.0.1');assert.ok(Number(origin.port)>1024)
 assert.equal(origin.username+origin.password,'');assert.equal(origin.pathname,'/');assert.equal(origin.search+origin.hash,'')
 return origin
}
type Container={Id?:unknown;State?:{Running?:unknown};Config?:{Labels?:unknown};NetworkSettings?:{Ports?:Record<string,unknown>}}
export function assertOwnedContainer(container:Container,containerId:string,token:string,operator:string){
 assert.match(containerId,/^[a-f0-9]{64}$/)
 const db=new URL(operator);assert.equal(db.protocol,'postgresql:');assert.equal(db.hostname,'127.0.0.1');assert.equal(db.username,'uev2admin')
 assert.ok(isOwnedRuntimeDatabasePath(db.pathname));assert.ok(Number(db.port)>1024)
 assert.equal(container.Id,containerId);assert.equal(container.State?.Running,true)
 assert.ok(hasOwnedContainerLabels(container.Config?.Labels,token),'EXACT_OWNED_DISPOSABLE_DOCKER_LABELS_REQUIRED')
 assert.deepEqual(container.NetworkSettings?.Ports?.['5432/tcp'],[{HostIp:'127.0.0.1',HostPort:db.port}])
}
export const applicationTransportKeys={DATABASE_URL:'runtime',SYSTEM_DATABASE_URL:'system',AUTH_DATABASE_URL:'auth',AUTH_SYSTEM_DATABASE_URL:'authSystem'}as const
export function assertApplicationTransports(values:Record<string,string|undefined>,operator:string){
 const owner=new URL(operator)
 for(const[name,key]of Object.entries(applicationTransportKeys)){
  const expected=RUNTIME_LOGIN_BINDINGS.find(binding=>binding.key===key);assert.ok(expected)
  const url=new URL(values[name]??'');assert.equal(url.protocol,owner.protocol);assert.equal(url.hostname,owner.hostname)
  assert.equal(url.port,owner.port);assert.equal(url.pathname,owner.pathname);assert.equal(url.username,expected.role)
  assert.ok(url.password,'PRIVATE_RESTRICTED_TRANSPORT_CREDENTIAL_REQUIRED')
 }
}
export function assertCurrentBindings(manifest:z.infer<typeof manifestShape>,actual:{viewportProfile:ViewportProfile;gitSha:unknown;buildId:string;artifactId:unknown;sourcePlanSha256:string;databaseFingerprint:string}){
 for(const name of ['viewportProfile','gitSha','buildId','artifactId','sourcePlanSha256','databaseFingerprint']as const)assert.equal(actual[name],manifest[name],`EXACT_${name}_BINDING_REQUIRED`)
 assert.notEqual(manifest.artifactId,'unknown')
 assert.equal(new Set(Object.values(manifest.producerFixtures).map(value=>value.decisionId)).size,4,'FOUR_DISTINCT_RETAINED_PRODUCERS_REQUIRED')
}
export function assertRetainedProducerBinding(p:Producer,row:Record<string,unknown>){
 assert.equal(row.decisionId,p.decisionId);assert.equal(row.organizationId,ORG);assert.equal(row.claimId,p.claimId);assert.equal(row.digest,p.envelopeDigest)
 assert.equal(row.status,'quarantined');assert.equal(row.attempts,12)
 assert.equal(row.failure_code,'PROVIDER_OBJECT_UNAVAILABLE_RETRY_EXHAUSTED')
}
