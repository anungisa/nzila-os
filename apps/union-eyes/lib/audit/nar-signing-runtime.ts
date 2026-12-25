/** Worker integration: exact retained governance + provider-confirmed credential. No activation is implicit. */
import { z } from 'zod'
import { sql } from 'drizzle-orm'
import { withSystemContext } from '@/lib/db/system-transaction-scope'
import { getActiveSystemDb } from '@/db/system-context-storage'
import { databaseResultRows } from '@/lib/db/result-rows'
import { instrumentContentHash } from '@/lib/authority/store/governance-instruments'
import { resolveNarExactCredential, type NarV2ProviderIdentity } from '@nzila/nar'
import { narSigningIdentityLifecycleSchema, narSigningIdentitySuccessorAllowed, type NarSigningIdentityLifecycle } from './nar-signing-identity-contract'
const snapshotSchema = z.strictObject({ organizationId:z.uuid(), versionId:z.uuid(),contentSha256:z.string().regex(/^[a-f0-9]{64}$/),executionCurrent:z.boolean(),
 versions:z.array(z.strictObject({id:z.uuid(),content:z.unknown(),contentSha256:z.string().regex(/^[a-f0-9]{64}$/),authoredBy:z.string().min(1),approvedBy:z.string().min(1),approvedAt:z.iso.datetime({offset:true}),approvalValid:z.literal(true)})).min(1).max(5) })
export function signingV2Enabled(): boolean {
 const value=process.env.UE_NAR_V2_SIGNING_ENABLED
 if(value===undefined||value==='false')return false
 if(value==='true')return true
 throw Error('UE_NAR_V2_SIGNING_ENABLED must be true or false')
}
/** The source reader returns exact immutable lineage, never a secret or a general-purpose governance projection. */
export function reconcileNarSigningMaterial(value:unknown,organizationId:string,current:boolean) {
 const material=snapshotSchema.parse(value)
 if(material.organizationId!==organizationId||material.executionCurrent!==current)throw Error('NAR_SIGNING_GOVERNANCE_BINDING_INVALID')
 let previous:{content:NarSigningIdentityLifecycle;versionId:string;digest:string;approvedAt:string}|undefined
 for(const version of material.versions){
  const content=narSigningIdentityLifecycleSchema.parse(version.content)
  if(content.organizationId!==organizationId||version.authoredBy===version.approvedBy||instrumentContentHash(content)!==version.contentSha256)
   throw Error('NAR_SIGNING_GOVERNANCE_BINDING_INVALID')
  if(previous){if(content.predecessor?.versionId!==previous.versionId||content.predecessor.contentSha256!==previous.digest||!narSigningIdentitySuccessorAllowed(previous.content,content))throw Error('NAR_SIGNING_GOVERNANCE_LINEAGE_INVALID')}
  else if(content.state!=='enrolled'||content.sequence!==1||content.predecessor!==null)throw Error('NAR_SIGNING_GOVERNANCE_LINEAGE_INVALID')
  previous={content,versionId:version.id,digest:version.contentSha256,approvedAt:version.approvedAt}
 }
 if(!previous||previous.versionId!==material.versionId||previous.digest!==material.contentSha256||
  previous.content.state!=='activation_approved'||!previous.content.activationWindow)throw Error('NAR_SIGNING_GOVERNANCE_BINDING_INVALID')
 const {signatureAlgorithm:_algorithm,...identity}=previous.content.identity
 return {identity,governanceVersionId:material.versionId,governanceContentSha256:material.contentSha256,governanceApprovedAt:previous.approvedAt,activationWindow:previous.content.activationWindow}
}
async function load(organizationId:string,historicalVersion:string|null){
 z.uuid().parse(organizationId);if(historicalVersion!==null)z.uuid().parse(historicalVersion)
 return withSystemContext(async tx=>{
  const rows=databaseResultRows<{material:unknown}>(await tx.execute(sql`SELECT public.ue_nar_signing_identity_material(${organizationId}::uuid,${historicalVersion}::uuid) AS material`))
  if(rows.length!==1||!rows[0]?.material)throw Error('NAR_SIGNING_GOVERNANCE_UNAVAILABLE')
  const retained=reconcileNarSigningMaterial(rows[0].material,organizationId,historicalVersion===null)
  if(historicalVersion!==null&&retained.governanceVersionId!==historicalVersion)throw Error('NAR_SIGNING_GOVERNANCE_BINDING_INVALID')
  return retained
 })
}
export async function resolveGovernedNarSigningCredential(organizationId:string){
 if(!signingV2Enabled())throw Error('NAR_SIGNING_V2_NOT_ENABLED')
 if(getActiveSystemDb())throw Error('NAR_SIGNING_PROVIDER_IO_REQUIRES_SEPARATE_TRANSACTION')
 const admitted=await load(organizationId,null)
 const credential=await resolveNarExactCredential(admitted.identity)
 const fresh=await load(organizationId,null)
 if(instrumentContentHash(admitted)!==instrumentContentHash(fresh))throw Error('NAR_SIGNING_GOVERNANCE_CHANGED')
 return {...admitted,secret:credential.secret,providerConfirmed:true as const}
}
/** Retained historical identity is verification-only, including after retirement/revocation. No current alias fallback. */
export async function resolveGovernedNarHistoricalCredential(organizationId:string,identity:NarV2ProviderIdentity,governanceVersionId:string){
 if(getActiveSystemDb())throw Error('NAR_SIGNING_PROVIDER_IO_REQUIRES_SEPARATE_TRANSACTION')
 const retained=await load(organizationId,governanceVersionId)
 if(instrumentContentHash(retained.identity)!==instrumentContentHash(identity))throw Error('NAR_HISTORICAL_SIGNING_IDENTITY_MISMATCH')
 const credential=await resolveNarExactCredential(retained.identity)
 return {...retained,secret:credential.secret,providerConfirmed:true as const,signingAuthorized:false as const}
}
