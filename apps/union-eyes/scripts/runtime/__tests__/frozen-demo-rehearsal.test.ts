/** Source controls only. Synthetic receipts never qualify served execution. */
import {describe,it,expect} from 'vitest'
import {readFileSync,realpathSync,mkdtempSync,writeFileSync,chmodSync,rmSync,symlinkSync} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import ts from 'typescript'
import {rehearsalManifest as matrix,rehearsalCell,validatePacketPrerequisite,readPacketPrerequisite,validateRehearsalReceipt} from '../../../e2e/helpers/frozen-demo-rehearsal'
const uuid=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`
const candidateSha='a'.repeat(40),fingerprint='synthetic-source-unit-fingerprint',servedBuild={app:'union-eyes',gitSha:'a'.repeat(40),artifactId:'synthetic-unit-only'},organizationId=uuid(80)
function packet(){
 const packets=[{packetId:uuid(1),caseId:uuid(2),packetSha256:'b'.repeat(64),recipientUserId:'synthetic-recipient',handoffRecordId:uuid(81)},{packetId:uuid(3),caseId:uuid(4),packetSha256:'c'.repeat(64),recipientUserId:'synthetic-recipient',handoffRecordId:uuid(82)}]
 return {schema:'ue.runtime-packet-accessibility.v1',servedBuild,organizationId,candidateSha,fingerprint,runId:uuid(5),supervisionId:uuid(6),complete:true,authorityClosed:true,packets,
  receipts:(['en-CA','fr-CA'] as const).map((locale,i)=>{
   const p=packets[i],binding={organizationId,caseKind:'grievance',...p},date='2026-10-01T00:00:00.000Z',digest='a'.repeat(64),attestationId=uuid(90+i)
   const attestation={recordId:attestationId,kind:'packet_executive_attestation',value:{purpose:'ue-packet-executive-attestation/1',...binding,operationId:uuid(100+i),sourceSha256:p.packetSha256,signedBy:'synthetic-issuer',executiveOffice:'Synthetic unit',signedAt:date,signatureId:uuid(110+i),imageHash:digest,displayName:'Synthetic source unit',displayTitle:null,seal:digest}}
   const download={purpose:'ue-packet-download-evidence/1',...binding,attestationRecordId:attestationId,attestationSeal:digest,sourceSha256:p.packetSha256,downloadedBy:p.recipientUserId,downloadAuditId:uuid(120+i),downloadNonce:uuid(130+i),archiveSha256:digest,verifiedAt:date,seal:digest}
   const ack={recordId:uuid(140+i),kind:'packet_recipient_receipt',value:{purpose:'ue-packet-recipient-receipt/1',...binding,operationId:uuid(150+i),attestationRecordId:attestationId,attestationSeal:digest,receivedBy:p.recipientUserId,receivedAt:date,downloadAuditId:uuid(120+i),archiveSha256:digest,downloadEvidence:download,seal:digest}}
   const view={organizationId,caseId:p.caseId,packetId:p.packetId,packetSha256:p.packetSha256,permissions:{canSign:false,canAcknowledge:false},delivery:'not_asserted',authorityModel:'canonical_case_recipient'}
   return {locale,servedBuild,viewport:{width:390,height:844},project:'mobile',candidateSha,fingerprint,runId:uuid(5),packet:p,signedView:{...view,records:[attestation]},readback:{...view,records:[attestation,ack]},transfer:{transferId:uuid(160+i),sourceUnitOnly:true,accountAuthorityChangedByTransfer:false,sourceCasesPreserved:true}}
  })}
}
const expected={locale:'fr-CA' as const,project:'mobile',candidateSha,fingerprint,servedBuild}
function receipt(){
 const cell=rehearsalCell('Demo-09','fr-CA','mobile'),p=validatePacketPrerequisite(packet(),expected)
 return {schema:'UE_UX05_REHEARSAL_CELL/1',...cell,scenarioRunId:uuid(7),candidateSha,buildEnvironment:'owned_local_canonical',sourceFingerprint:fingerprint,databaseFingerprint:fingerprint,measuredViewport:{width:390,height:844},domLanguage:'fr-CA',browserObservation:{viewport:{width:390,height:844},measuredViewport:{width:390,height:844},domLanguage:'fr-CA',accessibility:{axe:{blockingViolations:[]},keyboard:{tabStopCount:1,missingVisibleFocus:[],trap:null},geometry:{width:390,height:844}}},actorCapacity:'Synthetic unit only',expected:'Synthetic unit only',actual:{caseId:p.caseId,packetRow:{id:p.packetId,grievance_id:p.caseId,packet_sha256:p.packetSha256},gates:Object.fromEntries([['revokedRouting',403],['tenantSubstitution',404],['absentFinance',501],['restrictedVoting',403],['unqualifiedVotingEngine',501],['unactivatedCounsel',403]].map(([k,status])=>[k,{status,body:{code:'SYNTHETIC_SOURCE_UNIT'}}])),before:{sample:1},after:{sample:1}},httpOrDbReceipt:true,prerequisites:{packet17:p},disposition:'EXECUTED',acceptance:'NOT_ASSERTED',qualification:'SERVED_COHORT_EXECUTION_ONLY'}
}
describe('frozen supplement12 source contract (not served proof)',()=>{
 it('closes exactly twelve unique cells with frozen locale/geometry and no change to existing24 manifest',()=>{
  expect(matrix.cells).toHaveLength(12);expect(new Set(matrix.cells.map(c=>c.cellId)).size).toBe(12)
  for(const demo of ['Demo-01','Demo-08','Demo-09']as const)for(const locale of ['en-CA','fr-CA']as const)for(const project of ['desktop','mobile']){
   const c=rehearsalCell(demo,locale,project);expect(c.viewport).toEqual(project==='mobile'?{width:390,height:844}:{width:1440,height:900})
  }
  expect(()=>rehearsalCell('Demo-01','en-CA','tablet')).toThrow()
  const original=JSON.parse(readFileSync(path.resolve('e2e/helpers/served-phase-manifest.json'),'utf8'))
  expect(JSON.stringify(original)).not.toContain('qualified-joins.spec.ts')
 })
 it('binds every literal test title and private config to the separate matrix through the actual TypeScript AST',()=>{
  const source=ts.createSourceFile('actual.ts',readFileSync('e2e/frozen-demo-rehearsal/qualified-joins.spec.ts','utf8'),ts.ScriptTarget.Latest,true)
  const titles:string[]=[];let forbidden=0
  const visit=(n:ts.Node)=>{
   if(ts.isCallExpression(n)&&ts.isIdentifier(n.expression)&&n.expression.text==='test'){
    const callback=n.arguments[1];expect(ts.isArrowFunction(callback)&&ts.isBlock(callback.body)).toBe(true)
    if(ts.isArrowFunction(callback)&&ts.isBlock(callback.body))expect(callback.body.statements[0].getText(source)).toBe('requirePrivateQualifiedTest(info)')
    const title=n.arguments[0];expect(ts.isTemplateExpression(title)).toBe(true)
    if(ts.isTemplateExpression(title)){expect(title.templateSpans).toHaveLength(1);expect(title.templateSpans[0].expression.getText(source)).toBe('locale');titles.push(title.head.text)}
   }
   if(ts.isPropertyAccessExpression(n)&&ts.isIdentifier(n.expression)&&n.expression.text==='test'&&['skip','fixme','only','fail'].includes(n.name.text))forbidden++
   ts.forEachChild(n,visit)
  };visit(source);expect(titles).toHaveLength(3);expect(forbidden).toBe(0)
  expect(matrix.cells.every(c=>titles.some(t=>c.titlePath[0]===t+c.locale))).toBe(true)
  const config=readFileSync('playwright.frozen-demo-rehearsal.config.ts','utf8')
  expect(config).toContain("requireQualifiedPhaseConfig('playwright.frozen-demo-rehearsal.config.ts')")
  expect(readFileSync('playwright.config.ts','utf8')).toContain("'e2e/frozen-demo-rehearsal/**'")
  expect(config).toMatch(/workers:1,retries:0,repeatEach:1/);expect(config).toMatch(/trace:'off',screenshot:'off',video:'off'/)
 })
 it('selects the actual matching French packet rather than first English packet',()=>{
  const p=validatePacketPrerequisite(packet(),expected);expect(p.packetId).toBe(uuid(3));expect(p.caseId).toBe(uuid(4));expect(p.packetScenarioRunId).toBe(uuid(5))
 })
 it.each(['complete','authorityClosed']as const)('refuses unfinished packet evidence: %s',key=>{const p=packet();p[key]=false;expect(()=>validatePacketPrerequisite(p,expected)).toThrow()})
 it.each(['candidateSha','fingerprint','runId','project','viewport','locale']as const)('rejects substituted matching-receipt provenance: %s',key=>{
  const p=packet();const row=p.receipts[1] as unknown as Record<string,unknown>;row[key]=key==='viewport'?{width:1440,height:900}:'different';expect(()=>validatePacketPrerequisite(p,expected)).toThrow()
 })
 it('refuses duplicate locale, crosspacket tuple and nonprivate/symlink state; accepts actual owned file read',()=>{
  const p=packet();p.receipts[0].locale='fr-CA';expect(()=>validatePacketPrerequisite(p,expected)).toThrow()
  const reused=packet();reused.receipts[1].packet=reused.receipts[0].packet;expect(()=>validatePacketPrerequisite(reused,expected)).toThrow()
  const stale=packet();stale.receipts[0].candidateSha='d'.repeat(40);expect(()=>validatePacketPrerequisite(stale,expected)).toThrow()
  const empty=packet();Object.assign(empty.receipts[1],{signedView:{},readback:{},transfer:{}});expect(()=>validatePacketPrerequisite(empty,expected)).toThrow()
  const wrongBuild=packet();wrongBuild.servedBuild={...servedBuild,artifactId:'another-unit-build'};expect(()=>validatePacketPrerequisite(wrongBuild,expected)).toThrow()
  const wrong=packet();wrong.receipts[1].packet={...wrong.packets[0],caseId:uuid(99)};expect(()=>validatePacketPrerequisite(wrong,expected)).toThrow()
  const dir=realpathSync(mkdtempSync(path.join(os.tmpdir(),'ue-demo-source-')));chmodSync(dir,0o700)
  try{
   const file=path.join(dir,'packet-accessibility-mobile.json');writeFileSync(file,JSON.stringify(packet()),{mode:0o600});expect(readPacketPrerequisite(dir,expected).packetId).toBe(uuid(3))
   chmodSync(file,0o644);expect(()=>readPacketPrerequisite(dir,expected)).toThrow();rmSync(file);const target=path.join(dir,'retained.json');writeFileSync(target,JSON.stringify(packet()),{mode:0o600});symlinkSync(target,file);expect(()=>readPacketPrerequisite(dir,expected)).toThrow()
  }finally{rmSync(dir,{recursive:true,force:true})}
 })
 it('validates measured cell/actual gate data and rejects config-only, reused-source-run, raw phase identity and false qualification',()=>{
  expect(validateRehearsalReceipt(receipt()).cellId).toBe('Demo-09/fr-CA/mobile')
  for(const mutate of [(r:ReturnType<typeof receipt>)=>{r.measuredViewport.width=1440},(r:ReturnType<typeof receipt>)=>{r.domLanguage='en-CA'},(r:ReturnType<typeof receipt>)=>{r.scenarioRunId=uuid(5)},(r:ReturnType<typeof receipt>)=>{r.actual.gates.revokedRouting.status=400},(r:ReturnType<typeof receipt>)=>{r.actual.after.sample=2},(r:ReturnType<typeof receipt>)=>{r.actual.packetRow.id=uuid(99)},(r:ReturnType<typeof receipt>)=>{Object.assign(r,{phaseExecutionRunId:uuid(11)})},(r:ReturnType<typeof receipt>)=>{r.qualification='NATIVE_PASS'}]){
   const r=receipt();mutate(r);expect(()=>validateRehearsalReceipt(r)).toThrow()
  }
 })
 it('refuses the wrong member/resource direction, preexisting own cases and borrowed cell identity',()=>{
  const c=rehearsalCell('Demo-01','fr-CA','mobile'),actorUserId='ue-qa-frozen01-fr-mobile',targetCaseId=uuid(19)
  const r={...receipt(),...c,actual:{actorUserId,initialOwnOpenCaseCount:0,initialState:{openClaims:[]},authentication:{mfaStatus:200},caseId:uuid(17),filing:{claimId:uuid(17)},proof:{claimId:uuid(17)},boundary:{actorUserId,targetCaseId,targetOwnerUserId:'another-member',before:{claim_id:targetCaseId,member_id:'another-member'},after:{claim_id:targetCaseId,member_id:'another-member'},read:{status:404},attach:{status:404},list:{status:200,caseIds:[uuid(17)]}}}}
  expect(validateRehearsalReceipt(r).demoId).toBe('Demo-01')
  for(const mutation of [(v:typeof r)=>{v.actual.initialOwnOpenCaseCount=1},(v:typeof r)=>{v.actual.actorUserId='ue-qa-frozen01-en-mobile'},(v:typeof r)=>{v.actual.boundary.targetOwnerUserId=actorUserId},(v:typeof r)=>{v.actual.boundary.actorUserId='an-officer'},(v:typeof r)=>{v.actual.boundary.list.caseIds.push(targetCaseId)}]){const v=structuredClone(r);mutation(v);expect(()=>validateRehearsalReceipt(v)).toThrow()}
 })
 it('keeps approved offices distinct from external election certification and requires physical succession evidence',()=>{
  const c=rehearsalCell('Demo-08','fr-CA','mobile'),r={...receipt(),...c,actual:{appointment:{pending:{status:'pending_approval'},activation:{assignmentId:uuid(30)}},observed:[{id:uuid(31)},{id:uuid(32)}],successionAudits:[{id:uuid(33)},{id:uuid(34)},{id:uuid(35)}],result:{certification:'NOT_CERTIFIED'},externalCertification:'NOT_CREATED',certifiedElectionResult:'NOT_ASSERTED'}}
  expect(validateRehearsalReceipt(r).demoId).toBe('Demo-08');r.actual.result.certification='CERTIFIED';expect(()=>validateRehearsalReceipt(r)).toThrow()
  r.actual.result.certification='NOT_CERTIFIED';r.actual.successionAudits=[];expect(()=>validateRehearsalReceipt(r)).toThrow()
 })

})
