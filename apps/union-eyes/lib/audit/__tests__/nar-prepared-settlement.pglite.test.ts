/** Real durable custody/ledger guards with actual HMAC/V2 cryptography. Provider is an owned deterministic object port. */
import { PGlite } from '@electric-sql/pglite'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterEach,beforeEach,expect,it } from 'vitest'
import { createNarV2RecordEnvelope,verifyNarV2RecordEnvelope,canonicalStringify,type NarRecord,type NarStorageRef,type NarV2RecordEnvelope } from '@nzila/nar'
import type { DecisionProofAdapterRequest,DecisionRecord } from '@nzila/decision-core'
import { settlePreparedNar,preparedNarIntentHash,type PreparedNarDependencies } from '../nar-prepared-settlement'
let db:PGlite,depth:number,live:boolean,failLedger:boolean,failAfterUpload:boolean,uploads:number,preparations:number
const key='synthetic-component-secret-value-at-least-32-bytes'
const identity={provider:'azure_key_vault_secret' as const,vaultOrigin:'https://controlled-vault.vault.azure.net',secretName:'nar-signing-secret' as const,providerVersion:'a'.repeat(32),keyId:'a'.repeat(32)}
const governance={governanceVersionId:randomUUID(),governanceContentSha256:'c'.repeat(64)}
const org=randomUUID(),decision:DecisionRecord={id:randomUUID(),organizationId:org,domain:'labour',resourceType:'claim',resourceId:randomUUID(),actor:{id:'synthetic-retained-actor',type:'user'},input:{value:'original business mutation'},policy:{id:'synthetic',version:'1',domain:'labour'},outcome:{status:'approved'},createdAt:'2026-01-01T00:00:00.000Z'}
const context={decisionType:'synthetic.test',actionType:'test',entry:{}} as DecisionProofAdapterRequest
let objects:Map<string,NarRecord>
const snapshot=()=>db.query<{original:NarV2RecordEnvelope;final:NarV2RecordEnvelope|null;status:string}>('SELECT original,final,status FROM audit_nar_prepared_settlements').then(r=>r.rows)
const deps=():PreparedNarDependencies=>({
 transaction:async(_org,work)=>db.transaction(async tx=>{depth++;try{return await work(tx)}finally{depth--}}),
 admit:async()=>{if(!live)throw Error('SYNTHETIC_LEASE_NOT_CURRENT')},
 head:async tx=>(await tx.query<{nar_hash:string}>('SELECT nar_hash FROM audit_records ORDER BY created_at DESC LIMIT 1')).rows[0]?.nar_hash,
 prepare:async previousHash=>{preparations++;return createNarV2RecordEnvelope({decision,decisionType:context.decisionType,actionType:context.actionType,previousHash,isGenesis:!previousHash},identity,key,governance)},
 finalize:async(original,storage)=>createNarV2RecordEnvelope({decision:original.record.payload,recordId:original.record.id,createdAt:original.record.createdAt,decisionType:context.decisionType,actionType:context.actionType,previousHash:original.record.seal.previousHash,isGenesis:!original.record.seal.previousHash,storage},identity,key,{...governance,preparedIntentSha256:preparedNarIntentHash(original)}),
 upload:async record=>{expect(depth).toBe(0);expect(await snapshot()).toHaveLength(1);uploads++;const prior=objects.get(record.id);if(prior)expect(canonicalStringify(record)).toBe(canonicalStringify(prior));else objects.set(record.id,structuredClone(record));if(failAfterUpload)throw Object.assign(Error('Synthetic lost acknowledgement'),{statusCode:503});return {type:'azure_blob',uri:'https://owned.invalid/'+record.id,immutable:true,retentionUntil:'2099-01-01T00:00:00.000Z'} satisfies NarStorageRef},
 verify:async envelope=>{expect((await verifyNarV2RecordEnvelope(envelope,envelope.seal.identity,key)).valid).toBe(true)},
 verifyProvider:async record=>{expect(depth).toBe(0);return objects.has(record.id)?{status:'verified'}:{status:'conflict',reason:'PROVIDER_OBJECT_MISSING'}},
 persist:async(tx,i)=>{if(failLedger)throw Object.assign(Error('Synthetic ledger outage'),{code:'08006'});const e=i.final!,r=e.record;await tx.query(`INSERT INTO audit_records(id,decision_record_id,organization_id,decision_type,action_type,actor_id,actor_type,resource_type,resource_id,policy_id,policy_version,input_hash,outcome_hash,payload,nar_hash,nar_signature,previous_hash,key_id,storage_type,storage_uri,immutable,retention_until,created_at,nar_v2_envelope,nar_prepared_decision)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24::jsonb,$25)`,[r.id,r.decisionRecordId,r.organizationId,r.decisionType,r.actionType,r.actorId,r.actorType,r.resourceType,r.resourceId,r.policyId,r.policyVersion,r.inputHash,r.outcomeHash,JSON.stringify(r.payload),r.seal.hash,r.seal.signature,r.seal.previousHash??null,r.seal.keyId,r.storage!.type,r.storage!.uri,true,r.storage!.retentionUntil,r.createdAt,JSON.stringify(e),decision.id])},
})
beforeEach(async()=>{db=new PGlite();depth=0;live=true;failLedger=false;failAfterUpload=false;uploads=0;preparations=0;objects=new Map();for(const name of ['20260501_nar_audit_records.sql','20260502_nar_phase3_hardening.sql','20261210_nar_chain_linearity.sql','20261211_nar_chain_slots.sql','20261216_nar_prepared_settlement.sql'])await db.exec(readFileSync(new URL('../../../../../migrations/platform/'+name,import.meta.url),'utf8'))})
afterEach(async()=>db?.close())
it('commits original object custody before provider I/O and atomically settles exact ledger plus final custody',async()=>{
 const result=await settlePreparedNar(decision,context,deps());expect(result.verified).toBe(true);expect(preparations).toBe(1);expect(uploads).toBe(1);expect((await snapshot())[0]).toMatchObject({status:'settled'});expect((await db.query('SELECT id FROM audit_records')).rows).toEqual([{id:result.auditRecordId}])
})
it('reuses identical object identity after upload success followed by lost acknowledgement',async()=>{
 failAfterUpload=true;await expect(settlePreparedNar(decision,context,deps())).rejects.toThrow('lost acknowledgement');const original=(await snapshot())[0].original;expect((await snapshot())[0].status).toBe('prepared');failAfterUpload=false;await settlePreparedNar(decision,context,deps());expect((await snapshot())[0].original).toEqual(original);expect(preparations).toBe(1);expect(objects.size).toBe(1);expect(uploads).toBe(2)
})
it('retains a verified immutable orphan when ledger persistence fails, then recovers without another upload or signature preparation',async()=>{
 failLedger=true;await expect(settlePreparedNar(decision,context,deps())).rejects.toThrow('ledger outage');const before=await snapshot();expect(before[0].status).toBe('stored');expect((await db.query('SELECT id FROM audit_records')).rows).toEqual([]);failLedger=false;await settlePreparedNar(decision,context,deps());expect((await snapshot())[0].original).toEqual(before[0].original);expect((await snapshot())[0].final).toEqual(before[0].final);expect(preparations).toBe(1);expect(uploads).toBe(1)
})
it('does not accept a verified upload after the original lease is revoked and never replays the business decision',async()=>{
 const p=deps(),upload=p.upload;p.upload=async r=>{const result=await upload(r);live=false;return result};await expect(settlePreparedNar(decision,context,p)).rejects.toThrow('LEASE_NOT_CURRENT');expect((await snapshot())[0].status).toBe('prepared');expect(objects.size).toBe(1);expect((await db.query('SELECT id FROM audit_records')).rows).toEqual([])
})
it('refuses altered retained producer input and refuses custody rewrites or deletion',async()=>{
 failAfterUpload=true;await expect(settlePreparedNar(decision,context,deps())).rejects.toThrow();failAfterUpload=false;await expect(settlePreparedNar({...decision,input:{forged:true}},context,deps())).rejects.toThrow('BINDING_CONFLICT');await expect(db.query("UPDATE audit_nar_prepared_settlements SET original='{}'::jsonb")).rejects.toThrow('TRANSITION_REFUSED');await expect(db.query('DELETE FROM audit_nar_prepared_settlements')).rejects.toThrow('CUSTODY_RETAINED');expect(uploads).toBe(1)
})
it('refuses missing provider readback while preserving the stored orphan and partition reservation',async()=>{
 failLedger=true;await expect(settlePreparedNar(decision,context,deps())).rejects.toThrow();objects.clear();failLedger=false;await expect(settlePreparedNar(decision,context,deps())).rejects.toThrow('PROVIDER_OBJECT_MISSING');expect((await snapshot())[0].status).toBe('stored');expect((await db.query('SELECT id FROM audit_records')).rows).toEqual([])
})
it('refuses a second unsettled producer in the same partition before its provider write',async()=>{
 failAfterUpload=true;await expect(settlePreparedNar(decision,context,deps())).rejects.toThrow();const other={...decision,id:randomUUID()},p=deps();p.prepare=async()=>{throw Error('QUEUED_PRODUCER_MUST_NOT_SIGN')};await expect(settlePreparedNar(other,context,p)).rejects.toThrow('LEDGER_READ_UNAVAILABLE');expect(uploads).toBe(1);expect(preparations).toBe(1)
})

