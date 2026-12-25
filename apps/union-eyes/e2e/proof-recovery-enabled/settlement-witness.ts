import assert from 'node:assert/strict'
import {constants,openSync,fstatSync,readFileSync,closeSync} from 'node:fs'
import {createHash} from 'node:crypto'
import path from 'node:path'
import {assertPassedServedProviderQualification,assertServedSettlementOwner,type ServedSettlementOwner} from './settlement-contract'
const hash=(b:Buffer)=>createHash('sha256').update(b).digest('hex')
export function readPrivateSettlementWitness(file:string,expected?:string,max=4*1024*1024){
 assert.ok(path.isAbsolute(file),'ABSOLUTE_PRIVATE_SETTLEMENT_WITNESS_REQUIRED')
 const fd=openSync(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
 try{const stat=fstatSync(fd);assert.ok(stat.isFile()&&stat.size>0&&stat.size<=max,'BOUNDED_SETTLEMENT_WITNESS_REQUIRED');assert.equal(stat.mode&0o077,0,'PRIVATE_SETTLEMENT_WITNESS_REQUIRED')
  const bytes=readFileSync(fd);assert.equal(bytes.length,stat.size);const sha256=hash(bytes);if(expected)assert.equal(sha256,expected,'EXACT_SETTLEMENT_WITNESS_DIGEST_REQUIRED');return {bytes,sha256}
 }finally{closeSync(fd)}
}
const json=(file:string,expected:string)=>JSON.parse(readPrivateSettlementWitness(file,expected).bytes.toString())as unknown
const lines=(file:string,expected:string)=>{const text=readPrivateSettlementWitness(file,expected,1024*1024).bytes.toString().trim().split('\n');assert.ok(text.length<=128);return text.map(line=>JSON.parse(line)as unknown)}
export function loadServedSettlementQualification(binding:{ownerPlanPath:string;ownerPlanSha256:string},manifest:Parameters<typeof assertServedSettlementOwner>[1]){
 const owner=assertServedSettlementOwner(json(binding.ownerPlanPath,binding.ownerPlanSha256),manifest)
 const q=owner.providerQualification
 assertPassedServedProviderQualification(owner,{plan:json(q.planPath,q.planSha256),provider:lines(q.providerReceiptPath,q.providerReceiptSha256),native:lines(q.nativeReceiptPath,q.nativeReceiptSha256)})
 return owner
}
export function assertServedPlatformTransport(value:string,owner:ServedSettlementOwner,operator:string){
 const url=new URL(value),canonical=new URL(operator)
 assert.equal(url.protocol,canonical.protocol);assert.equal(url.hostname,'127.0.0.1');assert.equal(url.hostname,canonical.hostname);assert.equal(url.port,canonical.port)
 assert.equal(url.pathname,'/'+owner.platformDatabaseName);assert.notEqual(url.pathname,canonical.pathname,'SEPARATE_PLATFORM_CANONICAL_DATABASE_REQUIRED')
 assert.equal(url.username,owner.platformPrincipal);assert.ok(url.password);assert.equal(url.search+url.hash,'')
 return value
}
