import { createHash,createHmac,timingSafeEqual,randomUUID,type KeyObject } from 'node:crypto'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { drizzleExecutor } from '@/lib/authority/store/route-adapter'
import { readInstrumentHistory,instrumentContentHash } from '@/lib/authority/store/governance-instruments'
import { persistAtomicAudit } from '@/lib/audit/atomic-audit'
import { transferEnrollmentSchema,TRANSFER_ENROLLMENT_PREFIX } from './transfer-enrollment-contract'
import { readCurrentTransferEnrollment } from './transfer-enrollment'
import { admitInstitutionCaptureIn } from './institution-capture'
import { institutionTransportSecret,institutionTransportPart,createInstitutionKeyCapsule,authenticateInstitutionKeyCapsule,verifyInstitutionKeyConfirmation,usableInstitutionObjectSetDigest,INSTITUTION_CAPSULE_MAX_BYTES,type InstitutionObjectLocator } from './institution-key-capsule'
import { verifyProviderTransfer,providerTransferObjectSetDigest,encodeProviderTransferPart,type ProviderTransferAttempt,type ProviderTransferReader } from './provider-transfer-verification'
import { openPart,PART_MAX_BYTES,type StoredPart } from './organization-export'
import type { TenantExitActor } from './contract'
import {institutionDocumentChunkSchema} from './institution-document-custody-contract'
import {readBoundInstitutionDocumentChunk} from './institution-document-chunk'

export type ExitTransaction=<T>(work:(tx:RLSTx)=>Promise<T>)=>Promise<T>
export interface InstitutionTransferPorts{
  transaction:ExitTransaction;secret:string;
  readProof?:(operationId:string)=>Promise<unknown>;
  provider:ProviderTransferReader & {writeImmutableVersion(target:Readonly<{organizationId:string;programmeId:string;operationId:string;manifestSha256:string;objectId:string;requiredRetentionUntil:number}>,envelope:Uint8Array,signal:AbortSignal):Promise<{objectId:string;versionId:string;etag:string}>};
  witnessKey:Readonly<{witnessId:string;publicKey:KeyObject}>;
}
export async function appendExitLifecycleEvent(tx:RLSTx,actor:TenantExitActor,programmeId:string,operationId:string,eventType:string,payload:Record<string,unknown>){
  const exec=drizzleExecutor(tx),id=randomUUID()
  const prior=(await exec.query<{id:string;payload:Record<string,unknown>}>('SELECT id::text,payload FROM public.ue_tenant_exit_lifecycle_events WHERE organization_id=$1 AND programme_id=$2 AND operation_id=$3 AND event_type=$4',[actor.organizationId,programmeId,operationId,eventType])).rows[0]
  if(prior)return prior
  await exec.query('INSERT INTO public.ue_tenant_exit_lifecycle_events(id,organization_id,programme_id,operation_id,event_type,actor_user_id,payload) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)',[id,actor.organizationId,programmeId,operationId,eventType,actor.userId,JSON.stringify(payload)])
  await persistAtomicAudit(tx,{organizationId:actor.organizationId,userId:actor.userId,action:'tenant_exit.'+eventType,resourceType:'ue_tenant_exit_lifecycle_events',resourceId:id,details:{programmeId,operationId,...payload}})
  return {id,payload}
}
async function programmeIn(tx:RLSTx,actor:TenantExitActor,programmeId:string){
  const row=(await drizzleExecutor(tx).query<{phase:string;manifest_text:string;manifest_sha256:string;content_sha256:string;export_parts:number}>(`SELECT phase,manifest::text AS manifest_text,manifest_sha256,content_sha256,export_parts FROM public.ue_tenant_exit_programmes WHERE organization_id=$1 AND id=$2 FOR SHARE`,[actor.organizationId,programmeId])).rows[0]
  if(!row||!['exported','delivered'].includes(row.phase)||!row.manifest_text||!row.content_sha256||row.export_parts<1)throw Error('EXIT_TRANSFER_EXPORT_REQUIRED')
  return row
}
/** Intent is committed before any provider I/O. Recipient, destination, retention
 * and keys are derived from exact adopted source instruments, never HTTP fields.
 */