it('refuses an acknowledgement-only ledger callback at the physical settlement transition',async()=>{
 const p=deps();p.persist=async()=>undefined;await expect(settlePreparedNar(decision,context,p)).rejects.toThrow('NAR_PREPARED_LEDGER_REQUIRED');expect((await snapshot())[0].status).toBe('stored')
})

it('refuses a validly signed substituted final decision without losing original provider custody',async()=>{
 const p=deps();p.finalize=async(original,storage)=>createNarV2RecordEnvelope({decision:{...decision,input:{forged:true}},recordId:original.record.id,createdAt:original.record.createdAt,decisionType:context.decisionType,actionType:context.actionType,isGenesis:true,storage},identity,key)
 await expect(settlePreparedNar(decision,context,p)).rejects.toThrow('NAR_PREPARED_FINAL_BINDING_CONFLICT');expect((await snapshot())[0].status).toBe('prepared');expect(objects.size).toBe(1)
})
it('does not release a prepared partition for a direct legacy append or manufacture a settled state without a matching immutable ledger row',async()=>{
 failAfterUpload=true;await expect(settlePreparedNar(decision,context,deps())).rejects.toThrow();const p=deps(),row=(await db.query<import('../nar-prepared-settlement').PreparedNarIntent>('SELECT * FROM audit_nar_prepared_settlements')).rows[0]
 row.final=await p.finalize(row.original,{type:'azure_blob',uri:'https://owned.invalid/fixture',immutable:true,retentionUntil:'2099-01-01T00:00:00.000Z'})
 await expect(db.transaction(tx=>p.persist(tx,row))).rejects.toThrow('NAR_PREPARED_PARTITION_RESERVED')
 expect((await snapshot())[0].status).toBe('prepared')
})

