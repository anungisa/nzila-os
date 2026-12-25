/** Source contracts and controlled filesystem refusal, never native evidence. */
import { randomUUID } from 'node:crypto'
import { chmodSync, mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { assertGenuineProducerLineage, assertPhysicalRestoreCustody, RETAINED_PRODUCER_SOURCE_PATHS } from '../../../e2e/proof-recovery-enabled/producer-lineage-contract'
import { assertOwnedProducerOutput, readPrivateProducerEvidence } from '../../../e2e/proof-recovery-enabled/producer-lineage-host'
const digest = 'a'.repeat(64), candidate = 'b'.repeat(40)
function sample() {
 const decisionId=randomUUID(),organizationId=randomUUID(),claimId=randomUUID(),producerAuditId=randomUUID()
 const receipt={schema:'ue.genuine-native-original-producer.v1',candidate,databaseFingerprint:'c'.repeat(64),containerId:'d'.repeat(64),
  sourcePins:RETAINED_PRODUCER_SOURCE_PATHS.map(path=>({path,sha256:digest})),producerAuditId,producerAuditSha256:digest,claimSha256:digest,
  auditCurrent:true,claimCurrent:true,organizationId,claimId,operation:'intake',actorId:'synthetic-source-actor',decisionId,envelope:{immutable:'actual bytes compared'},digest,
  replayed:false,producerInvocation:'actual_native_source_with_canonical_session',httpSubmissionClaimed:false,workerAttemptsClaimed:false,
  intent:{claimId,identity:`owned-retained-proof:desktop:en:${claimId}`,viewportProfile:'desktop',slot:'en',candidate},registrarReadBackAfterCommit:true,providerQualified:false}
 let time=Date.parse('2026-12-01T00:00:00.000Z')
 const event=(kind:string,attempts:number,lease:string|null,failure:string|null)=>({id:randomUUID(),organization_id:organizationId,decision_id:decisionId,claim_id:claimId,
  recovery_id:null,generation:0,event:kind,status:kind==='claimed'?'processing':kind==='original_snapshot'?'pending':kind,attempts,lease_id:lease,failure_code:failure,audit_record_id:null,recorded_at:new Date(time).toISOString()})
 const events=[event('original_snapshot',0,null,null)]
 for(let attempt=1;attempt<=12;attempt++){
  if(attempt>1)time+=Math.min(3600,30*2**(attempt-2))*1000
  events.push(event('claimed',attempt,randomUUID(),null));time+=16_000
  events.push(event(attempt===12?'quarantined':'pending',attempt,null,attempt===12?'PROVIDER_OBJECT_UNAVAILABLE_RETRY_EXHAUSTED':'PROVIDER_OBJECT_UNAVAILABLE'))
 }
 const row={decisionId,organizationId,claimId,operation:'intake',actorId:receipt.actorId,envelope:receipt.envelope,digest,status:'quarantined',attempts:12,
  failure_code:'PROVIDER_OBJECT_UNAVAILABLE_RETRY_EXHAUSTED',generations:0,claims:12,outcomes:12,producerAuditId,producerAuditSha256:digest,claimSha256:digest,events}
 const expected={candidate,viewportProfile:'desktop' as const,slot:'en' as const,sourceHash:()=>digest,row}
 return {receipt,row,expected}
}
it('admits the exact preserved receipt and actual original25-event twelve-attempt sequence only',()=>{
 const {receipt,expected}=sample();expect(()=>assertGenuineProducerLineage(receipt,expected)).not.toThrow()
})
it.each(['candidate','databaseFingerprint','containerId','sourcePins','providerQualified','registrarReadBackAfterCommit','producerInvocation','httpSubmissionClaimed','workerAttemptsClaimed'])('refuses invalid producer receipt field %s',field=>{
 const {receipt,expected}=sample();expect(()=>assertGenuineProducerLineage({...receipt,[field]:null},expected)).toThrow()
})
it('refuses an arbitrary hashed note, stale source, different viewport and a substituted immutable envelope',()=>{
 const {receipt,row,expected}=sample()
 expect(()=>assertGenuineProducerLineage({hash:digest},expected)).toThrow()
 expect(()=>assertGenuineProducerLineage(receipt,{...expected,sourceHash:()=> 'e'.repeat(64)})).toThrow()
 expect(()=>assertGenuineProducerLineage(receipt,{...expected,viewportProfile:'mobile'})).toThrow()
 expect(()=>assertGenuineProducerLineage(receipt,{...expected,row:{...row,envelope:{substituted:true}}})).toThrow()
})
it.each(['claims','outcomes','attempts','generations','claimSha256','producerAuditSha256','actorId','organizationId'])('refuses partial or altered actual database lineage %s',field=>{
 const {receipt,row,expected}=sample();expect(()=>assertGenuineProducerLineage(receipt,{...expected,row:{...row,[field]:field==='generations'?1:null}})).toThrow()
})
it.each(['ordinal','backoff','lease','decision','duplicate','missing','outcome'])('refuses count-preserving false worker history: %s',kind=>{
 const {receipt,row,expected}=sample(),events=structuredClone(row.events)
 if(kind==='ordinal')events[3].attempts=1
 if(kind==='backoff')events[3].recorded_at=events[2].recorded_at
 if(kind==='lease')events[3].lease_id=events[1].lease_id
 if(kind==='decision')events[3].decision_id=randomUUID()
 if(kind==='duplicate')events[3].id=events[1].id
 if(kind==='missing')events.pop()
 if(kind==='outcome')events[24].failure_code='LEASE_RETRY_EXHAUSTED'
 expect(()=>assertGenuineProducerLineage(receipt,{...expected,row:{...row,events}})).toThrow()
})
function restore(){
 const source={databaseFingerprint:'c'.repeat(64),containerId:'d'.repeat(64),systemIdentifier:'123456789',observedCatalogueSha256:digest,producerLineageSha256:digest}
 const target={...source,databaseFingerprint:'e'.repeat(64),containerId:'f'.repeat(64)}
 const receipt={schema:'ue.retained-producer-physical-restore.v1',candidate,sourcePlanSha256:digest,archiveSha256:digest,backupKind:'pg_basebackup_Xs',completedAt:new Date().toISOString(),producerFileSha256:digest,source,target}
 return {receipt,expected:{candidate,sourcePlanSha256:digest,producerFileSha256:digest,origin:source,current:target}}
}
it('compares actual restored host against preserved original binding without rewriting the original receipt',()=>{
 const {receipt,expected}=restore();expect(()=>assertPhysicalRestoreCustody(receipt,expected)).not.toThrow()
})
it.each(['systemIdentifier','observedCatalogueSha256','producerLineageSha256'])('refuses a restore with changed %s',field=>{
 const {receipt,expected}=restore();expect(()=>assertPhysicalRestoreCustody({...receipt,source:{...receipt.source,[field]:field==='systemIdentifier'?'555':'0'.repeat(64)}},expected)).toThrow()
})
it('refuses same host, expired receipt and self-asserted target substituted for actual readback',()=>{
 const {receipt,expected}=restore()
 expect(()=>assertPhysicalRestoreCustody({...receipt,source:receipt.target},expected)).toThrow()
 expect(()=>assertPhysicalRestoreCustody({...receipt,completedAt:'2020-01-01T00:00:00.000Z'},expected)).toThrow()
 expect(()=>assertPhysicalRestoreCustody(receipt,{...expected,current:{...expected.current,producerLineageSha256:'0'.repeat(64)}})).toThrow()
})
const folders:string[]=[]
afterEach(()=>{for(const folder of folders.splice(0))rmSync(folder,{recursive:true})})
it('refuses public, symlinked-file and symlinked-parent producer evidence while retaining its bytes',()=>{
 const folder=realpathSync(mkdtempSync(path.join(tmpdir(),'ue-lineage-refusal-')));folders.push(folder);chmodSync(folder,0o700)
 const source=path.join(folder,'source.json');writeFileSync(source,'{"synthetic":true}',{mode:0o600})
 expect(readPrivateProducerEvidence(source).value).toEqual({synthetic:true})
 const linked=path.join(folder,'alias.json');symlinkSync(source,linked);expect(()=>readPrivateProducerEvidence(linked)).toThrow()
 const parent=path.join(folder,'actual');mkdirSync(parent,{mode:0o700});const child=path.join(parent,'receipt.json');writeFileSync(child,'{}',{mode:0o600})
 symlinkSync(parent,path.join(folder,'linked-parent'));expect(()=>readPrivateProducerEvidence(path.join(folder,'linked-parent','receipt.json'))).toThrow()
 chmodSync(source,0o644);expect(()=>readPrivateProducerEvidence(source)).toThrow();chmodSync(source,0o600)
 expect(readPrivateProducerEvidence(source).value).toEqual({synthetic:true})
})

it('admits only a direct private owned output and refuses existing alias directories before mutation',()=>{
 const folder=realpathSync(mkdtempSync(path.join(tmpdir(),'ue-lineage-output-')));folders.push(folder);chmodSync(folder,0o700)
 expect(()=>assertOwnedProducerOutput(folder,path.join(folder,'new-output'))).not.toThrow()
 const actual=path.join(folder,'existing-output');mkdirSync(actual,{mode:0o700});symlinkSync(actual,path.join(folder,'alias'))
 expect(()=>assertOwnedProducerOutput(folder,path.join(folder,'alias'))).toThrow()
 expect(()=>assertOwnedProducerOutput(folder,path.join(folder,'nested','escape'))).toThrow()
 const outer=realpathSync(mkdtempSync(path.join(tmpdir(),'ue-lineage-statealias-')));folders.push(outer);symlinkSync(folder,path.join(outer,'state'))
 expect(()=>assertOwnedProducerOutput(path.join(outer,'state'),path.join(outer,'state','new-output'))).toThrow()
})
