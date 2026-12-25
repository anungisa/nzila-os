/** Established-envelope interoperability and genuine-source admission controls.
 * Generated keys below are disposable source-unit fixtures, never recipients. */
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createHash,createDecipheriv,generateKeyPairSync,privateDecrypt} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,realpathSync,symlinkSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import envelope from './ue-private-evidence-envelope.cjs'
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..')
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const pair=generateKeyPairSync('rsa',{modulusLength:3072})
const publicKeyPem=pair.publicKey.export({type:'spki',format:'pem'}).toString(),recipient={publicKeyPem,spkiSha256:sha(pair.publicKey.export({type:'spki',format:'der'}))}
const canary='synthetic-private-receipt-never-public-opaque-token'
function decrypt(box,aad=Buffer.from(box.aad,'base64')){
 const key=privateDecrypt({key:pair.privateKey,oaepHash:'sha256'},Buffer.from(box.wrappedKey,'base64'))
 try{const decipher=createDecipheriv('aes-256-gcm',key,Buffer.from(box.iv,'base64'));decipher.setAAD(aad);decipher.setAuthTag(Buffer.from(box.tag,'base64'));return Buffer.concat([decipher.update(Buffer.from(box.ciphertext,'base64')),decipher.final()])}finally{key.fill(0)}
}
test('established RSA-OAEP-SHA256+A256GCM wire decrypts exact UTF8 bytes with Node standard APIs',()=>{
 const bytes=Buffer.from(JSON.stringify({receipt:canary,french:'preuve privée éàç'})),aad=Buffer.from('synthetic-candidate:synthetic-document')
 const box=envelope.sealPrivateEvidenceBytes(bytes,recipient,aad)
 assert.deepEqual(Object.keys(box),['algorithm','aad','iv','wrappedKey','ciphertext','tag']);assert.equal(box.algorithm,'RSA-OAEP-SHA256+A256GCM')
 assert.deepEqual(decrypt(box),bytes);assert.ok(!JSON.stringify(box).includes(canary));assert.equal(Buffer.from(box.iv,'base64').length,12)
 const second=envelope.sealPrivateEvidenceBytes(bytes,recipient,aad);assert.notEqual(second.iv,box.iv);assert.notEqual(second.wrappedKey,box.wrappedKey)
})
test('standard authenticated decrypt refuses altered context/tag and different recipient key',()=>{
 const box=envelope.sealPrivateEvidenceBytes(Buffer.from(canary),recipient,Buffer.from('source-bound-context'))
 assert.throws(()=>decrypt(box,Buffer.from('other-source-context')))
 const altered={...box,tag:Buffer.alloc(16).toString('base64')};assert.throws(()=>decrypt(altered))
 assert.throws(()=>envelope.sealPrivateEvidenceBytes(Buffer.from(canary),{...recipient,spkiSha256:'0'.repeat(64)},Buffer.from('context')))
})
test('refuses weak/nonRSA/private-form keys and empty/oversized cleartext or context',()=>{
 const weak=generateKeyPairSync('rsa',{modulusLength:2048}),weakPem=weak.publicKey.export({type:'spki',format:'pem'}).toString()
 assert.throws(()=>envelope.inspectEvidenceRecipient(weakPem,sha(weak.publicKey.export({type:'spki',format:'der'}))))
 assert.throws(()=>envelope.inspectEvidenceRecipient(pair.privateKey.export({type:'pkcs8',format:'pem'}).toString(),recipient.spkiSha256))
 for(const bytes of [Buffer.alloc(0),Buffer.alloc(envelope.MAX_PLAINTEXT_BYTES+1)])assert.throws(()=>envelope.sealPrivateEvidenceBytes(bytes,recipient,Buffer.from('context')))
 assert.throws(()=>envelope.sealPrivateEvidenceBytes(Buffer.from('actual'),recipient,Buffer.alloc(0)))
})
function sourceFixture(mutate=()=>{}){
 const directory=realpathSync(mkdtempSync(path.join(tmpdir(),'ue-recipient-source-control-')))
 const record=JSON.parse(readFileSync(path.join(root,envelope.RECIPIENT_PATH))),provenance=JSON.parse(readFileSync(path.join(root,envelope.RECIPIENT_PROVENANCE_PATH)))
 mutate(record,provenance)
 const provenanceBytes=Buffer.from(JSON.stringify(provenance)+'\n');record.provenance.sha256=sha(provenanceBytes)
 const recordBytes=Buffer.from(JSON.stringify(record)+'\n')
 const entries=[[envelope.RECIPIENT_PATH,recordBytes],[envelope.RECIPIENT_PROVENANCE_PATH,provenanceBytes]]
 const plan='docs/union-eyes/bootstrap-v2/UE_CANONICAL_SCHEMA_V2_SOURCE_PLAN.json'
 entries.push([plan,Buffer.from(JSON.stringify({sourceCommitments:Object.fromEntries(entries.map(([file,bytes])=>[file,sha(bytes)]))})+'\n')])
 for(const[file,bytes]of entries){mkdirSync(path.dirname(path.join(directory,file)),{recursive:true});writeFileSync(path.join(directory,file),bytes)}
 const git=(...args)=>execFileSync('git',['-c','user.name=Synthetic source unit','-c','user.email=source-unit@example.invalid',...args],{cwd:directory,encoding:'utf8',stdio:['ignore','pipe','pipe']})
 git('init','--initial-branch=source-unit');git('add','.');git('commit','-m','Synthetic source-unit snapshot; no remote or runtime')
 return{directory,candidate:git('rev-parse','HEAD').trim(),git,record,plan}
}
test('genuine existing configured public key is accepted only with actual committed provenance and plan bytes',()=>{
 const fixture=sourceFixture()
 try{const actual=envelope.readReviewedEvidenceRecipient(fixture.directory,fixture.candidate)
  assert.equal(actual.spkiSha256,'7965afbbce6041bea0bf3eb270513db21c2cf70da9af0fcee9816da9d62cee23');assert.equal(actual.modulusLength,4096);assert.equal(actual.independentDecryptReadback,'UNVERIFIED')
 }finally{rmSync(fixture.directory,{recursive:true,force:true})}
})
for(const [name,mutate]of [
 ['new matching key',(record,provenance)=>{record.publicKeyPem=publicKeyPem;record.spkiSha256=recipient.spkiSha256;provenance.spkiSha256=recipient.spkiSha256;provenance.publicPemSha256=sha(publicKeyPem)}],
 ['different account',(_record,provenance)=>{provenance.authenticatedReadLogin='other-account'}],
 ['invented ownership',(_record,provenance)=>{provenance.independentRecipientOwnership='ATTESTED'}],
 ['wrong purpose',(record,provenance)=>{record.purpose=provenance.purpose='PRODUCTION'}],
 ['different API witness',(_record,provenance)=>{provenance.apiResponseSha256='0'.repeat(64)}],
])test('refuses fully committed self-consistent but unauthorized recipient provenance: '+name,()=>{
 const fixture=sourceFixture(mutate);try{assert.throws(()=>envelope.readReviewedEvidenceRecipient(fixture.directory,fixture.candidate),/PRIVATE_EVIDENCE_REVIEWED_RECIPIENT_NOT_ADMITTED/)}finally{rmSync(fixture.directory,{recursive:true,force:true})}
})
test('refuses dirty/missing/symlink source, stale HEAD and absent exact source-plan commitment',()=>{
 for(const mutation of [
  fixture=>writeFileSync(path.join(fixture.directory,envelope.RECIPIENT_PATH),'{}'),
  fixture=>rmSync(path.join(fixture.directory,envelope.RECIPIENT_PROVENANCE_PATH)),
  fixture=>{const file=path.join(fixture.directory,envelope.RECIPIENT_PATH);rmSync(file);symlinkSync(path.join(root,envelope.RECIPIENT_PATH),file)},
  fixture=>{const plan=JSON.parse(readFileSync(path.join(fixture.directory,fixture.plan)));delete plan.sourceCommitments[envelope.RECIPIENT_PROVENANCE_PATH];writeFileSync(path.join(fixture.directory,fixture.plan),JSON.stringify(plan));fixture.git('add','.');fixture.git('commit','-m','Synthetic missing commitment');fixture.candidate=fixture.git('rev-parse','HEAD').trim()},
 ]){const fixture=sourceFixture();try{mutation(fixture);assert.throws(()=>envelope.readReviewedEvidenceRecipient(fixture.directory,fixture.candidate))}finally{rmSync(fixture.directory,{recursive:true,force:true})}}
 const fixture=sourceFixture();try{assert.throws(()=>envelope.readReviewedEvidenceRecipient(fixture.directory,'0'.repeat(40)))}finally{rmSync(fixture.directory,{recursive:true,force:true})}
})
test('actual-parent diagnostic override is refused before the reader can spawn Git',()=>{
 const previous=process.env.NODE_DEBUG
 try{process.env.NODE_DEBUG='child_process';assert.throws(()=>envelope.readReviewedEvidenceRecipient('/not-a-repository','a'.repeat(40)),/PRIVATE_PHASE_DIAGNOSTIC_OVERRIDE_REFUSED/)}finally{if(previous===undefined)delete process.env.NODE_DEBUG;else process.env.NODE_DEBUG=previous}
})