it('retains the original signer custody when rotation occurs after upload and signs the bound receipt with the current identity',async()=>{
 const rotated={...identity,providerVersion:'b'.repeat(32),keyId:'b'.repeat(32)},p=deps()
 const originalFinalize=p.finalize
 p.finalize=async(original,storage)=>{
  await originalFinalize(original,storage)
  return createNarV2RecordEnvelope({decision:original.record.payload,recordId:original.record.id,createdAt:original.record.createdAt,decisionType:original.record.decisionType,actionType:original.record.actionType,isGenesis:true,storage},rotated,key,{...governance,preparedIntentSha256:preparedNarIntentHash(original)},{signedAt:'2026-12-16T12:00:00.000Z'})
 }
 const receipt=await settlePreparedNar(decision,context,p),row=(await snapshot())[0]
 expect(receipt.verified).toBe(true);expect(row.original.seal.identity).toEqual(identity);expect(row.final!.seal.identity).toEqual(rotated)
 expect(row.final!.preparedIntentSha256).toBe(preparedNarIntentHash(row.original));expect(row.final!.record.id).toBe(row.original.record.id);expect(uploads).toBe(1)
})

it('permits an empty pre-activation rollback and refuses rollback once original custody exists',async()=>{
 const migration=readFileSync(new URL('../../../../../migrations/platform/20261216_nar_prepared_settlement.sql',import.meta.url),'utf8'),rollback=readFileSync(new URL('../../../../../migrations/platform/20261216_nar_prepared_settlement.rollback.sql',import.meta.url),'utf8')
 await db.exec(rollback);expect((await db.query<{present:boolean}>("SELECT to_regclass('public.audit_nar_prepared_settlements') IS NOT NULL AS present")).rows[0].present).toBe(false)
 await db.exec(migration);failAfterUpload=true;await expect(settlePreparedNar(decision,context,deps())).rejects.toThrow('lost acknowledgement')
 await expect(db.exec(rollback)).rejects.toThrow('CUSTODY_REQUIRES_RETAINED_FORWARD_RECOVERY');await db.exec('ROLLBACK')
 expect((await snapshot())[0].status).toBe('prepared');expect(objects.size).toBe(1)
})
