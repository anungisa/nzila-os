/** Closed supplement12 source contract. Validation never establishes execution.
 * Only actual per-cell browser/HTTP/native readback can supply a rehearsal receipt. */
import assert from 'node:assert/strict'
import {lstatSync,readFileSync,realpathSync} from 'node:fs'
import path from 'node:path'
import manifest from './frozen-demo-rehearsal-manifest.json'
import {PacketLifecycleViewSchema} from '../../lib/representation-workflows/packet-lifecycle-contract'
export type RehearsalLocale='en-CA'|'fr-CA'
export type RehearsalProject='desktop'|'mobile'
export type RehearsalDemo='Demo-01'|'Demo-08'|'Demo-09'
export const rehearsalManifest=manifest
export const rehearsalAttachment='ux05-rehearsal-cell.json'
export function rehearsalObject(value:unknown):Record<string,unknown>{
 assert.ok(value&&typeof value==='object'&&!Array.isArray(value),'ACTUAL_OBJECT_REQUIRED')
 return value as Record<string,unknown>
}
export function rehearsalId(value:unknown):string{
 assert.ok(typeof value==='string'&&/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value),'ACTUAL_UUID_REQUIRED');return value
}
export function rehearsalCell(demo:RehearsalDemo,locale:RehearsalLocale,project:string){
 const found=manifest.cells.filter(c=>c.demoId===demo&&c.locale===locale&&c.project===project)
 assert.equal(found.length,1,'EXACT_FROZEN_CELL_REQUIRED');return found[0]
}
export function validatePacketPrerequisite(raw:unknown,expected:{locale:RehearsalLocale;project:string;candidateSha:string;fingerprint:string;servedBuild:Record<string,unknown>}){
 const state=rehearsalObject(raw)
 assert.equal(state.schema,'ue.runtime-packet-accessibility.v1');assert.equal(state.complete,true);assert.equal(state.authorityClosed,true)
 assert.equal(state.candidateSha,expected.candidateSha);assert.equal(state.fingerprint,expected.fingerprint);assert.deepEqual(state.servedBuild,expected.servedBuild)
 const packetScenarioRunId=rehearsalId(state.runId);rehearsalId(state.supervisionId)
 assert.ok(Array.isArray(state.receipts)&&state.receipts.length===2,'COMPLETED_BILINGUAL_PACKET_REQUIRED')
 assert.deepEqual(state.receipts.map(r=>rehearsalObject(r).locale).sort(),['en-CA','fr-CA'])
 const bilingual=state.receipts.map(rehearsalObject)
 assert.equal(new Set(bilingual.map(r=>rehearsalId(rehearsalObject(r.packet).packetId))).size,2,'DISTINCT_LOCALE_PACKETS_REQUIRED')
 assert.equal(new Set(bilingual.map(r=>rehearsalId(rehearsalObject(r.packet).caseId))).size,2,'DISTINCT_LOCALE_CASES_REQUIRED')
 for(const r of bilingual){assert.equal(r.candidateSha,expected.candidateSha);assert.equal(r.fingerprint,expected.fingerprint);assert.equal(r.runId,packetScenarioRunId);assert.equal(r.project,expected.project);assert.deepEqual(r.servedBuild,expected.servedBuild)}
 assert.ok(Array.isArray(state.packets)&&state.packets.length===2)
 const selected=state.receipts.map(rehearsalObject).filter(r=>r.locale===expected.locale)
 assert.equal(selected.length,1);const receipt=selected[0]
 assert.equal(receipt.project,expected.project);assert.equal(receipt.candidateSha,expected.candidateSha)
 assert.equal(receipt.fingerprint,expected.fingerprint);assert.equal(receipt.runId,packetScenarioRunId)
 assert.deepEqual(receipt.viewport,rehearsalCell('Demo-09',expected.locale,expected.project).viewport)
 const packet=rehearsalObject(receipt.packet),packetId=rehearsalId(packet.packetId),caseId=rehearsalId(packet.caseId)
 assert.match(String(packet.packetSha256),/^[a-f0-9]{64}$/)
 assert.equal(state.packets.filter(p=>rehearsalObject(p).packetId===packetId&&rehearsalObject(p).caseId===caseId&&rehearsalObject(p).packetSha256===packet.packetSha256).length,1)
 const signed=PacketLifecycleViewSchema.parse(receipt.signedView),readback=PacketLifecycleViewSchema.parse(receipt.readback)
 for(const view of [signed,readback]){assert.equal(view.caseId,caseId);assert.equal(view.packetId,packetId);assert.equal(view.packetSha256,packet.packetSha256);assert.equal(view.organizationId,state.organizationId)}
 const attestation=signed.records.filter(r=>r.kind==='packet_executive_attestation'),ack=readback.records.filter(r=>r.kind==='packet_recipient_receipt')
 assert.equal(attestation.length,1);assert.equal(ack.length,1)
 assert.equal(ack[0].value.attestationRecordId,attestation[0].recordId);assert.equal(ack[0].value.receivedBy,packet.recipientUserId)
 for(const record of [attestation[0],ack[0]]){assert.equal(record.value.packetId,packetId);assert.equal(record.value.caseId,caseId);assert.equal(record.value.packetSha256,packet.packetSha256)}
 const transfer=rehearsalObject(receipt.transfer);rehearsalId(transfer.transferId);assert.equal(transfer.accountAuthorityChangedByTransfer,false);assert.equal(transfer.sourceCasesPreserved,true)
 return {packetScenarioRunId,packetId,caseId,packetSha256:String(packet.packetSha256),packetLocale:expected.locale,packetProject:expected.project,fingerprint:expected.fingerprint,candidateSha:expected.candidateSha,complete:true as const,authorityClosed:true as const,supervisionId:rehearsalId(state.supervisionId),receipt}
}
export function readPacketPrerequisite(directory:string,expected:Parameters<typeof validatePacketPrerequisite>[1]){
 assert.ok(path.isAbsolute(directory)&&realpathSync(directory)===directory,'CANONICAL_PRIVATE_STATE_REQUIRED')
 const folder=lstatSync(directory);assert.ok(folder.isDirectory()&&!(folder.mode&0o077)&&folder.uid===process.getuid?.())
 assert.ok(['desktop','mobile'].includes(expected.project))
 const file=path.join(directory,`packet-accessibility-${expected.project}.json`),st=lstatSync(file)
 assert.ok(st.isFile()&&!st.isSymbolicLink()&&!(st.mode&0o077)&&st.uid===process.getuid?.()&&st.size>0&&st.size<=8*1024*1024,'OWNED_PRIVATE_PACKET_STATE_REQUIRED')
 return validatePacketPrerequisite(JSON.parse(readFileSync(file,'utf8')),expected)
}
export function validateRehearsalReceipt(value:unknown){
 const r=rehearsalObject(value),cell=rehearsalCell(r.demoId as RehearsalDemo,r.locale as RehearsalLocale,String(r.project))
 assert.equal(r.schema,'UE_UX05_REHEARSAL_CELL/1');assert.equal(r.cellId,cell.cellId)
 assert.deepEqual(r.viewport,cell.viewport);assert.equal(r.domLanguage,cell.locale)
 const measured=rehearsalObject(r.measuredViewport);assert.equal(measured.width,cell.viewport.width);assert.equal(measured.height,cell.viewport.height)
 const observation=rehearsalObject(r.browserObservation);assert.deepEqual(observation.viewport,r.viewport);assert.deepEqual(observation.measuredViewport,r.measuredViewport);assert.equal(observation.domLanguage,r.domLanguage)
 const accessibility=rehearsalObject(observation.accessibility),axe=rehearsalObject(accessibility.axe),keyboard=rehearsalObject(accessibility.keyboard)
 assert.deepEqual(axe.blockingViolations,[]);assert.ok(Number(keyboard.tabStopCount)>0);assert.deepEqual(keyboard.missingVisibleFocus,[]);assert.equal(keyboard.trap,null)
 assert.equal(rehearsalObject(accessibility.geometry).width,cell.viewport.width);assert.equal(rehearsalObject(accessibility.geometry).height,cell.viewport.height)
 assert.equal(r.buildEnvironment,'owned_local_canonical');assert.equal(r.disposition,'EXECUTED')
 assert.match(String(r.candidateSha),/^[a-f0-9]{40}$/);assert.ok(typeof r.sourceFingerprint==='string'&&r.sourceFingerprint.length>0)
 rehearsalId(r.scenarioRunId);assert.equal(r.sourceFingerprint,r.databaseFingerprint)
 for(const k of ['actorCapacity','expected'])assert.ok(typeof r[k]==='string'&&r[k].length>0)
 assert.equal(r.httpOrDbReceipt,true);const actual=rehearsalObject(r.actual)
 assert.ok(Object.keys(actual).length>0,'ACTUAL_RECEIPTS_REQUIRED')
 if(r.demoId==='Demo-01'){
  rehearsalId(actual.caseId);assert.equal(rehearsalObject(actual.authentication).mfaStatus,200)
  assert.equal(actual.initialOwnOpenCaseCount,0);assert.equal(actual.actorUserId,`ue-qa-frozen01-${r.locale==='fr-CA'?'fr':'en'}-${r.project}`);assert.deepEqual(rehearsalObject(actual.initialState).openClaims,[])
  assert.equal(rehearsalObject(actual.filing).claimId,actual.caseId)
  assert.equal(rehearsalObject(actual.proof).claimId,actual.caseId)
  const boundary=rehearsalObject(actual.boundary);assert.equal(boundary.actorUserId,actual.actorUserId);assert.notEqual(boundary.targetOwnerUserId,actual.actorUserId);rehearsalId(boundary.targetCaseId);assert.notEqual(boundary.targetCaseId,actual.caseId);assert.deepEqual(boundary.after,boundary.before)
  assert.equal(rehearsalObject(boundary.read).status,404);assert.equal(rehearsalObject(boundary.attach).status,404)
  assert.equal(rehearsalObject(boundary.before).claim_id,boundary.targetCaseId);assert.equal(rehearsalObject(boundary.before).member_id,boundary.targetOwnerUserId);assert.ok(typeof boundary.targetOwnerUserId==='string'&&boundary.targetOwnerUserId.length>0)
  assert.equal(rehearsalObject(boundary.list).status,200)
  assert.ok(Array.isArray(rehearsalObject(boundary.list).caseIds));assert.ok(!(rehearsalObject(boundary.list).caseIds as unknown[]).includes(boundary.targetCaseId))
 }
 if(r.demoId==='Demo-08'){
  const appointment=rehearsalObject(actual.appointment)
  assert.equal(rehearsalObject(appointment.pending).status,'pending_approval');rehearsalId(rehearsalObject(appointment.activation).assignmentId)
  assert.ok(Array.isArray(actual.observed)&&actual.observed.length===2);assert.ok(Array.isArray(actual.successionAudits)&&actual.successionAudits.length===3)
  assert.equal(rehearsalObject(actual.result).certification,'NOT_CERTIFIED');assert.equal(actual.externalCertification,'NOT_CREATED');assert.equal(actual.certifiedElectionResult,'NOT_ASSERTED')
 }
 if(r.demoId==='Demo-09'){
  const gates=rehearsalObject(actual.gates)
  for(const [key,status]of [['revokedRouting',403],['tenantSubstitution',404],['absentFinance',501],['restrictedVoting',403],['unqualifiedVotingEngine',501],['unactivatedCounsel',403]] as const){
   const response=rehearsalObject(gates[key]);assert.equal(response.status,status);assert.ok(Object.keys(rehearsalObject(response.body)).length>0)
  }
  assert.deepEqual(actual.after,actual.before)
 }
 assert.equal(r.acceptance,'NOT_ASSERTED');assert.equal(r.qualification,'SERVED_COHORT_EXECUTION_ONLY')
 assert.ok(!('phaseExecutionRunId'in r),'RUNNER_OWNS_PHASE_EXECUTION_ID')
 if(r.demoId==='Demo-09'){
  const p=rehearsalObject(rehearsalObject(r.prerequisites).packet17)
  assert.equal(p.candidateSha,r.candidateSha);assert.equal(p.fingerprint,r.sourceFingerprint)
  const actual=rehearsalObject(r.actual),row=rehearsalObject(actual.packetRow);assert.equal(actual.caseId,p.caseId);assert.equal(row.id,p.packetId);assert.equal(row.grievance_id,p.caseId);assert.equal(row.packet_sha256,p.packetSha256)
  assert.equal(p.packetLocale,r.locale);assert.equal(p.packetProject,r.project);assert.equal(p.complete,true);assert.equal(p.authorityClosed,true)
  assert.notEqual(rehearsalId(p.packetScenarioRunId),r.scenarioRunId);rehearsalId(p.packetId);rehearsalId(p.caseId)
 }
 return r
}
