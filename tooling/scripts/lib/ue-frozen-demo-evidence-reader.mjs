/** OFFLINE key-holder tool. No network, provider activation or key upload.
 * Encryption is not producer authentication: the expected index digest and
 * candidate/runtime tuple must come from independently trusted CI custody. */
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {closeSync,constants,fstatSync,lstatSync,mkdirSync,openSync,readFileSync,realpathSync} from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import envelope from './ue-private-evidence-envelope.cjs'
import policy from './ue-private-qualification-environment.cjs'
import {openEvidencePublisher,MATRIX_PHASES} from './ue-frozen-demo-evidence.mjs'
const hash=bytes=>createHash('sha256').update(bytes).digest('hex'),same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
const sha=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)
function inputBytes(directory,name,maximum){
 assert.ok(path.isAbsolute(directory)&&realpathSync(directory)===directory&&/^[a-z0-9][a-z0-9.-]{0,127}$/.test(name),'UX05_OFFLINE_EXACT_INPUT_REQUIRED')
 const file=path.join(directory,name);assert.equal(realpathSync(file),file)
 const fd=openSync(file,constants.O_RDONLY|constants.O_NOFOLLOW)
 try{const stat=fstatSync(fd);assert.ok(stat.isFile()&&stat.nlink===1&&stat.size>0&&stat.size<=maximum);return readFileSync(fd)}finally{closeSync(fd)}
}
function decodeIndex({index,artifactDirectory,expectedContext,recipient,privateKey,tally}){
 const phase=index.schema==='UE_UX05_ENCRYPTED_PHASE/1';assert.ok(phase||index.schema==='UE_UX05_ENCRYPTED_MATRIX_JOIN/1')
 if(phase){assert.ok(MATRIX_PHASES.includes(index.context?.phaseId));assert.match(index.context?.phaseExecutionRunId??'',/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i);assert.ok(['CAPTURED_EXECUTED_SOURCE_RECEIPTS','CAPTURED_FAILED_OR_PARTIAL'].includes(index.status))}
 for(const key of ['candidateSha','databaseFingerprint','artifactIdentitySha256','runtimeBindingSha256'])assert.equal(index.context?.[key],expectedContext[key],'UX05_OFFLINE_RUNTIME_CONTEXT_MISMATCH')
 assert.equal(phase?index.recipient?.spkiSha256:index.context?.recipientSpkiSha256,recipient.spkiSha256)
 const files=phase?index.files:index.ciphertext?.files
 assert.ok(Array.isArray(files)&&files.length>0&&files.length<=32)
 const groups=new Map()
 for(const file of files){
  const kind=phase?file.kind:'MATRIX'
  assert.ok(['MATRIX','EVENTS','DIAGNOSTICS'].includes(kind)&&Number.isSafeInteger(file.part)&&Number.isSafeInteger(file.parts)&&file.parts>=1&&file.parts<=16&&file.part>=0&&file.part<file.parts&&sha(file.sha256)&&sha(file.plaintextSha256)&&sha(file.contentSha256))
  const name=phase?`${index.context.phaseId}-${index.context.phaseExecutionRunId}-${kind.toLowerCase()}-${file.part}.json`:`matrix-${index.context.programmeRunId}-${file.part}.json`
  assert.equal(file.file,name);assert.ok(!tally.names.has(name));tally.names.add(name)
  const bytes=inputBytes(artifactDirectory,name,24*1024*1024);tally.bytes+=bytes.length;assert.ok(tally.bytes<=128*1024*1024);assert.equal(hash(bytes),file.sha256);assert.equal(bytes.length,file.bytes)
  const aad=phase?{...index.context,schema:'UE_UX05_ENVELOPE_CONTEXT/1',kind,part:file.part,parts:file.parts,contentSha256:file.contentSha256,recipientSpkiSha256:recipient.spkiSha256}:{...index.context,part:file.part,parts:file.parts,contentSha256:file.contentSha256}
  const plaintext=envelope.openPrivateEvidenceBytes(JSON.parse(bytes),privateKey,recipient.spkiSha256,Buffer.from(JSON.stringify(aad)))
  assert.equal(hash(plaintext),file.plaintextSha256)
  if(file.plaintextBytes!==undefined)assert.equal(plaintext.length,file.plaintextBytes)
  const parts=groups.get(kind)??[];parts.push({metadata:file,plaintext});groups.set(kind,parts)
 }
 assert.ok(groups.has('MATRIX'))
 let payload
 for(const[kind,parts]of groups){
  parts.sort((a,b)=>a.metadata.part-b.metadata.part);assert.equal(parts.length,parts[0].metadata.parts)
  for(let i=0;i<parts.length;i++){assert.equal(parts[i].metadata.part,i);assert.equal(parts[i].metadata.parts,parts.length);assert.equal(parts[i].metadata.contentSha256,parts[0].metadata.contentSha256)}
  const bytes=Buffer.concat(parts.map(part=>part.plaintext));assert.equal(hash(bytes),parts[0].metadata.contentSha256)
  if(kind==='MATRIX'){if(!phase)assert.equal(hash(bytes),index.ciphertext.contentSha256,'UX05_OFFLINE_COMPLETE_MATRIX_DIGEST_REQUIRED');payload=JSON.parse(bytes);assert.ok(same(payload.context,index.context));assert.equal(payload.acceptance,'NOT_ASSERTED');assert.equal(payload.schema,phase?'UE_UX05_PRIVATE_PHASE/1':'UE_UX05_PRIVATE_MATRIX_JOIN/1')}
 }
 return{index,phase,groups,payload,partCount:files.length}
}
export function recoverFrozenDemoEvidence({artifactDirectory,indexName,indexSha256,expectedContext,recipient,privateKey,outputDirectory}){
 policy.requirePrivateQualificationEnvironment(process.env)
 assert.ok(sha(indexSha256)&&/^[a-f0-9]{40}$/.test(expectedContext?.candidateSha??'')&&['databaseFingerprint','artifactIdentitySha256','runtimeBindingSha256'].every(key=>sha(expectedContext[key])),'UX05_OFFLINE_INDEPENDENT_EXPECTATIONS_REQUIRED')
 const indexBytes=inputBytes(artifactDirectory,indexName,2*1024*1024);assert.equal(hash(indexBytes),indexSha256,'UX05_OFFLINE_TRUSTED_INDEX_DIGEST_REQUIRED')
 const decoded=[],tally={bytes:0,names:new Set()}
 try{
  const main=decodeIndex({index:JSON.parse(indexBytes),artifactDirectory,expectedContext,recipient,privateKey,tally});decoded.push(main)
  const{index,phase,payload}=main
  let cellsVerified=0
  if(!phase){
   const expected=[];for(let n=1;n<=10;n++)for(const locale of ['en-CA','fr-CA'])for(const project of ['desktop','mobile'])expected.push(`Demo-${String(n).padStart(2,'0')}/${locale}/${project}`)
   const cells=payload.cells.map(cell=>cell.cellId);assert.equal(new Set(cells).size,cells.length)
   assert.deepEqual([...cells].sort(),expected.sort());assert.deepEqual([...cells].sort(),[...index.cellIds].sort());cellsVerified=cells.length
   assert.equal(index.status,'FORTY_EXECUTED_SOURCE_CELLS_CAPTURED_REVIEW_REQUIRED','UX05_INCOMPLETE_MATRIX_USE_PHASE_INSPECTION');assert.deepEqual(payload.failures,[])
   const references=payload.phaseReferences
   assert.ok(Array.isArray(references)&&references.length===MATRIX_PHASES.length,'UX05_OFFLINE_EXACT_PHASE_REFERENCE_POPULATION_REQUIRED')
   assert.deepEqual(references.map(ref=>ref.phaseId).sort(),[...MATRIX_PHASES].sort())
   for(const reference of references){
    const custody=reference.custody
    assert.equal(custody?.status,'CAPTURED_EXECUTED_SOURCE_RECEIPTS','UX05_OFFLINE_FAILED_PHASE_REFUSED')
    assert.equal(custody.context?.phaseId,reference.phaseId);assert.equal(custody.context.phaseExecutionRunId,reference.phaseExecutionRunId)
    const name=`${reference.phaseId}-${reference.phaseExecutionRunId}-index.json`,expected=Buffer.from(JSON.stringify(custody)+'\n'),bytes=inputBytes(artifactDirectory,name,2*1024*1024)
    assert.equal(hash(bytes),hash(expected),'UX05_OFFLINE_EXACT_REFERENCED_PHASE_INDEX_REQUIRED')
    const part=decodeIndex({index:JSON.parse(bytes),artifactDirectory,expectedContext,recipient,privateKey,tally});decoded.push(part)
    assert.equal(part.payload.successful,true);assert.equal(part.payload.sourceStable,true);assert.equal(part.payload.runtimeRevalidated,true)
    const driver=part.payload.driver;assert.equal(driver?.code,0);assert.equal(driver.reaped,true)
    for(const key of ['signal','cleanupUnverified','bounded','timedOut','ioFailed','spawnFailed'])assert.ok(!driver[key])
   }
  }
  // No plaintext is written before ALL referenced phase bytes and contexts have
  // verified. A single-phase invocation remains available for failure recovery.
  assert.ok(path.isAbsolute(outputDirectory)&&realpathSync(path.dirname(outputDirectory))===path.dirname(outputDirectory))
  const parent=lstatSync(path.dirname(outputDirectory));assert.ok(parent.isDirectory()&&parent.uid===process.getuid?.()&&!(parent.mode&0o022))
  mkdirSync(outputDirectory,{mode:0o700});const writer=openEvidencePublisher(outputDirectory),outputs=[]
  try{
   for(const item of decoded){const prefix=item.phase?`${item.index.context.phaseId}-${item.index.context.phaseExecutionRunId}-`:''
    for(const[kind,parts]of item.groups)for(const{metadata,plaintext}of parts)outputs.push({...writer.write(`${prefix}${kind.toLowerCase()}-private-${metadata.part}.part`,plaintext),scope:item.phase?item.index.context.phaseId:'MATRIX_JOIN',kind,part:metadata.part,parts:metadata.parts,contentSha256:metadata.contentSha256})
   }
   const receipt={schema:'UE_UX05_OFFLINE_DECRYPT_READBACK/1',readbackRunId:randomUUID(),classification:'ACTUAL_LOCAL_DECRYPT_AND_BYTE_CONTEXT_READBACK_ONLY',expectedContext,indexSha256,recipientSpkiSha256:recipient.spkiSha256,indexKind:index.schema,sourceCaptureStatus:index.status,verifiedCiphertextParts:decoded.reduce((total,item)=>total+item.partCount,0),phaseIndexesVerified:phase?1:decoded.length-1,phaseIndexPopulation:phase?'SINGLE_PHASE_INSPECTION_ONLY':'ALL_SOURCE_REQUIRED_PHASES',cellsRecovered:cellsVerified,plaintextFiles:outputs,sourceAssertionsReexecuted:false,recipientOwnership:'NOT_ATTESTED',independentWitness:'NOT_ATTESTED',acceptance:'NOT_ASSERTED',managedForwardRollback:'SEPARATE_CURRENT_NATIVE_RECEIPT_JOIN_REQUIRED'}
   writer.write('readback-receipt.json',Buffer.from(JSON.stringify(receipt)+'\n'));return receipt
  }finally{writer.close()}
 }finally{for(const item of decoded)for(const parts of item.groups.values())for(const part of parts)part.plaintext.fill(0)}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 let keyBytes
 try{
  policy.requirePrivateQualificationEnvironment(process.env)
  const args=process.argv.slice(2),names=['--artifact-directory','--index','--expected-index-sha256','--expected-candidate','--expected-database-fingerprint','--expected-artifact-identity-sha256','--expected-runtime-binding-sha256','--private-key-file','--output-directory']
  assert.equal(args.length,names.length*2);const values={}
  for(let i=0;i<args.length;i+=2){assert.ok(names.includes(args[i])&&!Object.hasOwn(values,args[i])&&args[i+1]);values[args[i]]=args[i+1]}
  const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..'),candidate=values['--expected-candidate']
  assert.equal(execFileSync('git',['--no-optional-locks','status','--porcelain','--untracked-files=all'],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim(),'')
  const recipient=envelope.readReviewedEvidenceRecipient(root,candidate),keyFile=values['--private-key-file'];assert.ok(path.isAbsolute(keyFile)&&realpathSync(keyFile)===keyFile)
  const fd=openSync(keyFile,constants.O_RDONLY|constants.O_NOFOLLOW)
  try{const stat=fstatSync(fd);assert.ok(stat.isFile()&&stat.nlink===1&&stat.uid===process.getuid?.()&&!(stat.mode&0o077)&&stat.size>0&&stat.size<=65536);keyBytes=readFileSync(fd)}finally{closeSync(fd)}
  const receipt=recoverFrozenDemoEvidence({artifactDirectory:values['--artifact-directory'],indexName:values['--index'],indexSha256:values['--expected-index-sha256'],expectedContext:{candidateSha:candidate,databaseFingerprint:values['--expected-database-fingerprint'],artifactIdentitySha256:values['--expected-artifact-identity-sha256'],runtimeBindingSha256:values['--expected-runtime-binding-sha256']},recipient,privateKey:keyBytes,outputDirectory:values['--output-directory']})
  process.stdout.write(JSON.stringify(receipt)+'\n')
 }catch{process.stderr.write('UX05_OFFLINE_DECRYPT_READBACK_REFUSED_PRIVATE_INPUTS_WITHHELD\n');process.exitCode=1}
 finally{keyBytes?.fill(0)}
}