export async function prepareInstitutionTransfer(ports:InstitutionTransferPorts,actor:TenantExitActor,programmeId:string,operationId:string){
  return ports.transaction(async tx=>{
    const admitted=await admitInstitutionCaptureIn(tx,actor,programmeId),{exec,plan}=admitted,programme=await programmeIn(tx,actor,programmeId)
    const current=(await readInstrumentHistory(exec,{organizationId:actor.organizationId,kind:'policy',key:TRANSFER_ENROLLMENT_PREFIX+operationId})).current
    if(!current||operationId!==plan.transferOperationId)throw Error('EXIT_TRANSFER_ENROLLMENT_REQUIRED')
    const enrollment=transferEnrollmentSchema.parse(current.content),now=Date.now()
    const attempt:ProviderTransferAttempt={organizationId:actor.organizationId,programmeId,operationId,authorizationId:current.id,manifestSha256:programme.manifest_sha256,partCount:programme.export_parts,
      providerPrincipalId:enrollment.providerPrincipalId,destinationId:plan.destinationId,recipientId:plan.recipientId,initiatedBy:actor.userId,witnessId:enrollment.witnessId,witnessKeySha256:enrollment.witnessKeySha256,
      authorizedAt:now,expiresAt:Math.min(plan.expiresAt,enrollment.expiresAt),requiredRetentionUntil:enrollment.minimumRetentionUntil}
    const enrolled=await readCurrentTransferEnrollment(tx,actor,attempt)
    if(!enrolled?.recipientEncryptionKey||enrolled.policy.recipient.encryption?.sha256!==plan.recipientEncryption.sha256)throw Error('EXIT_TRANSFER_RECIPIENT_ENCRYPTION_ENROLLMENT_REQUIRED')
    const event=await appendExitLifecycleEvent(tx,actor,programmeId,operationId,'transfer_prepared',{attempt,classificationVersionId:admitted.versionId,classificationSha256:admitted.contentSha256,enrollmentSha256:enrolled.contentSha256,recipientEncryptionSha256:plan.recipientEncryption.sha256,transportProtocol:'isolated-attempt-rsa-oaep-256.v1'})
    const retained=event.payload.attempt as ProviderTransferAttempt
    if(retained.authorizationId!==current.id||event.payload.enrollmentSha256!==enrolled.contentSha256||!await readCurrentTransferEnrollment(tx,actor,retained))throw Error('EXIT_TRANSFER_PREPARED_ENROLLMENT_CHANGED')
    return retained
  })
}
async function loadAttempt(tx:RLSTx,actor:TenantExitActor,programmeId:string,operationId:string){
  const admitted=await admitInstitutionCaptureIn(tx,actor,programmeId),programme=await programmeIn(tx,actor,programmeId)
  const event=(await admitted.exec.query<{payload:{attempt:ProviderTransferAttempt;classificationVersionId:string;classificationSha256:string;enrollmentSha256:string}}>(`SELECT payload FROM public.ue_tenant_exit_lifecycle_events WHERE organization_id=$1 AND programme_id=$2 AND operation_id=$3 AND event_type='transfer_prepared'`,[actor.organizationId,programmeId,operationId])).rows[0]
  if(!event||event.payload.classificationVersionId!==admitted.versionId||event.payload.classificationSha256!==admitted.contentSha256||event.payload.attempt.manifestSha256!==programme.manifest_sha256||event.payload.attempt.initiatedBy!==actor.userId)throw Error('EXIT_TRANSFER_INTENT_CHANGED')
  const attempt=event.payload.attempt
  const enrollment=await readCurrentTransferEnrollment(tx,actor,attempt)
  if(attempt.organizationId!==actor.organizationId||attempt.programmeId!==programmeId||attempt.operationId!==operationId||attempt.partCount!==programme.export_parts||attempt.expiresAt<=Date.now()||attempt.recipientId!==admitted.plan.recipientId||attempt.destinationId!==admitted.plan.destinationId||operationId!==admitted.plan.transferOperationId||!enrollment?.recipientEncryptionKey||enrollment.policy.recipient.encryption?.sha256!==admitted.plan.recipientEncryption.sha256||event.payload.enrollmentSha256!==enrollment.contentSha256)throw Error('EXIT_TRANSFER_CURRENT_ENROLLMENT_REQUIRED')
  return {...event.payload,programme,enrollment}
}
async function loadPart(tx:RLSTx,actor:TenantExitActor,programmeId:string,sequence:number,secret:string){
  const exec=drizzleExecutor(tx)
  const part=(await exec.query<StoredPart>(`SELECT id::text,sequence,relation,row_count,nonce,tag,ciphertext,plaintext_sha256,plaintext_bytes FROM public.ue_tenant_exit_export_parts
    WHERE organization_id=$1 AND programme_id=$2 AND sequence=$3 AND plaintext_bytes BETWEEN 1 AND $4 AND octet_length(ciphertext)=plaintext_bytes`,[actor.organizationId,programmeId,sequence,PART_MAX_BYTES])).rows[0]
  if(!part)throw Error('EXIT_TRANSFER_PART_UNAVAILABLE')
  const admitted=await admitInstitutionCaptureIn(tx,actor,programmeId)
  const lines=openPart(actor.organizationId,programmeId,part,secret).toString('utf8').trim().split('\n')
  for(const line of lines){
   const plaintext=JSON.parse(line)
   if(!['ue.exit-institution-row.v1','ue.exit-institution-census.v1','ue.exit-institution-document-chunk.v1'].includes(plaintext.schema)||plaintext.organizationId!==actor.organizationId||plaintext.programmeId!==programmeId||plaintext.classificationVersionId!==admitted.versionId||plaintext.classificationSha256!==admitted.contentSha256||plaintext.recipientId!==admitted.plan.recipientId||plaintext.destinationId!==admitted.plan.destinationId)throw Error('EXIT_TRANSFER_CONTENT_AUTHORITY_CHANGED')
   if(plaintext.schema==='ue.exit-institution-row.v1'&&(typeof plaintext.key!=='string'||!/^[a-f0-9]{64}$/.test(plaintext.key)))throw Error('EXIT_TRANSFER_ROW_IDENTITY_CHANGED')
   if(plaintext.schema==='ue.exit-institution-document-chunk.v1'){
    const parsed=institutionDocumentChunkSchema.safeParse(plaintext)
    if(!parsed.success||lines.length!==1||part.row_count!==1)throw Error('EXIT_TRANSFER_DOCUMENT_CHUNK_INVALID')
    const chunk=parsed.data,rule=admitted.plan.documents.find(document=>document.versionId===chunk.versionId)
    if(!rule||rule.disposition!=='portable')throw Error('EXIT_TRANSFER_DOCUMENT_CHUNK_AUTHORITY_CHANGED')
    readBoundInstitutionDocumentChunk(chunk,{organizationId:actor.organizationId,programmeId,recipientId:admitted.plan.recipientId,destinationId:admitted.plan.destinationId,classificationVersionId:admitted.versionId,classificationSha256:admitted.contentSha256},{...rule,totalBytes:rule.sizeBytes},part.relation).bytes.fill(0)
   }
  }
  return part
}
type UploadedObject=InstitutionObjectLocator&{sha256:string;bytes:number}
type CapsuleCommit=InstitutionObjectLocator&{sha256:string;bytes:number}
type UploadState={transferOperationId:string;authorizationId:string;manifestSha256:string;objects:UploadedObject[];capsule:CapsuleCommit|null;finished:boolean;wireObjectSetSha256:string|null}
const uploadMac=(state:UploadState,secret:string)=>createHmac('sha256',secret).update(JSON.stringify(['ue.institution-upload-checkpoint.v1',instrumentContentHash(state)])).digest('hex')
async function uploadStateIn(tx:RLSTx,actor:TenantExitActor,programmeId:string,attempt:ProviderTransferAttempt,storageSecret:string){
 const payload=(await drizzleExecutor(tx).query<{payload:UploadState&{checkpointMac:string}}>(`SELECT payload FROM public.ue_tenant_exit_lifecycle_events WHERE organization_id=$1 AND programme_id=$2 AND event_type='transfer_upload_checkpoint' AND payload->>'transferOperationId'=$3 ORDER BY jsonb_array_length(payload->'objects') DESC,(payload->>'finished')::boolean DESC,created_at DESC,id DESC LIMIT 1`,[actor.organizationId,programmeId,attempt.operationId])).rows[0]?.payload
 if(!payload)return {transferOperationId:attempt.operationId,authorizationId:attempt.authorizationId,manifestSha256:attempt.manifestSha256,objects:[],capsule:null,finished:false,wireObjectSetSha256:null} as UploadState
 const {checkpointMac,...state}=payload
 if(!/^[a-f0-9]{64}$/.test(checkpointMac)||!timingSafeEqual(Buffer.from(checkpointMac,'hex'),Buffer.from(uploadMac(state,institutionTransportSecret(attempt,storageSecret)),'hex'))||state.authorizationId!==attempt.authorizationId||state.manifestSha256!==attempt.manifestSha256||!Array.isArray(state.objects)||state.objects.length>attempt.partCount)throw Error('EXIT_UPLOAD_CHECKPOINT_CHANGED')
 return state
}
async function readCapsule(ports:InstitutionTransferPorts,current:Awaited<ReturnType<typeof loadAttempt>>,object:InstitutionObjectLocator,signal:AbortSignal){
 const {attempt,enrollment}=current
 if(object.objectId!==attempt.operationId)throw Error('EXIT_CAPSULE_OBJECT_BINDING_INVALID')
 const target={...attempt,objectId:object.objectId,versionId:object.versionId}
 const metadata=await ports.provider.inspectImmutableVersion(target,signal)
 if(!metadata||metadata.versionId!==object.versionId||metadata.etag!==object.etag||metadata.immutability!=='locked'||metadata.lockedUntil===null||metadata.lockedUntil<attempt.requiredRetentionUntil||!Number.isSafeInteger(metadata.bytes)||metadata.bytes<1||metadata.bytes>INSTITUTION_CAPSULE_MAX_BYTES)throw Error('EXIT_CAPSULE_PROVIDER_VERSION_UNVERIFIED')
 const stored=await ports.provider.readImmutableVersion(target,{ifMatch:object.etag,maxBytes:metadata.bytes,signal})
 if(!stored||stored.versionId!==object.versionId||stored.etag!==object.etag||stored.bytes.byteLength!==metadata.bytes)throw Error('EXIT_CAPSULE_PROVIDER_READBACK_UNVERIFIED')
 const capsule=authenticateInstitutionKeyCapsule(stored.bytes,attempt,institutionTransportSecret(attempt,ports.secret),enrollment.policy.recipient.encryption!.sha256)
 if(capsule.manifestText!==current.programme.manifest_text||capsule.contentSha256!==current.programme.content_sha256)throw Error('EXIT_CAPSULE_EXPORT_CHANGED')
 return {capsule,commit:{...object,sha256:createHash('sha256').update(stored.bytes).digest('hex'),bytes:stored.bytes.byteLength}}
}
/** Bounded idempotent upload checkpoints survive process/connection loss. Each
 * wire part uses an isolated attempt key, with deterministic nonces over its
 * immutable identity. Only a final authenticated RSA capsule releases that
 * one attempt key and its manifest to the enrolled recipient.
 */
