/** Synthetic canonical kernel lifecycle; no provider or institutional qualification. */
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { freshDb, kit } from '../__tests__/authority-kernel-testkit'
import { ORG, ORG_B, U } from '../__tests__/authority-kernel-harness'
import { installOfficeStandingFixture, installPrivateGovernanceFixture } from '../__tests__/private-governance-testkit'
import { appendInstrumentVersion, approveInstrumentVersion, readInstrumentHistory, instrumentContentHash } from '../../lib/authority/store/governance-instruments'
import { acceptPrivateAuthorTransition, proposePrivateAuthorTransition, readPrivateAuthorTransition } from '../../lib/authority/store/private-author-transition'
import { recordApprovalDecision, insertRecusal, liftRecusalRow } from '../../lib/authority/store/mutations'
import { asRlsTx } from '../../lib/authority/store/audit'
import { appendCanonicalAuditLog } from '../../lib/audit/canonical-audit-chain'
import type { SqlExecutor } from '../../lib/authority/store/executor'
import { loadIssuanceApproval } from '../../lib/authority/store/facts'
import { narSigningIdentityInstrumentKey, type NarSigningIdentityLifecycle } from '../../lib/audit/nar-signing-identity-contract'
import { readNarSigningIdentityLifecycle } from '../../lib/audit/nar-signing-identity-lifecycle'
import { privateAuthorTransitionKey } from '../../lib/governance/private-author-transition-key'
import { compilePrivateAuthorTransitionInstallationSql, PRIVATE_AUTHOR_CATALOG_QUERY, privateAuthorTransitionViolations } from './private-author-transition'
vi.mock('@/lib/auth/canonical-bootstrap', () => ({ currentStateContextEnabled: () => true }))
let db:PGlite,k:ReturnType<typeof kit>
const key='privacy-notification.'+randomUUID()
const audit=(exec:SqlExecutor)=>(entry:Parameters<typeof appendCanonicalAuditLog>[1])=>appendCanonicalAuditLog(asRlsTx(exec),entry).then(()=>undefined)
const actor=(userId:string)=>({organizationId:ORG,userId})
type Version=Awaited<ReturnType<typeof appendInstrumentVersion>>
const append=(userId=U.vp,instrumentKey=key)=>k.as(userId)(exec=>appendInstrumentVersion(exec,k.deps,{organizationId:ORG,authorUserId:userId,kind:'policy',key:instrumentKey,content:{synthetic:'private documentary lifecycle'},approval:'kernel',namedApproverIds:[U.officer]},audit(exec)))
async function vote(version:Version,userId:string){await k.as(userId)(exec=>recordApprovalDecision(exec,k.deps,{organizationId:ORG,approvalRequestId:version.approvalRequestId!,approverUserId:userId,decision:'approved'}))}
async function adopt(version:Version,instrumentKey=key,userId=U.vp){await k.as(userId)(exec=>approveInstrumentVersion(exec,k.deps,{organizationId:ORG,actorUserId:userId,kind:'policy',key:instrumentKey,versionId:version.versionId,approval:'kernel'},audit(exec)))}
beforeAll(async()=>{
 db=await freshDb({canonicalAudit:true});k=kit(db)
 await k.asAdmin(async()=>{
  await db.exec(`CREATE TABLE organizations(id uuid PRIMARY KEY);INSERT INTO organizations VALUES('${ORG}'),('${ORG_B}')`)
  await db.exec(readFileSync(new URL('../migrations-platform/0093_governance_instrument_versions.sql',import.meta.url),'utf8'))
  await db.exec("SELECT ue_create_direct_org_rls_policy('ue_governance_instrument_versions');GRANT SELECT,INSERT,UPDATE ON ue_governance_instrument_versions TO union_eyes_runtime")
  await installPrivateGovernanceFixture(db);await installOfficeStandingFixture(db)
  await db.exec(compilePrivateAuthorTransitionInstallationSql())
 })
},60_000)
afterAll(async()=>db?.close())
it('pins the exact closed reader and refuses metadata/ACL drift',async()=>{
 const inspect=async()=>privateAuthorTransitionViolations((await db.query<Record<string,unknown>>(PRIVATE_AUTHOR_CATALOG_QUERY)).rows)
 expect(await inspect()).toEqual([])
 await k.asAdmin(async()=>{await db.exec('BEGIN;ALTER FUNCTION public.ue_private_author_transition_allowed(uuid,text,uuid,text,text) COST 1');try{expect(await inspect()).not.toEqual([])}finally{await db.exec('ROLLBACK')}})
})
it('requires two kernel approvals and personal acceptance, transfers only the exact predecessor, preserves history and current pointers',async()=>{
 const first=await append();await vote(first,U.officer);await adopt(first)
 const predecessor=await append();await vote(predecessor,U.officer);await adopt(predecessor)
 await expect(k.as(U.member)(exec=>appendInstrumentVersion(exec,k.deps,{organizationId:ORG,authorUserId:U.member,kind:'policy',key,content:{synthetic:'unauthorized successor'},approval:'kernel',namedApproverIds:[U.officer]},audit(exec)))).rejects.toThrow(/AUTHOR_TRANSITION/)
 const proposal={instrumentKey:key,predecessorVersionId:predecessor.versionId,predecessorContentSha256:predecessor.contentSha256,newAuthorId:U.member,namedApproverIds:[U.treasurer,U.president],purpose:'Synthetic exact metadata custodianship transfer',windowHours:24,includeVisibleHistory:false}
 await expect(k.as(U.officer)(exec=>proposePrivateAuthorTransition(exec,k.deps,actor(U.officer),proposal,audit(exec)))).rejects.toThrow(/PREDECESSOR_AUTHOR/)
 const plan=await k.as(U.vp)(exec=>proposePrivateAuthorTransition(exec,k.deps,actor(U.vp),proposal,audit(exec)))
 const acceptance={instrumentKey:key,transitionVersionId:plan.versionId,transitionContentSha256:plan.contentSha256}
 await expect(k.as(U.member)(exec=>acceptPrivateAuthorTransition(exec,k.deps,actor(U.member),acceptance,audit(exec)))).rejects.toThrow(/CURRENT_PLAN/)
 await vote(plan,U.treasurer)
 await expect(adopt(plan,privateAuthorTransitionKey(key))).rejects.toThrow()
 await vote(plan,U.president);await adopt(plan,privateAuthorTransitionKey(key))
 await expect(k.as(U.member2)(exec=>acceptPrivateAuthorTransition(exec,k.deps,actor(U.member2),acceptance,audit(exec)))).rejects.toThrow()
 await expect(k.as(U.member)(exec=>readInstrumentHistory(exec,{organizationId:ORG,kind:'policy',key}))).rejects.toThrow('PRIVATE_GOVERNANCE_CURRENT_VERSION_UNAVAILABLE')
 // Failed atomic audit rolls the nominee receipt back with its attempted insertion.
 await expect(k.as(U.member)(exec=>acceptPrivateAuthorTransition(exec,k.deps,actor(U.member),acceptance,async()=>{throw Error('SYNTHETIC_AUDIT_FAILURE')}))).rejects.toThrow('SYNTHETIC_AUDIT_FAILURE')
 expect((await k.as(U.member)(exec=>readPrivateAuthorTransition(exec,actor(U.member),key))).acceptance).toBeNull()
 const recusal=await k.as(U.treasurer)(exec=>insertRecusal(exec,{organizationId:ORG,principalUserId:U.treasurer,resourceType:'approval_request',resourceId:plan.approvalRequestId!,reason:'Synthetic current conflict discovered before nominee acceptance'}))
 await expect(k.as(U.member)(exec=>acceptPrivateAuthorTransition(exec,k.deps,actor(U.member),acceptance,audit(exec)))).rejects.toThrow('PRIVATE_AUTHOR_CURRENT_ACCEPTANCE_REQUIRED')
 await k.as(U.president)(exec=>liftRecusalRow(exec,ORG,recusal,U.president))
 const accepted=await k.as(U.member)(exec=>acceptPrivateAuthorTransition(exec,k.deps,actor(U.member),acceptance,audit(exec)))
 expect(accepted.grantsAuthority).toBe(false)
 expect((await k.as(U.vp)(exec=>readPrivateAuthorTransition(exec,actor(U.vp),key))).acceptance?.id).toBe(accepted.acceptanceVersionId)
 expect((await k.as(U.member)(exec=>acceptPrivateAuthorTransition(exec,k.deps,actor(U.member),acceptance,audit(exec)))).replayed).toBe(true)
 await k.as(U.member)(async exec=>{
  const history=await readInstrumentHistory(exec,{organizationId:ORG,kind:'policy',key})
  expect(history.current?.id).toBe(predecessor.versionId);expect(history.versions.map(v=>v.id)).toEqual([predecessor.versionId])
 })
 const successor=await append(U.member);await vote(successor,U.officer);await adopt(successor,key,U.member)
 await k.as(U.member)(async exec=>{
  const history=await readInstrumentHistory(exec,{organizationId:ORG,kind:'policy',key})
  expect(history.current?.id).toBe(successor.versionId);expect(history.versions.map(v=>v.id)).toContain(predecessor.versionId)
  expect(history.versions.map(v=>v.id)).not.toContain(first.versionId)
 })
 // Accepted exact references remain usable for lineage after the new author's next append.
 const following=await append(U.member);expect(following.version).toBe(4);await vote(following,U.officer);await adopt(following,key,U.member)
 const oldPlan=(await k.as(U.member)(exec=>readPrivateAuthorTransition(exec,actor(U.member),key))).current!
 const hiddenReferencePlan={...(oldPlan.content as Record<string,unknown>),newAuthorId:U.member2,predecessor:{versionId:following.versionId,version:following.version,contentSha256:following.contentSha256},historicalReferences:[{versionId:first.versionId,contentSha256:first.contentSha256}],notBefore:new Date().toISOString(),expiresAt:new Date(Date.now()+3600000).toISOString()}
 await expect(k.as(U.member)(exec=>appendInstrumentVersion(exec,k.deps,{organizationId:ORG,authorUserId:U.member,kind:'policy',key:privateAuthorTransitionKey(key),content:hiddenReferencePlan,approval:'kernel',namedApproverIds:[U.vp,U.treasurer]},audit(exec)))).rejects.toThrow('PRIVATE_AUTHOR_VISIBLE_HISTORY_REFERENCE_REQUIRED')
 await expect(k.as(U.member)(exec=>exec.query(`INSERT INTO ue_governance_instrument_versions(organization_id,instrument_kind,instrument_key,version,content,content_sha256,authored_by,approval_request_id) VALUES($1,'policy',$2,2,$3::jsonb,$4,$5,$6)`,[ORG,privateAuthorTransitionKey(key),JSON.stringify(hiddenReferencePlan),instrumentContentHash(hiddenReferencePlan),U.member,randomUUID()]))).rejects.toThrow('PRIVATE_AUTHOR_VISIBLE_HISTORY_REFERENCE_REQUIRED')
 const nextPlan=await k.as(U.member)(exec=>proposePrivateAuthorTransition(exec,k.deps,actor(U.member),{...proposal,predecessorVersionId:following.versionId,predecessorContentSha256:following.contentSha256,newAuthorId:U.member2,namedApproverIds:[U.vp,U.treasurer],includeVisibleHistory:true},audit(exec)))
 await vote(nextPlan,U.vp);await vote(nextPlan,U.treasurer);await adopt(nextPlan,privateAuthorTransitionKey(key),U.member)
 // Approving a later handover does not erase the current author's accepted lineage before the next nominee takes custody.
 expect((await k.as(U.member)(exec=>readInstrumentHistory(exec,{organizationId:ORG,kind:'policy',key}))).versions.map(v=>v.id)).toContain(predecessor.versionId)
 await k.as(U.member2)(exec=>acceptPrivateAuthorTransition(exec,k.deps,actor(U.member2),{instrumentKey:key,transitionVersionId:nextPlan.versionId,transitionContentSha256:nextPlan.contentSha256},audit(exec)))
 const inherited=await k.as(U.member2)(exec=>readInstrumentHistory(exec,{organizationId:ORG,kind:'policy',key}))
 expect(inherited.current?.id).toBe(following.versionId);expect(inherited.versions.map(v=>v.id)).toEqual(expect.arrayContaining([predecessor.versionId,successor.versionId,following.versionId]))
 expect(inherited.versions.map(v=>v.id)).not.toContain(first.versionId)
 await expect(k.as(U.member2)(exec=>exec.query(`INSERT INTO ue_governance_instrument_versions(organization_id,instrument_kind,instrument_key,version,content,content_sha256,authored_by) VALUES($1,'policy',$2,5,'{}',$3,$4)`,[ORG,key,'a'.repeat(64),U.vp]))).rejects.toThrow(/GOVERNED_APPEND/)

 const stored=(await k.asAdmin(()=>db.query<{authored_by:string;approved_at:unknown}>('SELECT authored_by,approved_at FROM ue_governance_instrument_versions WHERE id=$1',[predecessor.versionId]))).rows[0]
 expect(stored.authored_by).toBe(U.vp);expect(stored.approved_at).not.toBeNull()
})

