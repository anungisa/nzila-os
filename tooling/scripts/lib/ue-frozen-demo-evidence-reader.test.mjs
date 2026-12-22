/** OFFLINE source-unit fixtures use a disposable generated test key only.
 * They do not attest the actual configured recipient or independent readback. */
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createHash,generateKeyPairSync} from 'node:crypto'
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,readdirSync,existsSync,rmSync,realpathSync,statSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import envelope from './ue-private-evidence-envelope.cjs'
import {recoverFrozenDemoEvidence} from './ue-frozen-demo-evidence-reader.mjs'
import {MATRIX_PHASES} from './ue-frozen-demo-evidence.mjs'
const hash=bytes=>createHash('sha256').update(bytes).digest('hex'),pair=generateKeyPairSync('rsa',{modulusLength:3072})
const recipient={publicKeyPem:pair.publicKey.export({type:'spki',format:'pem'}).toString(),spkiSha256:hash(pair.publicKey.export({type:'spki',format:'der'}))}
const canary='synthetic-offline-private-receipt-NEVER-PUBLIC'
function fixture({phase=false,phaseId='demo-07',runId='00000000-0000-4000-8000-000000000001',completePhase=false,contextOverride={},referenceChange=null}={}){
 const parent=realpathSync(mkdtempSync(path.join(tmpdir(),'ue-offline-reader-unit-'))),artifactDirectory=path.join(parent,'artifact');mkdirSync(artifactDirectory,{mode:0o700})
 const expectedContext={candidateSha:'a'.repeat(40),databaseFingerprint:'b'.repeat(64),artifactIdentitySha256:'c'.repeat(64),runtimeBindingSha256:'d'.repeat(64)}
 const context={schema:phase?'UE_UX05_TRUSTED_RUNTIME/1':'UE_UX05_FINAL_ENVELOPE_CONTEXT/1',...expectedContext,...contextOverride,...(phase?{phaseId,phaseExecutionRunId:runId}:{programmeRunId:runId,recipientSpkiSha256:recipient.spkiSha256})}
 const cells=[];for(let n=1;n<=10;n++)for(const locale of ['en-CA','fr-CA'])for(const project of ['desktop','mobile'])cells.push({cellId:`Demo-${String(n).padStart(2,'0')}/${locale}/${project}`,syntheticUnitOnly:canary})
 const phaseReferences=[]
 if(!phase)for(const[id,index]of MATRIX_PHASES.map((id,index)=>[id,index])){
  const sub=fixture({phase:true,phaseId:id,runId:`00000000-0000-4000-8000-${String(index+2).padStart(12,'0')}`,completePhase:!(index===0&&referenceChange==='failed'),contextOverride:index===0&&referenceChange==='wrong-runtime'?{runtimeBindingSha256:'f'.repeat(64)}:{}})
  try{for(const file of sub.files)writeFileSync(path.join(artifactDirectory,file.file),readFileSync(path.join(sub.artifactDirectory,file.file)),{mode:0o600})
   writeFileSync(path.join(artifactDirectory,`${id}-${sub.index.context.phaseExecutionRunId}-index.json`),JSON.stringify(sub.index)+'\n',{mode:0o600})
   phaseReferences.push({phaseId:id,phaseExecutionRunId:sub.index.context.phaseExecutionRunId,custody:sub.index})
  }finally{rmSync(sub.parent,{recursive:true,force:true})}
 }
 if(referenceChange==='missing')phaseReferences.pop()
 const payload=Buffer.from(JSON.stringify({schema:phase?'UE_UX05_PRIVATE_PHASE/1':'UE_UX05_PRIVATE_MATRIX_JOIN/1',context,cells,phaseReferences,failures:[],acceptance:'NOT_ASSERTED',successful:phase?completePhase:true,sourceStable:true,runtimeRevalidated:true,driver:{code:completePhase?0:1,reaped:true,signal:null,cleanupUnverified:false,bounded:false,timedOut:false,ioFailed:false,spawnFailed:false}})),contentSha256=hash(payload),files=[]
 const midpoint=Math.floor(payload.length/2),chunks=[payload.subarray(0,midpoint),payload.subarray(midpoint)]
 chunks.forEach((bytes,part)=>{
  const aad=phase?{...context,schema:'UE_UX05_ENVELOPE_CONTEXT/1',kind:'MATRIX',part,parts:2,contentSha256,recipientSpkiSha256:recipient.spkiSha256}:{...context,part,parts:2,contentSha256}
  const box=Buffer.from(JSON.stringify(envelope.sealPrivateEvidenceBytes(bytes,recipient,Buffer.from(JSON.stringify(aad))))+'\n'),file=phase?`${phaseId}-${context.phaseExecutionRunId}-matrix-${part}.json`:`matrix-${context.programmeRunId}-${part}.json`
  writeFileSync(path.join(artifactDirectory,file),box,{mode:0o600});files.push({file,bytes:box.length,sha256:hash(box),plaintextSha256:hash(bytes),contentSha256,part,parts:2,...(phase?{kind:'MATRIX'}:{})})
 })
 const index=phase?{schema:'UE_UX05_ENCRYPTED_PHASE/1',context,recipient,status:completePhase?'CAPTURED_EXECUTED_SOURCE_RECEIPTS':'CAPTURED_FAILED_OR_PARTIAL',files}:{schema:'UE_UX05_ENCRYPTED_MATRIX_JOIN/1',context,status:'FORTY_EXECUTED_SOURCE_CELLS_CAPTURED_REVIEW_REQUIRED',cellIds:cells.map(cell=>cell.cellId),ciphertext:{files,contentSha256}}
 const indexName='matrix-index.json',writeIndex=()=>{const bytes=Buffer.from(JSON.stringify(index)+'\n');writeFileSync(path.join(artifactDirectory,indexName),bytes,{mode:0o600});return hash(bytes)}
 const result={parent,artifactDirectory,indexName,index,indexSha256:writeIndex(),expectedContext,recipient,privateKey:pair.privateKey,outputDirectory:path.join(parent,'plaintext'),payload,files,phaseReferences,writeIndex}
 return result
}
test('offline standard reader verifies ordered ciphertext/context/digests before recovering exact private bytes',()=>{
 const f=fixture();try{const receipt=recoverFrozenDemoEvidence(f)
  assert.equal(receipt.cellsRecovered,40);assert.equal(receipt.acceptance,'NOT_ASSERTED');assert.equal(receipt.recipientOwnership,'NOT_ATTESTED');assert.equal(receipt.independentWitness,'NOT_ATTESTED');assert.ok(!JSON.stringify(receipt).includes(canary))
  assert.equal(receipt.phaseIndexesVerified,MATRIX_PHASES.length);assert.equal(receipt.verifiedCiphertextParts,2*(MATRIX_PHASES.length+1))
  const bytes=Buffer.concat([0,1].map(n=>readFileSync(path.join(f.outputDirectory,`matrix-private-${n}.part`))));assert.deepEqual(bytes,f.payload)
  assert.equal(statSync(f.outputDirectory).mode&0o077,0);for(const name of readdirSync(f.outputDirectory))assert.equal(statSync(path.join(f.outputDirectory,name)).mode&0o077,0)
 }finally{rmSync(f.parent,{recursive:true,force:true})}
})
test('failed/partial phase remains partial after successful local byte recovery',()=>{
 const f=fixture({phase:true});try{const receipt=recoverFrozenDemoEvidence(f);assert.equal(receipt.sourceCaptureStatus,'CAPTURED_FAILED_OR_PARTIAL');assert.equal(receipt.cellsRecovered,0);assert.equal(receipt.sourceAssertionsReexecuted,false);assert.equal(receipt.acceptance,'NOT_ASSERTED')}finally{rmSync(f.parent,{recursive:true,force:true})}
})
test('source-unregistered phase cannot be admitted even with fully consistent ciphertext and expected digest',()=>{
 const f=fixture({phase:true,phaseId:'unregistered-phase'});try{assert.throws(()=>recoverFrozenDemoEvidence(f));assert.equal(existsSync(f.outputDirectory),false)}finally{rmSync(f.parent,{recursive:true,force:true})}
})
for(const change of ['failed','wrong-runtime','missing'])test('complete final matrix cannot conceal '+change+' referenced phase even with internally consistent source index/ciphertext',()=>{
 const f=fixture({referenceChange:change});try{assert.throws(()=>recoverFrozenDemoEvidence(f));assert.equal(existsSync(f.outputDirectory),false)}finally{rmSync(f.parent,{recursive:true,force:true})}
})
for(const[name,mutate]of [
 ['independent expected index digest',f=>{f.indexSha256='0'.repeat(64)}],
 ['same-source other runtime',f=>{f.expectedContext={...f.expectedContext,runtimeBindingSha256:'f'.repeat(64)}}],
 ['ciphertext bytes',f=>writeFileSync(path.join(f.artifactDirectory,f.files[0].file),'private malformed '+canary)],
 ['duplicate part',f=>{f.index.ciphertext.files[1]=f.index.ciphertext.files[0];f.indexSha256=f.writeIndex()}],
 ['unsafe file path',f=>{f.index.ciphertext.files[0].file='../not-allowed';f.indexSha256=f.writeIndex()}],
 ['missing part',f=>{f.index.ciphertext.files.pop();f.indexSha256=f.writeIndex()}],
 ['outer complete-content digest',f=>{f.index.ciphertext.contentSha256='0'.repeat(64);f.indexSha256=f.writeIndex()}],
 ['missing referenced phase index',f=>{const ref=f.phaseReferences[0];rmSync(path.join(f.artifactDirectory,`${ref.phaseId}-${ref.phaseExecutionRunId}-index.json`))}],
 ['altered referenced phase index',f=>{const ref=f.phaseReferences[0];writeFileSync(path.join(f.artifactDirectory,`${ref.phaseId}-${ref.phaseExecutionRunId}-index.json`),'{}')}],
])test('offline reader refuses '+name+' before writing any plaintext',()=>{const f=fixture();try{mutate(f);assert.throws(()=>recoverFrozenDemoEvidence(f));assert.equal(existsSync(f.outputDirectory),false)}finally{rmSync(f.parent,{recursive:true,force:true})}})
test('wrong private key cannot satisfy existing recipient identity or create output',()=>{
 const f=fixture(),other=generateKeyPairSync('rsa',{modulusLength:3072});try{assert.throws(()=>recoverFrozenDemoEvidence({...f,privateKey:other.privateKey}),/PRIVATE_EVIDENCE_OFFLINE_DECRYPT_OR_CONTEXT_REFUSED/);assert.equal(existsSync(f.outputDirectory),false)}finally{rmSync(f.parent,{recursive:true,force:true})}
})
test('existing unknown plaintext namespace is preserved and never overwritten',()=>{
 const f=fixture();mkdirSync(f.outputDirectory,{mode:0o700});writeFileSync(path.join(f.outputDirectory,'retained.json'),'retained')
 try{assert.throws(()=>recoverFrozenDemoEvidence(f));assert.equal(readFileSync(path.join(f.outputDirectory,'retained.json'),'utf8'),'retained');assert.deepEqual(readdirSync(f.outputDirectory),['retained.json'])}finally{rmSync(f.parent,{recursive:true,force:true})}
})