export async function uploadInstitutionTransfer(ports:InstitutionTransferPorts,actor:TenantExitActor,programmeId:string,operationId:string,input:{maxObjects?:number}={}){
 const max=input.maxObjects??1
 if(!Number.isInteger(max)||max<1||max>10)throw Error('EXIT_UPLOAD_BATCH_BOUNDS')
 const current=await ports.transaction(tx=>loadAttempt(tx,actor,programmeId,operationId)),{attempt}=current
 if(ports.provider.providerPrincipalId!==attempt.providerPrincipalId||ports.provider.destinationId!==attempt.destinationId)throw Error('EXIT_TRANSFER_PROVIDER_DESTINATION_CHANGED')
 const state=await ports.transaction(tx=>uploadStateIn(tx,actor,programmeId,attempt,ports.secret))
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000)
 try{
  const stop=Math.min(attempt.partCount,state.objects.length+max)
  for(let sequence=state.objects.length+1;sequence<=stop;sequence++){
   const part=await ports.transaction(async tx=>{await loadAttempt(tx,actor,programmeId,operationId);return loadPart(tx,actor,programmeId,sequence,ports.secret)})
   const wire=encodeProviderTransferPart(institutionTransportPart(part,attempt,ports.secret));controller.signal.throwIfAborted()
   const object=await ports.provider.writeImmutableVersion({...attempt,objectId:part.id},wire,controller.signal)
   if(object.objectId!==part.id||typeof object.versionId!=='string'||!/^"[\x21\x23-\x7e]+"$/.test(object.etag))throw Error('EXIT_UPLOAD_OBJECT_BINDING_INVALID')
   state.objects.push({...object,sha256:createHash('sha256').update(wire).digest('hex'),bytes:wire.length})
  }
  if(state.objects.length===attempt.partCount&&!state.capsule){
   const refreshed=await ports.transaction(tx=>loadAttempt(tx,actor,programmeId,operationId))
   const wireDigest=providerTransferObjectSetDigest(state.objects)
   const bytes=createInstitutionKeyCapsule({attempt,recipientEncryptionKey:refreshed.enrollment.recipientEncryptionKey!,recipientEncryptionSha256:refreshed.enrollment.policy.recipient.encryption!.sha256,
    manifestText:refreshed.programme.manifest_text,contentSha256:refreshed.programme.content_sha256,wireObjectSetSha256:wireDigest,objects:state.objects.map(({objectId,versionId,etag})=>({objectId,versionId,etag}))},ports.secret)
   const locator=await ports.provider.writeImmutableVersion({...attempt,objectId:attempt.operationId},bytes,controller.signal)
   const observed=await readCapsule(ports,refreshed,locator,controller.signal)
   if(observed.capsule.wireObjectSetSha256!==wireDigest)throw Error('EXIT_CAPSULE_OBJECT_SET_CHANGED')
   state.capsule=observed.commit;state.wireObjectSetSha256=wireDigest;state.finished=true
  }
  const retained=await ports.transaction(async tx=>{
   await loadAttempt(tx,actor,programmeId,operationId)
   const prior=await uploadStateIn(tx,actor,programmeId,attempt,ports.secret)
   const common=Math.min(prior.objects.length,state.objects.length)
   for(let index=0;index<common;index++)if(instrumentContentHash(prior.objects[index])!==instrumentContentHash(state.objects[index]))throw Error('EXIT_UPLOAD_CHECKPOINT_CONFLICT')
   if(prior.objects.length>state.objects.length||prior.finished)return prior
   await appendExitLifecycleEvent(tx,actor,programmeId,randomUUID(),'transfer_upload_checkpoint',{...state,checkpointMac:uploadMac(state,institutionTransportSecret(attempt,ports.secret))})
   return state
  })
  return {operationId,objectVersions:retained.objects.map(({objectId,versionId,etag})=>({objectId,versionId,etag})),uploadedParts:retained.objects.length,expectedParts:attempt.partCount,finished:retained.finished,capsule:retained.capsule,wireObjectSetSha256:retained.wireObjectSetSha256,providerVerified:false as const}
 }finally{clearTimeout(timer)}
}
/** Independent signed possession + provider HEAD/version/readback + witness are
 * verified before a durable receipt and the existing delivered phase advance.
 * A caller-supplied digest or upload acknowledgment cannot settle this method.
 */