it.each(['expired','stale'] as const)('refuses an adopted %s plan and raw acceptance/reader settings',async scenario=>{
 const namespace='privacy-notification.'+randomUUID(),prior=await append(U.vp,namespace)
 await vote(prior,U.officer);await adopt(prior,namespace)
 const at=Date.now()-(scenario==='expired'?7200000:0)
 const planContent={schema:'ue.private-author-transition.v1',organizationId:ORG,instrumentKey:namespace,newAuthorId:U.member,
  predecessor:{versionId:prior.versionId,version:1,contentSha256:prior.contentSha256},historicalReferences:[],purpose:'Synthetic finite documentary transition denial',
  disclosure:'exact_predecessor_and_declared_history',notBefore:new Date(at).toISOString(),expiresAt:new Date(at+3600000).toISOString()}
 const plan=await k.as(U.vp)(exec=>appendInstrumentVersion(exec,k.deps,{organizationId:ORG,authorUserId:U.vp,kind:'policy',key:privateAuthorTransitionKey(namespace),content:planContent,approval:'kernel',namedApproverIds:[U.president,U.treasurer]},audit(exec)))
 await vote(plan,U.president);await vote(plan,U.treasurer);await adopt(plan,privateAuthorTransitionKey(namespace))
 if(scenario==='stale'){const newer=await append(U.vp,namespace);await vote(newer,U.officer);await adopt(newer,namespace)}
 await expect(k.as(U.member)(exec=>acceptPrivateAuthorTransition(exec,k.deps,actor(U.member),{instrumentKey:namespace,transitionVersionId:plan.versionId,transitionContentSha256:plan.contentSha256},audit(exec)))).rejects.toThrow('PRIVATE_AUTHOR_CURRENT_ACCEPTANCE_REQUIRED')
 await k.as(U.member)(async exec=>{
  await exec.query("SELECT set_config('ue.private_author_org',$1,true),set_config('ue.private_author_namespace',$2,true),set_config('ue.private_author_plan',$3,true)",[ORG,namespace,privateAuthorTransitionKey(namespace)])
  expect((await exec.query('SELECT id FROM ue_governance_instrument_versions WHERE id=$1',[prior.versionId])).rows).toEqual([])
  expect((await exec.query<{allowed:boolean}>("SELECT public.ue_private_author_transition_allowed($1,$2,$3,$4,'accept') AS allowed",[ORG,namespace,plan.versionId,plan.contentSha256])).rows[0].allowed).toBe(false)
 })
 await expect(k.as(U.member)(exec=>exec.query(`INSERT INTO ue_governance_instrument_versions(organization_id,instrument_kind,instrument_key,version,content,content_sha256,authored_by) VALUES($1,'policy',$2,1,$3::jsonb,$4,$5)`,[ORG,'private-author-acceptance.'+plan.versionId,JSON.stringify({schema:'ue.private-author-acceptance.v1',organizationId:ORG,instrumentKey:namespace,newAuthorId:U.member,transitionVersionId:plan.versionId,transitionContentSha256:plan.contentSha256,acceptedAt:new Date().toISOString(),grantsAuthority:false}),'a'.repeat(64),U.member]))).rejects.toThrow(/EXACT_NOMINEE_ACCEPTANCE/)
})

