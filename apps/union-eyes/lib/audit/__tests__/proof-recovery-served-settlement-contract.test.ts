import {expect,it} from 'vitest'
import {randomUUID,createHash} from 'node:crypto'
import {mkdtempSync,writeFileSync,chmodSync,symlinkSync,rmSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import {assertServedSettlementOwner,assertPassedServedProviderQualification,type ServedSettlementOwner} from '../../../e2e/proof-recovery-enabled/settlement-contract'
import {readPrivateSettlementWitness,assertServedPlatformTransport} from '../../../e2e/proof-recovery-enabled/settlement-witness'
import {requireCompleteNarProviderQualification,admitNarProviderQualificationPlan,REQUIRED_NAR_PROVIDER_SCENARIOS,NAR_PROVIDER_SCENARIO_CONTRACTS} from '../../../../../tooling/scripts/nar-provider-qualification-contract.mjs'
import {UE_TEST_ORGS} from '../../../tests/fixtures/test-orgs'
const now=Date.parse('2026-12-16T12:00:00Z'),sha='a'.repeat(40),digest='b'.repeat(64),org=UE_TEST_ORGS.primary.id
const producers=()=>Object.fromEntries(['en','fr'].map(k=>[k,{decisionId:randomUUID(),claimId:randomUUID(),envelopeDigest:digest}]))as{en:{decisionId:string;claimId:string;envelopeDigest:string};fr:{decisionId:string;claimId:string;envelopeDigest:string}}
function fixture(){
 const manifest={gitSha:sha,artifactId:'qualified-owned-artifact',viewportProfile:'desktop',sourcePlanSha256:digest,databaseFingerprint:digest,containerId:digest,producerFixtures:producers()}
 const owner:ServedSettlementOwner={schema:'ue.proof-recovery-served-settlement-owner.v1',candidate:sha,artifactId:manifest.artifactId,viewportProfile:'desktop',sourcePlanSha256:digest,databaseFingerprint:digest,containerId:digest,
  organizationId:org,authorizationReference:'owner:synthetic',expiresAt:'2026-12-16T13:00:00Z',account:'ownedfixture',container:'ue-nar-qualification-owned',platformDatabaseName:'ue_nar_qualification_served',platformPrincipal:'ue_nar_qualification_served',
  acceptsNonDisposableImmutableObjects:true,maxNewObjects:2,providerQualification:{planPath:'/private/plan.json',planSha256:digest,providerReceiptPath:'/private/provider.jsonl',providerReceiptSha256:digest,nativeReceiptPath:'/private/native.jsonl',nativeReceiptSha256:digest},decisions:Object.values(manifest.producerFixtures)}
 const ids=[randomUUID(),randomUUID()]
 const plan=admitNarProviderQualificationPlan({contract:'ue.nar.provider-recovery-qualification.v1',candidate:sha,authorizationReference:'owner:synthetic',expiresAt:owner.expiresAt,account:owner.account,container:owner.container,fixtureOrganizationId:org,acceptsNonDisposableImmutableObjects:true,retentionYears:7,maxNewObjects:6,
  cases:REQUIRED_NAR_PROVIDER_SCENARIOS.map(id=>({id,...NAR_PROVIDER_SCENARIO_CONTRACTS[id],envelope:{record:{organizationId:org,decisionType:'nar.provider.qualification',resourceType:'qualification',id:randomUUID()}}})),
  nativeSettlement:{contract:'ue.nar.native-settlement-qualification.v1',canonicalDatabaseName:'ue_nar_qualification_native',platformDatabaseName:'ue_nar_qualification_platform',fixtureOrganizationId:org,maxNewObjects:2,cases:ids.map((id,i)=>({id:i?'same_decision_concurrency':'ledger_failure_orphan',decisionId:id,envelope:{},lease:{decisionId:id,leaseId:randomUUID()}}))}},now)
 const evidence={plan,provider:[{candidate:sha,planSha256:digest,scope:'PROVIDER_OBJECT_EXACT_CREDENTIAL_AND_NATIVE_SETTLEMENT',productionActivated:false,ledgerWritten:true,ledgerOrphanAndConcurrencyQualification:'verified_in_separate_native_receipt',cases:plan.cases.map(c=>({id:c.id,inputSha256:createHash('sha256').update(JSON.stringify(c.envelope)).digest('hex'),mode:c.mode,expected:c.expected,expectedReason:c.expectedReason,status:c.expected,reason:c.expectedReason,matched:true}))}],native:[{event:'qualification_verified',contract:'ue.nar.native-settlement-qualification.v1',candidate:sha,planSha256:digest,nativePostgres:16,actualProvider:true,canonicalLeaseChecks:true,objects:2,ledgerRecords:2,productionActivated:false}]}
 return{manifest,owner,evidence}
}
it('binds bounded owner authority to the exact frozen artifact, profile, clone and original producers',()=>{const{owner,manifest}=fixture();expect(assertServedSettlementOwner(owner,manifest,now)).toEqual(owner)
 for(const key of ['candidate','artifactId','viewportProfile','sourcePlanSha256','databaseFingerprint','containerId']as const)expect(()=>assertServedSettlementOwner({...owner,[key]:key==='viewportProfile'?'mobile':'c'.repeat(key==='candidate'?40:64)},manifest,now)).toThrow()
 expect(()=>assertServedSettlementOwner({...owner,expiresAt:new Date(now).toISOString()},manifest,now)).toThrow()
 expect(()=>assertServedSettlementOwner({...owner,expiresAt:new Date(now+86400001).toISOString()},manifest,now)).toThrow()
 expect(()=>assertServedSettlementOwner({...owner,decisions:[owner.decisions[0],{...owner.decisions[1],envelopeDigest:'c'.repeat(64)}]},manifest,now)).toThrow()
})
it('requires all nine provider scenarios and separate native provider/ledger/concurrency proof',()=>{const{owner,evidence}=fixture();expect(()=>assertPassedServedProviderQualification(owner,evidence)).not.toThrow()
 expect(()=>requireCompleteNarProviderQualification({...evidence.plan,cases:evidence.plan.cases.slice(0,1)})).toThrow('COMPLETE_PROVIDER_AND_NATIVE_SCENARIOS_REQUIRED')
 expect(()=>requireCompleteNarProviderQualification({...evidence.plan,nativeSettlement:undefined})).toThrow()
 for(const patch of [{actualProvider:false},{canonicalLeaseChecks:false},{nativePostgres:15},{objects:1},{ledgerRecords:1},{productionActivated:true},{planSha256:'c'.repeat(64)}])expect(()=>assertPassedServedProviderQualification(owner,{...evidence,native:[{...evidence.native[0],...patch}]})).toThrow()
 expect(()=>assertPassedServedProviderQualification(owner,{...evidence,provider:[{...evidence.provider[0],cases:evidence.provider[0].cases.map((c,i)=>i?c:{...c,matched:false})}]})).toThrow()
})
it('binds every provider observation to its exact mode, outcome, reason and input rather than a claimed match',()=>{const{owner,evidence}=fixture(),rows=evidence.provider[0].cases
 for(const [index,row] of rows.entries()){
  const patches=[{mode:row.mode==='read_only'?'create_only':'read_only'},{expected:row.expected==='verified'?'conflict':'verified'},{expectedReason:row.expectedReason===null?'PROVIDER_OBJECT_READ_UNAVAILABLE':null},{status:row.status==='verified'?'conflict':'verified'},{reason:row.reason===null?'PROVIDER_OBJECT_READ_UNAVAILABLE':null},{inputSha256:'c'.repeat(64)},{matched:false}]
  for(const patch of patches)expect(()=>assertPassedServedProviderQualification(owner,{...evidence,provider:[{...evidence.provider[0],cases:rows.map((r,i)=>i===index?{...r,...patch}:r)}]}),`${row.id}: ${Object.keys(patch)[0]}`).toThrow()
 }
 for(const field of ['mode','expected','expectedReason','status','reason','inputSha256']as const){const partial:Record<string,unknown>={...rows[0]};delete partial[field]
  expect(()=>assertPassedServedProviderQualification(owner,{...evidence,provider:[{...evidence.provider[0],cases:[partial,...rows.slice(1)]}]}),`missing ${field}`).toThrow()
 }
 const wrongInput=[...rows];wrongInput[0]={...rows[0],inputSha256:rows[1].inputSha256}
 expect(()=>assertPassedServedProviderQualification(owner,{...evidence,provider:[{...evidence.provider[0],cases:wrongInput}]})).toThrow()
 expect(()=>assertPassedServedProviderQualification(owner,{...evidence,provider:[{...evidence.provider[0],cases:[rows[0],rows[0],...rows.slice(2)]}]})).toThrow()
 expect(()=>assertPassedServedProviderQualification(owner,{...evidence,provider:[{...evidence.provider[0],cases:rows.map(({id})=>({id,matched:true}))}]})).toThrow()
 expect(()=>assertPassedServedProviderQualification(owner,{...evidence,provider:[{...evidence.provider[0],cases:[...rows].reverse()}]})).not.toThrow()
})
it('requires separate same-owned-loopback platform transport with the declared restricted principal',()=>{const{owner}=fixture(),operator='postgresql://operator:secret@127.0.0.1:55432/canonical',url=`postgresql://${owner.platformPrincipal}:secret@127.0.0.1:55432/${owner.platformDatabaseName}`
 expect(assertServedPlatformTransport(url,owner,operator)).toBe(url)
 for(const other of [url.replace('127.0.0.1','remote.invalid'),url.replace('55432','55433'),url.replace(owner.platformPrincipal+':','operator:'),url+'?sslmode=disable',url.replace('/'+owner.platformDatabaseName,'/canonical')])expect(()=>assertServedPlatformTransport(other,owner,operator)).toThrow()
})
it('reads only bounded private regular digest-matching witnesses and refuses symlinks, directories and FIFO without blocking',()=>{const dir=mkdtempSync(path.join(os.tmpdir(),'served-settlement-'));try{const file=path.join(dir,'proof.json');writeFileSync(file,'{"source":"private"}',{mode:0o600});const sha256=createHash('sha256').update('{"source":"private"}').digest('hex')
 expect(readPrivateSettlementWitness(file,sha256).sha256).toBe(sha256)
 expect(()=>readPrivateSettlementWitness(file,'c'.repeat(64))).toThrow();expect(()=>readPrivateSettlementWitness(file,undefined,1)).toThrow()
 chmodSync(file,0o644);expect(()=>readPrivateSettlementWitness(file)).toThrow();chmodSync(file,0o600)
 symlinkSync(file,path.join(dir,'link'));expect(()=>readPrivateSettlementWitness(path.join(dir,'link'))).toThrow();expect(()=>readPrivateSettlementWitness(dir)).toThrow()
 execFileSync('mkfifo',[path.join(dir,'fifo')]);expect(()=>readPrivateSettlementWitness(path.join(dir,'fifo'))).toThrow()
 }finally{rmSync(dir,{recursive:true,force:true})}})
