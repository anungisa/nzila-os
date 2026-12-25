/** Synthetic source-control fixtures only: no browser, server, provider or
 * native database is run and no fixture below is qualification evidence. */
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createHash,generateKeyPairSync,privateDecrypt,createDecipheriv,randomUUID} from 'node:crypto'
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,readdirSync,statSync,renameSync,symlinkSync,rmSync,realpathSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import ts from 'typescript'
import {SUPPLEMENT_PHASE,VIEWPORTS,FROZEN_SCRIPT_SHA256,FROZEN_DEMO_EXPECTATIONS,validateSupplementManifest,validateFrozenDemoProof,validateBrowserObservation,openEvidencePublisher,sealFrozenDemoPhase,readFrozenDemoJoinState,validateCurrentPhaseCustody,joinFrozenDemoMatrixRows} from './ue-frozen-demo-evidence.mjs'
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..'),hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const uuid=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`
const candidate='a'.repeat(40),fingerprint='b'.repeat(64),servedBuild={app:'union-eyes',gitSha:candidate,artifactId:'synthetic-unit-build-only'}
const context={schema:'UE_UX05_TRUSTED_RUNTIME/1',candidateSha:candidate,databaseFingerprint:fingerprint,runtimeBindingSha256:'c'.repeat(64),artifactIdentitySha256:hash(JSON.stringify(servedBuild.artifactId)),phaseExecutionRunId:uuid(1),phaseId:SUPPLEMENT_PHASE}
const pair=generateKeyPairSync('rsa',{modulusLength:3072}),recipient={publicKeyPem:pair.publicKey.export({type:'spki',format:'pem'}).toString(),spkiSha256:hash(pair.publicKey.export({type:'spki',format:'der'})),recordSha256:'d'.repeat(64),provenanceSha256:'e'.repeat(64),keyId:'SYNTHETIC_UNIT_KEY_NOT_ADOPTED'}
const canary='synthetic-private-token-NEVER-PUBLIC-κé'
const identity=(demo='01',locale='fr-CA',project='mobile')=>({project,file:'e2e/frozen-demo-rehearsal/qualified-joins.spec.ts',titlePath:[`Demo${demo} ${demo==='01'?'qualified MFA filing and unrelated-member boundary':demo==='08'?'qualified independent appointment and atomic succession':'qualified five refusal gates after exact packet'} · ${locale}`]})
function observation(locale='fr-CA',project='mobile'){
 const viewport=VIEWPORTS[project]
 return{schema:'UE_UX05_BROWSER_OBSERVATION/1',locale,project,viewport,measured:{language:locale,clientWidth:viewport.width,clientHeight:viewport.height,innerWidth:viewport.width,innerHeight:viewport.height,scrollWidth:viewport.width},pageObservationId:uuid(2),sequence:0,checks:{axeBlockingViolations:0,keyboardStops:1,keyboardTrap:false,missingVisibleFocus:0,overflow:false},source:'attachFrozenDemoBrowserObservation',observedAfterAssertions:true}
}
function supplement(){
 const actorUserId='ue-qa-frozen01-fr-mobile',targetCaseId=uuid(19),viewport=VIEWPORTS.mobile
 // Same actual emitted writer shape; rich receipt facts remain in actual,
 // while httpOrDbReceipt is the existing source boolean marker, not proof.
 return{schema:'UE_UX05_REHEARSAL_CELL/1',cellId:'Demo-01/fr-CA/mobile',demoId:'Demo-01',locale:'fr-CA',project:'mobile',viewport,scenarioRunId:uuid(7),candidateSha:candidate,servedBuild,buildEnvironment:'owned_local_canonical',sourceFingerprint:fingerprint,databaseFingerprint:fingerprint,measuredViewport:{width:390,height:844,clientWidth:390,scrollWidth:390},domLanguage:'fr-CA',browserObservation:{viewport,measuredViewport:{width:390,height:844,clientWidth:390,scrollWidth:390},domLanguage:'fr-CA',accessibility:{axe:{blockingViolations:[],violations:[]},keyboard:{tabStopCount:1,missingVisibleFocus:[],trap:null},geometry:{width:390,height:844}}},actorCapacity:'Synthetic source unit only',expected:'Synthetic source unit only',actual:{actorUserId,initialOwnOpenCaseCount:0,initialState:{memberships:[{user_id:actorUserId,is_active:true}],openClaims:[]},authentication:{loginStatus:200,mfaStatus:200,confirmedUserId:actorUserId,selectedOrganizationId:uuid(80)},caseId:uuid(17),filing:{claimId:uuid(17)},proof:{claimId:uuid(17)},persisted:{claim_id:uuid(17)},safeAcknowledgement:{heading:'Synthetic acknowledgement',message:'Synthetic source unit'},boundary:{actorUserId,targetCaseId,targetOwnerUserId:'another-member',read:{status:404,body:{code:'NOT_FOUND'}},attach:{status:404,body:{code:'NOT_FOUND'}},list:{status:200,caseIds:[uuid(17)]},before:{claim_id:targetCaseId,member_id:'another-member'},after:{claim_id:targetCaseId,member_id:'another-member'}}},httpOrDbReceipt:true,disposition:'EXECUTED',acceptance:'NOT_ASSERTED',qualification:'SERVED_COHORT_EXECUTION_ONLY'}
}
const proof=body=>({identity:identity(),name:'ux05-rehearsal-cell.json',bytes:Buffer.from(JSON.stringify(body))})
test('frozen ten scripts and the reviewed served matrix remain byte exact; the demo rehearsal is not one of its phases',()=>{
 const source=readFileSync(path.join(root,'apps/union-eyes/lib/reality/demo-scenarios.ts'),'utf8'),scripts=[...source.matchAll(/^    script: '([^']*)',$/gm)].map(match=>match[1])
 assert.equal(scripts.length,10);assert.deepEqual(Object.values(FROZEN_DEMO_EXPECTATIONS).map(row=>row[1]),scripts);assert.equal(hash(scripts.join('\n')),FROZEN_SCRIPT_SHA256)
 const bytes=readFileSync(path.join(root,'apps/union-eyes/e2e/helpers/served-phase-manifest.json')),{phases}=JSON.parse(bytes)
 assert.equal(hash(bytes),'1abe6fc95a1d54b392f70cc09ab8dadcac4996da046929effcb013682bc61f78');assert.equal(Object.values(phases).reduce((total,phase)=>total+phase.expectedInstances,0),615)
 assert.equal(phases[SUPPLEMENT_PHASE],undefined)
 // The original 24 phases held 372 instances. Two of them grew (every reachable page, three more journeys) and one phase was added; the other 22 are the original bytes.
 const grown={'step1-journeys':27,accessibility:218,'institution-journeys':78}
 for(const[name,instances]of Object.entries(grown))assert.equal(phases[name].expectedInstances,instances)
 const untouched=Object.entries(phases).filter(([name])=>!(name in grown))
 assert.equal(untouched.length,22);assert.equal(untouched.reduce((total,[,phase])=>total+phase.expectedInstances,0),372-24-56)
 assert.equal(hash(JSON.stringify(untouched)),'9ad9f252db5b974b983ac6cf1341841306b0dc3d73b4d950ce3a7e8b39f63810')
})
test('separate manifest has exactly12 actual named cells, strict locales/geometry and no extras',()=>{
 const titles={'Demo-01':'qualified MFA filing and unrelated-member boundary','Demo-08':'qualified independent appointment and atomic succession','Demo-09':'qualified five refusal gates after exact packet'}
 const manifest={schema:'UE_FROZEN_DEMO_REHEARSAL_MANIFEST/1',config:'playwright.frozen-demo-rehearsal.config.ts',file:'e2e/frozen-demo-rehearsal/qualified-joins.spec.ts',workers:1,retries:0,repeatEach:1,cells:[]}
 for(const[demoId,title]of Object.entries(titles))for(const locale of ['en-CA','fr-CA'])for(const project of ['desktop','mobile'])manifest.cells.push({cellId:`${demoId}/${locale}/${project}`,demoId,locale,project,viewport:VIEWPORTS[project],titlePath:[`${demoId.replace('-','')} ${title} · ${locale}`]})
 assert.equal(validateSupplementManifest(manifest).expectedInstances,12)
 for(const mutate of [m=>m.cells.pop(),m=>{m.cells[1]=m.cells[0]},m=>{m.cells[0].viewport={width:390,height:900}},m=>{m.retries=1},m=>{m.config='playwright.config.ts'},m=>{Object.assign(m.cells[0],{demoId:'constructor',cellId:'constructor/en-CA/desktop',titlePath:['constructor '+String(Object)+' · en-CA']})}]){const value=structuredClone(manifest);mutate(value);assert.throws(()=>validateSupplementManifest(value))}
})
test('actual-shaped new01 receipt retains six semantic fields and source-bound exact cell',()=>{
 const result=validateFrozenDemoProof(proof(supplement()),context)
 assert.equal(result.row.cellId,'Demo-01/fr-CA/mobile');assert.deepEqual(result.row.actual,supplement().actual);assert.deepEqual(result.row.httpOrDbReceipt,supplement());assert.equal(result.row.phaseExecutionRunId,context.phaseExecutionRunId);assert.notEqual(result.row.scenarioRunId,context.phaseExecutionRunId)
})
for(const[name,mutate]of [
 ['source candidate',body=>{body.candidateSha='f'.repeat(40)}],
 ['measured viewport',body=>{body.browserObservation.measuredViewport.width=1440}],
 ['failed axe',body=>{body.browserObservation.accessibility.axe.blockingViolations=[{id:canary}]}],
 ['preexisting case',body=>{body.actual.initialOwnOpenCaseCount=1}],
 ['wrong member direction',body=>{body.actual.boundary.targetOwnerUserId=body.actual.actorUserId}],
 ['missing semantic body',body=>{body.actual={steps:[{status:'passed'}]}}],
 ['wrong actual artifact',body=>{body.servedBuild={...body.servedBuild,artifactId:'other-build'}}],
])test('refuses actual-shaped substituted supplemental receipt: '+name,()=>{const body=supplement();mutate(body);assert.throws(()=>validateFrozenDemoProof(proof(body),context))})
test('complete self-consistent English body passes English source identity but cannot be substituted for the French source cell',()=>{
 const body=supplement(),actor='ue-qa-frozen01-en-mobile';Object.assign(body,{locale:'en-CA',cellId:'Demo-01/en-CA/mobile',domLanguage:'en-CA'});body.browserObservation.domLanguage='en-CA'
 Object.assign(body.actual,{actorUserId:actor});body.actual.authentication.confirmedUserId=actor;body.actual.boundary.actorUserId=actor;body.actual.initialState.memberships[0].user_id=actor
 const bytes=Buffer.from(JSON.stringify(body)),english={...proof(body),identity:identity('01','en-CA'),bytes}
 assert.equal(validateFrozenDemoProof(english,context).row.locale,'en-CA')
 assert.throws(()=>validateFrozenDemoProof({...english,identity:identity('01','fr-CA')},context),/UX05_PRODUCER_LOCALE_MISMATCH/)
})
test('old operations parenthesized title locale is bound to actual source identity, not body',()=>{
 const body={runId:uuid(8),candidateSha:candidate,fingerprint,actual:{locale:'fr-CA',restore:{status:'synthetic-source-unit'},alert:{id:1},execution:{id:2},incident:{id:3},support:{id:4},audit:[{id:5}],externalDelivery:'NOT_TESTED'}}
 const p={identity:{project:'mobile',file:'e2e/runtime/22-frozen-operations-demo.spec.ts',titlePath:['Demo10 actual operations, audited support consent and executed restore evidence (fr-CA)']},name:'Demo10-actual-operations-and-recovery.json',bytes:Buffer.from(JSON.stringify(body))}
 assert.equal(validateFrozenDemoProof(p,{...context,phaseId:'demo-10'}).row.locale,'fr-CA');body.actual.locale='en-CA';p.bytes=Buffer.from(JSON.stringify(body));assert.throws(()=>validateFrozenDemoProof(p,{...context,phaseId:'demo-10'}))
})
test('requires actual DOM geometry/language and passed axe/tab/focus observations',()=>{
 assert.equal(validateBrowserObservation(observation(),{locale:'fr-CA',project:'mobile'}).measured.innerWidth,390)
 for(const mutate of [v=>{v.measured.innerHeight=900},v=>{v.measured.language='en-CA'},v=>{v.checks.keyboardStops=0},v=>{v.checks.axeBlockingViolations=1},v=>{v.checks.missingVisibleFocus=1},v=>{v.measured.scrollWidth=900},v=>{v.observedAfterAssertions=false}]){const value=observation();mutate(value);assert.throws(()=>validateBrowserObservation(value,{locale:'fr-CA',project:'mobile'}))}
})
const temporary=()=>realpathSync(mkdtempSync(path.join(tmpdir(),'ue-demo-custody-control-')))
test('dirfd publisher refuses renamed/symlink replacement without writing through replacement or deleting original',()=>{
 const parent=temporary(),directory=path.join(parent,'owned');mkdirSync(directory,{mode:0o700});const publisher=openEvidencePublisher(directory)
 try{publisher.write('first.json',Buffer.from('{"safe":true}'));renameSync(directory,path.join(parent,'retained'));mkdirSync(path.join(parent,'replacement'),{mode:0o700});symlinkSync(path.join(parent,'replacement'),directory)
  assert.throws(()=>publisher.write('second.json',Buffer.from(canary)));assert.deepEqual(readdirSync(path.join(parent,'replacement')),[]);assert.equal(readFileSync(path.join(parent,'retained/first.json'),'utf8'),'{"safe":true}')
 }finally{publisher.close();rmSync(parent,{recursive:true,force:true})}
})
function phaseFixture({padding=0,driverFailure=false,packet=false}={}){
 const state=temporary(),evidence=path.join(state,'evidence');mkdirSync(evidence,{mode:0o700});const directory=path.join(evidence,'qualified-private-'+randomUUID());mkdirSync(directory,{mode:0o700})
 const manifest=JSON.parse(readFileSync(path.join(root,'apps/union-eyes/e2e/helpers/served-phase-manifest.json'))),phase=manifest.phases[packet?'packet':'demo-07'],ctx={...context,phaseId:packet?'packet':'demo-07',phaseExecutionRunId:randomUUID()}
 const report={status:'passed',runId:ctx.phaseExecutionRunId,proofAttachments:[]},events=Buffer.from(JSON.stringify({kind:'TEST_ERRORS',value:{errors:[{message:canary}]}})+'\n'),diagnostics=Buffer.from(canary)
 writeFileSync(path.join(directory,'runner-events.jsonl'),events,{mode:0o600});writeFileSync(path.join(directory,'diagnostics.log'),diagnostics,{mode:0o600})
 report.privateEvents={schema:'UE_QUALIFIED_PRIVATE_EVENTS/1',bytes:events.length,sha256:hash(events)}
 let index=0
 const add=(category,name,identity,body)=>{const bytes=Buffer.from(JSON.stringify(body)),privateReference=`proof-${index++}.json`;writeFileSync(path.join(directory,privateReference),bytes,{mode:0o600});report.proofAttachments.push({category,name,identity,privateReference,sha256:hash(bytes),bytes:bytes.length})}
 for(const entry of phase.assertions){
  const locale=entry.titlePath.at(-1).match(/ · (en-CA|fr-CA)$/)[1]
  const body={scenario:'Demo-07',runId:uuid(12),candidateSha:candidate,fingerprint,project:entry.project,actual:{locale,manifest:{id:uuid(13)},preview:{dryRun:true,succeeded:0},invalid:{succeeded:0},foreignStatus:403,committed:{succeeded:1},detail:{id:uuid(14)},seals:[{id:uuid(15)}],replay:{succeeded:1},stored:[{id:uuid(16)}],padding:'x'.repeat(padding)}}
  const packetBody={runId:uuid(12),candidateSha:candidate,fingerprint,project:entry.project,locale,packet:{packetId:uuid(21),caseId:uuid(22)},signedView:{records:[{id:1}]},readback:{records:[{id:2}]},transfer:{transferId:uuid(23)},archiveSha256:'f'.repeat(64),padding:'x'.repeat(padding)}
  add('UX05_PRIVATE_MATRIX',packet?'exact-packet-http-readback.json':'Demo07-actual-http-postgresql-receipts.json',entry,packet?packetBody:body)
  const observed=observation(locale,entry.project==='tablet'?'mobile':entry.project)
  if(entry.project==='tablet'){observed.project='tablet';observed.viewport={width:768,height:1024};Object.assign(observed.measured,{clientWidth:768,clientHeight:1024,innerWidth:768,innerHeight:1024,scrollWidth:768})}
  for(let n=0;n<(packet?4:1);n++)add('UX05_PRIVATE_BROWSER_OBSERVATION','ux05-browser-observation.json',entry,{...observed,pageObservationId:uuid(30+n)})
 }
 if(packet)for(const project of phase.projects)writeFileSync(path.join(state,`packet-accessibility-${project}.json`),JSON.stringify({schema:'ue.runtime-packet-accessibility.v1',candidateSha:candidate,fingerprint,complete:true,authorityClosed:true,padding:'p'.repeat(3*1024*1024)}),{mode:0o600})
 const driver={code:driverFailure?1:0,signal:null,reaped:true,cleanupUnverified:false,bounded:false,timedOut:false,ioFailed:false,spawnFailed:false,bytes:diagnostics.length,logSha256:hash(diagnostics)}
 return{state,directory,phase,context:ctx,report,driver,seal:()=>sealFrozenDemoPhase({state,recipient,context:ctx,privateRun:directory,phase,report,driver,runtimeRevalidated:true,sourceStable:true})}
}
function decryptFile(state,file){
 const box=JSON.parse(readFileSync(path.join(state,'ux05-encrypted',file.file))),key=privateDecrypt({key:pair.privateKey,oaepHash:'sha256'},Buffer.from(box.wrappedKey,'base64'))
 try{const cipher=createDecipheriv('aes-256-gcm',key,Buffer.from(box.iv,'base64'));cipher.setAAD(Buffer.from(box.aad,'base64'));cipher.setAuthTag(Buffer.from(box.tag,'base64'));const bytes=Buffer.concat([cipher.update(Buffer.from(box.ciphertext,'base64')),cipher.final()]);assert.equal(hash(bytes),file.plaintextSha256);return{bytes,aad:JSON.parse(Buffer.from(box.aad,'base64'))}}finally{key.fill(0)}
}
test('actual source-control seal retains private canary losslessly, emits only ciphertext/index and exact known contexts',()=>{
 const f=phaseFixture();try{const summary=f.seal();assert.equal(summary.status,'CAPTURED_EXECUTED_SOURCE_RECEIPTS');assert.equal(summary.capturedAttachmentCount,6);assert.equal(summary.cells.length,4);assert.ok(!JSON.stringify(summary).includes(canary));assert.equal(summary.independentDecryptReadback,'UNVERIFIED')
  const parts=summary.files.filter(file=>file.kind==='MATRIX').map(file=>decryptFile(f.state,file));assert.equal(parts[0].aad.schema,'UE_UX05_ENVELOPE_CONTEXT/1')
  const payload=JSON.parse(Buffer.concat(parts.map(part=>part.bytes)));assert.equal(payload.successful,true);assert.equal(payload.rawAttachments.length,12);assert.equal(payload.rows[0].browserObservations.length,1)
  const event=summary.files.find(file=>file.kind==='EVENTS');assert.ok(decryptFile(f.state,event).bytes.toString().includes(canary));assert.equal(readFrozenDemoJoinState(f.directory,summary,f.report).rows.length,6)
  for(const file of readdirSync(path.join(f.state,'ux05-encrypted'))){assert.ok(!readFileSync(path.join(f.state,'ux05-encrypted',file),'utf8').includes(canary));assert.equal(statSync(path.join(f.state,'ux05-encrypted',file)).mode&0o077,0)}
 }finally{rmSync(f.state,{recursive:true,force:true})}
})
test('large admitted real-shaped receipt population chunks above16MiB and remains readable by the actual private join reader',()=>{
 const f=phaseFixture({padding:920000,packet:true});try{const summary=f.seal(),files=summary.files.filter(file=>file.kind==='MATRIX')
  assert.equal(summary.status,'CAPTURED_EXECUTED_SOURCE_RECEIPTS');assert.ok(files.length>2)
  const decoded=files.map(file=>decryptFile(f.state,file));for(let index=0;index<files.length;index++){assert.equal(decoded[index].aad.part,index);assert.equal(decoded[index].aad.parts,files.length);assert.equal(decoded[index].aad.contentSha256,files[0].contentSha256)}
  const bytes=Buffer.concat(decoded.map(part=>part.bytes));assert.ok(bytes.length>16*1024*1024);assert.equal(hash(bytes),files[0].contentSha256)
  assert.ok(statSync(path.join(f.directory,'ux05-join.json')).size>16*1024*1024)
  assert.equal(readFrozenDemoJoinState(f.directory,summary,f.report).rows[5].actual.padding.length,920000)
 }finally{rmSync(f.state,{recursive:true,force:true})}
})
for(const[name,mutate]of [
 ['actual child failure',f=>{f.driver.code=1}],
 ['missing diagnostics',f=>rmSync(path.join(f.directory,'diagnostics.log'))],
 ['truncated diagnostics',f=>writeFileSync(path.join(f.directory,'diagnostics.log'),'short')],
 ['altered same-size diagnostics',f=>writeFileSync(path.join(f.directory,'diagnostics.log'),Buffer.alloc(f.driver.bytes,120))],
 ['missing reporter events',f=>rmSync(path.join(f.directory,'runner-events.jsonl'))],
 ['tampered reporter events',f=>writeFileSync(path.join(f.directory,'runner-events.jsonl'),canary+'altered')],
 ['missing matrix attachment',f=>{f.report.proofAttachments.shift()}],
 ['duplicate actual measurement',f=>{const a=f.report.proofAttachments[1],b=f.report.proofAttachments[3];b.identity=a.identity}],
])test('seals failed/partial evidence without PASS on '+name,()=>{const f=phaseFixture();try{mutate(f);const summary=f.seal();assert.equal(summary.status,'CAPTURED_FAILED_OR_PARTIAL');assert.ok(summary.files.some(file=>file.kind==='MATRIX'));assert.throws(()=>readFrozenDemoJoinState(f.directory,summary,f.report));assert.ok(!JSON.stringify(summary).includes(canary))}finally{rmSync(f.state,{recursive:true,force:true})}})
test('same candidate/database/artifact cannot join receipts from a different actual runtime process binding',()=>{
 const current={candidateSha:candidate,databaseFingerprint:fingerprint,artifactIdentitySha256:context.artifactIdentitySha256,runtimeBindingSha256:context.runtimeBindingSha256},custody={status:'CAPTURED_EXECUTED_SOURCE_RECEIPTS',context,recipient}
 assert.equal(validateCurrentPhaseCustody(custody,current,recipient),custody)
 assert.throws(()=>validateCurrentPhaseCustody({...custody,context:{...context,runtimeBindingSha256:'f'.repeat(64)}},current,recipient))
})
function fortyRows(){
 const rows=[]
 for(let number=1;number<=10;number++)for(const locale of ['en-CA','fr-CA'])for(const project of ['desktop','mobile']){
  const demoId='Demo-'+String(number).padStart(2,'0'),body={packet:{caseId:uuid(100+rows.length),packetId:uuid(200+rows.length),packetSha256:'f'.repeat(64)}}
  rows.push({cellId:`${demoId}/${locale}/${project}`,demoId,locale,project,kind:'MATRIX',candidateSha:candidate,databaseFingerprint:fingerprint,scenarioRunId:uuid(300+rows.length),actual:{},httpOrDbReceipt:body})
 }
 for(const row of rows.filter(row=>row.demoId==='Demo-08'))rows.push({...structuredClone(row),kind:'DRAFT_SUPPORT'})
 for(const row of rows.filter(row=>row.demoId==='Demo-09')){const packet=rows.find(p=>p.demoId==='Demo-03'&&p.locale===row.locale&&p.project===row.project);row.httpOrDbReceipt={prerequisites:{packet17:{candidateSha:candidate,fingerprint,packetScenarioRunId:packet.scenarioRunId,packetLocale:row.locale,packetProject:row.project,packetId:packet.httpOrDbReceipt.packet.packetId,caseId:packet.httpOrDbReceipt.packet.caseId,complete:true,authorityClosed:true}}};row.actual={packetRow:{packet_sha256:packet.httpOrDbReceipt.packet.packetSha256}}}
 return rows
}
test('exact40 join requires distinct cells, all08 committee/draft support and exact same-cell03→09 packet',()=>{
 const current={candidateSha:candidate,databaseFingerprint:fingerprint},rows=fortyRows();assert.equal(joinFrozenDemoMatrixRows(rows,current).cells.length,40);assert.deepEqual(joinFrozenDemoMatrixRows(rows,current).failures,[])
 for(const mutate of [r=>r.pop(),r=>r.push(r[0]),r=>{r[0].candidateSha='f'.repeat(40)},r=>{r.find(v=>v.demoId==='Demo-09').httpOrDbReceipt.prerequisites.packet17.packetLocale='wrong'},r=>{r.find(v=>v.demoId==='Demo-09').actual.packetRow.packet_sha256='0'.repeat(64)}]){const value=structuredClone(rows);mutate(value);assert.ok(joinFrozenDemoMatrixRows(value,current).failures.length>0)}
})
test('all real matrix setup/effect callsites are privately guarded; manually opened measurement callers are explicitly bound',()=>{
 const read=file=>ts.createSourceFile(file,readFileSync(path.join(root,file),'utf8'),ts.ScriptTarget.Latest,true)
 const shared=read('apps/union-eyes/e2e/helpers/frozen-demo-runtime.ts')
 const prepare=shared.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='prepareFrozenDemo');assert.equal(prepare.body.statements[0].getText(shared),'requirePrivateQualifiedTest(info)')
 for(const number of ['17','18','20','23','24']){
  const dir=path.join(root,'apps/union-eyes/e2e/runtime'),file=readdirSync(dir).find(file=>file.startsWith(number+'-')),source=read('apps/union-eyes/e2e/runtime/'+file)
  const visit=node=>{if(ts.isCallExpression(node)&&node.arguments.length>=1){const expression=node.expression.getText(source),callback=node.arguments.find(n=>ts.isArrowFunction(n));if(callback&&ts.isBlock(callback.body)&&['test','test.beforeAll'].includes(expression)){const first=callback.body.statements[0];assert.ok(ts.isExpressionStatement(first)&&ts.isCallExpression(first.expression));assert.equal(first.expression.getText(source),expression==='test'?'requirePrivateQualifiedTest(info)':'requirePrivateQualifiedHook(info)')}}ts.forEachChild(node,visit)};visit(source)
 }
 for(const file of ['apps/union-eyes/e2e/helpers/runtime-member-transfer.ts','apps/union-eyes/e2e/runtime/23-frozen-national-reporting-demo.spec.ts']){const text=readFileSync(path.join(root,file),'utf8'),bound=text.indexOf('bindFrozenDemoBrowserContext(page,info,locale)'),checked=text.lastIndexOf('checkFrozenDemoPage(page)');assert.ok(bound>=0&&checked>=0&&bound<checked)}
 const packet=readFileSync(path.join(root,'apps/union-eyes/e2e/runtime/17-packet-lifecycle-accessibility.spec.ts'),'utf8');assert.ok(packet.includes('completeRuntimeMemberTransfer({journey,packet,locale,browser,viewport,info})'))
})