it('retains all exact adopted NAR lineage and bound approvals without granting the incoming author operational administration',async()=>{
 const identityId=randomUUID(),namespace=narSigningIdentityInstrumentKey(ORG,identityId)
 const identity={provider:'azure_key_vault_secret' as const,vaultOrigin:'https://controlled-vault.vault.azure.net',secretName:'nar-signing-secret' as const,providerVersion:'b'.repeat(32),keyId:'b'.repeat(32),signatureAlgorithm:'hmac-sha256' as const}
 const evidence={reference:'private:synthetic-lineage',sha256:'a'.repeat(64)}
 let content:NarSigningIdentityLifecycle={schema:'ue.nar-signing-identity.v1',organizationId:ORG,identityId,domain:'union-eyes-decision-proof',identity,identitySha256:instrumentContentHash(identity),state:'enrolled',sequence:1,predecessor:null,reason:'Synthetic retained signing identity lineage',governingInstrument:evidence,qualification:null,activationWindow:null}
 const adopted:Version[]=[]
 for(const state of ['enrolled','qualified','activation_approved'] as const){
  if(state!=='enrolled')content={...content,state,sequence:content.sequence+1,predecessor:{versionId:adopted.at(-1)!.versionId,contentSha256:adopted.at(-1)!.contentSha256},qualification:{providerIdentity:evidence,historicalVerification:evidence,rollback:evidence},activationWindow:state==='activation_approved'?{notBefore:new Date(Date.now()-60000).toISOString(),expiresAt:new Date(Date.now()+600000).toISOString()}:null}
  const version=await k.as(U.vp)(exec=>appendInstrumentVersion(exec,k.deps,{organizationId:ORG,authorUserId:U.vp,kind:'policy',key:namespace,content,approval:'kernel',namedApproverIds:state==='activation_approved'?[U.officer,U.treasurer]:[U.officer]},audit(exec)))
  await vote(version,U.officer);if(state==='activation_approved')await vote(version,U.treasurer)
  await adopt(version,namespace);adopted.push(version)
 }
 const prior=adopted.at(-1)!
 const plan=await k.as(U.vp)(exec=>proposePrivateAuthorTransition(exec,k.deps,actor(U.vp),{instrumentKey:namespace,predecessorVersionId:prior.versionId,predecessorContentSha256:prior.contentSha256,newAuthorId:U.member,namedApproverIds:[U.president,U.treasurer],purpose:'Synthetic complete documentary signing lineage custody',windowHours:24,includeVisibleHistory:true},audit(exec)))
 await vote(plan,U.president);await vote(plan,U.treasurer);await adopt(plan,privateAuthorTransitionKey(namespace))
 await k.as(U.member)(exec=>acceptPrivateAuthorTransition(exec,k.deps,actor(U.member),{instrumentKey:namespace,transitionVersionId:plan.versionId,transitionContentSha256:plan.contentSha256},audit(exec)))
 await k.as(U.member)(async exec=>{
  const history=await readInstrumentHistory(exec,{organizationId:ORG,kind:'policy',key:namespace})
  expect(history.current?.id).toBe(prior.versionId);expect(history.versions.map(v=>v.id)).toEqual(adopted.map(v=>v.versionId))
  for(const version of history.versions)expect(await loadIssuanceApproval(exec,ORG,version.approvalRequestId!)).toMatchObject({status:'satisfied',subjectId:version.id})
 })
 await expect(k.as(U.member)(exec=>readNarSigningIdentityLifecycle(asRlsTx(exec),actor(U.member),identityId))).rejects.toMatchObject({code:'forbidden'})
 expect(await k.as(U.president)(exec=>readNarSigningIdentityLifecycle(asRlsTx(exec),actor(U.president),identityId))).toMatchObject({state:'adopted',identity:{state:'activation_approved'},activationExecuted:false,signingAuthorized:false})
})