export async function verifyAndSettleInstitutionTransfer(ports:InstitutionTransferPorts,actor:TenantExitActor,programmeId:string,operationId:string,proof:{objectVersions:unknown;witness:unknown;identityChallenge:unknown;keyConfirmation?:unknown}){
  const initial=await ports.transaction(tx=>loadAttempt(tx,actor,programmeId,operationId))
  let result:Awaited<ReturnType<typeof verifyProviderTransfer>>|{status:'unverified';reason:'recipient_key_confirmation_unverified'}=await verifyProviderTransfer({attempt:initial.attempt,manifestText:initial.programme.manifest_text,contentSha256:initial.programme.content_sha256,storedPartCount:initial.programme.export_parts,exportKey:institutionTransportSecret(initial.attempt,ports.secret),...proof},{
    provider:ports.provider,witnessKey:ports.witnessKey,
    readCurrentEnrollment:attempt=>ports.transaction(async tx=>{await loadAttempt(tx,actor,programmeId,operationId);return readCurrentTransferEnrollment(tx,actor,attempt)}),
    loadStoredPart:sequence=>ports.transaction(async tx=>institutionTransportPart(await loadPart(tx,actor,programmeId,sequence,ports.secret),initial.attempt,ports.secret)),
  })
  let keyEvidence:{commit:CapsuleCommit}|null=null
  if(result.status==='verified'){
   try{
    const current=await ports.transaction(tx=>loadAttempt(tx,actor,programmeId,operationId))
    const confirmation=verifyInstitutionKeyConfirmation({proof:proof.keyConfirmation,attempt:current.attempt,wireObjectSetSha256:result.objectSetSha256,contentSha256:current.programme.content_sha256,secret:institutionTransportSecret(current.attempt,ports.secret),recipientKey:current.enrollment.recipientKey,witnessKey:ports.witnessKey.publicKey})
    if(!confirmation)throw Error('EXIT_RECIPIENT_KEY_CONFIRMATION_REQUIRED')
    const recorded=await ports.transaction(tx=>uploadStateIn(tx,actor,programmeId,current.attempt,ports.secret))
    if(!recorded.finished||!recorded.capsule||instrumentContentHash(recorded.capsule)!==instrumentContentHash(confirmation.capsule)||instrumentContentHash(recorded.objects.map(({objectId,versionId,etag})=>({objectId,versionId,etag})))!==instrumentContentHash(proof.objectVersions))throw Error('EXIT_RECIPIENT_COMMITTED_UPLOAD_REQUIRED')
    const observed=await readCapsule(ports,current,confirmation.capsule,AbortSignal.timeout(10000))
    if(instrumentContentHash(observed.capsule.objects)!==instrumentContentHash(proof.objectVersions))throw Error('EXIT_RECIPIENT_MANIFEST_LOCATORS_CHANGED')
    if(observed.commit.sha256!==confirmation.capsule.sha256||observed.commit.bytes!==confirmation.capsule.bytes||observed.capsule.wireObjectSetSha256!==result.objectSetSha256)throw Error('EXIT_RECIPIENT_CAPSULE_READBACK_CHANGED')
    keyEvidence={commit:observed.commit}
   }catch{result={status:'unverified',reason:'recipient_key_confirmation_unverified'}}
  }
  return ports.transaction(async tx=>{
    const current=await loadAttempt(tx,actor,programmeId,operationId)
    if(result.status!=='verified'){
      await appendExitLifecycleEvent(tx,actor,programmeId,operationId,'transfer_refused',{reason:result.reason})
      return result
    }
    if(current.attempt.authorizationId!==result.identityEnrollment.versionId||current.attempt.expiresAt<=Date.now())throw Error('EXIT_TRANSFER_AUTHORITY_CHANGED')
    const receipt={...result,wireObjectSetSha256:result.objectSetSha256,objectSetSha256:usableInstitutionObjectSetDigest(result.objectSetSha256,keyEvidence!.commit.sha256),recipientDecryptionVerified:true,manifestDelivered:true,recipientEncryptionSha256:current.enrollment.policy.recipient.encryption!.sha256,keyCapsule:keyEvidence!.commit,totalObjectCount:result.objectCount+1,institutionalContentAuthorityVerified:true,classificationVersionId:current.classificationVersionId,classificationSha256:current.classificationSha256,
      proofSha256:instrumentContentHash({objectVersions:proof.objectVersions,witness:proof.witness,identityChallenge:proof.identityChallenge,keyConfirmation:proof.keyConfirmation})}
    const previous=(await drizzleExecutor(tx).query<{id:string;payload:{receipt:typeof receipt}}>("SELECT id::text,payload FROM public.ue_tenant_exit_lifecycle_events WHERE organization_id=$1 AND programme_id=$2 AND operation_id=$3 AND event_type='transfer_verified'",[actor.organizationId,programmeId,operationId])).rows[0]
    if(previous){if(previous.payload.receipt.proofSha256!==receipt.proofSha256||previous.payload.receipt.objectSetSha256!==receipt.objectSetSha256)throw Error('EXIT_TRANSFER_RECEIPT_CONFLICT');return {status:'verified' as const,receiptId:previous.id,receipt:previous.payload.receipt}}
    const event=await appendExitLifecycleEvent(tx,actor,programmeId,operationId,'transfer_verified',{receipt,proof})
    if(current.programme.phase==='exported')await drizzleExecutor(tx).query(`UPDATE public.ue_tenant_exit_programmes SET phase='delivered',delivered_by=$3,delivered_at=clock_timestamp(),recipient=$4,receipt_sha256=content_sha256 WHERE organization_id=$1 AND id=$2 AND phase='exported'`,[actor.organizationId,programmeId,actor.userId,current.attempt.recipientId])
    return {status:'verified' as const,receiptId:event.id,receipt}
  })
}
