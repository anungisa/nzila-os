/** Owned synthetic qualification only. The ordinary sender stays authoritative;
 * this observer never replaces its provider or signs an inbox attestation. */
import assert from 'node:assert/strict'
import { createHash, createPublicKey, randomUUID, verify } from 'node:crypto'
import { closeSync, constants, existsSync, fsyncSync, lstatSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { isLocalQaRuntime } from '@/lib/runtime/production-guard'
import { parseEmailCanaryConfiguration } from './email-canary'
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
const sha = z.string().regex(/^[a-f0-9]{64}$/), uuid = z.uuid()
export const MESSAGE_CLASSES = ['invitation', 'correspondence', 'reminder'] as const
export type MessageClass = typeof MESSAGE_CLASSES[number]
export const messageClassPlanShape = z.strictObject({
 schema:z.literal('ue.message-class-qualification-plan.v1'),candidate:z.string().regex(/^[a-f0-9]{40}$/),sourcePlanSha256:sha,
 authorizationReference:z.string().min(3).max(256),syntheticRecipient:z.literal(true),expiresAt:z.iso.datetime({offset:true}),
 messages:z.array(z.strictObject({messageClass:z.enum(MESSAGE_CLASSES),objectId:uuid.nullable()})).length(3),
})
export const messageClassObservationShape=z.strictObject({schema:z.literal('ue.actual-message-class-submission.v1'),
 submissionId:uuid,messageClass:z.enum(MESSAGE_CLASSES),objectId:uuid,candidate:z.string().regex(/^[a-f0-9]{40}$/),
 planSha256:sha,configSha256:sha,recipientSha256:sha,subjectSha256:sha,textSha256:sha,htmlSha256:sha,
 invitationTokenSha256:sha.nullable(),idempotencyKeySha256:sha.nullable(),startedAt:z.iso.datetime({offset:true}),phase:z.enum(['STARTED','PROVIDER_ACCEPTED','UNCONFIRMED']),
 providerMessageId:uuid.nullable(),finishedAt:z.iso.datetime({offset:true}).nullable(),
})
export type MessageClassObservation=z.infer<typeof messageClassObservationShape>
type OwnedMessageQualification=NonNullable<ReturnType<typeof loadMessageClassQualification>>
export type MessageClassReservations=Record<MessageClass,{objectId:string;planSha256:string}>

/** Reconciliation consumes the complete actual submission population. A later
 * successful response cannot erase an earlier unresolved external effect. */
function verifySubmissionPopulation(raw:unknown,owned:OwnedMessageQualification,reservations:Partial<MessageClassReservations>,classes:readonly MessageClass[],now:number){
 const observations=z.array(messageClassObservationShape).min(classes.length*2).max(100).parse(raw)
 const pending=new Map<string,{start:MessageClassObservation;finished:boolean}>()
 const complete=new Map<MessageClass,MessageClassObservation[]>()
 const sameSubmission=(value:MessageClassObservation,expected:MessageClassObservation)=>{
  for(const field of ['schema','submissionId','messageClass','objectId','candidate','planSha256','configSha256','recipientSha256','subjectSha256','textSha256','htmlSha256','invitationTokenSha256','idempotencyKeySha256','startedAt'] as const)
   assert.equal(value[field],expected[field],'EXACT_ACTUAL_SUBMISSION_REQUIRED')
 }
 for(const observation of observations){
  const reservation=reservations[observation.messageClass]
  assert.ok(reservation&&classes.includes(observation.messageClass),'EXACT_SELECTED_CLASS_RESERVATIONS_REQUIRED')
  assert.equal(reservation.planSha256,owned.planSha256)
  assert.equal(observation.objectId,reservation.objectId,'UNSELECTED_ACTUAL_SUBMISSION_REFUSED')
  const planned=owned.plan.messages.find(message=>message.messageClass===observation.messageClass)!
  if(planned.objectId)assert.equal(observation.objectId,planned.objectId)
  assert.equal(observation.candidate,owned.plan.candidate)
  assert.equal(observation.planSha256,owned.planSha256)
  assert.equal(observation.configSha256,owned.config.configSha256)
  assert.equal(observation.recipientSha256,digest(owned.config.recipient))
  const started=Date.parse(observation.startedAt)
  assert.ok(started<=now+120_000&&now-started<24*3600_000&&started<Date.parse(owned.plan.expiresAt))
  if(observation.phase==='STARTED'){
   assert.equal(observation.providerMessageId,null);assert.equal(observation.finishedAt,null)
   assert.ok(!pending.has(observation.submissionId),'DUPLICATE_ACTUAL_SUBMISSION_START')
   pending.set(observation.submissionId,{start:observation,finished:false})
  }else{
   const prior=pending.get(observation.submissionId)
   assert.ok(prior&&!prior.finished,'ACTUAL_SUBMISSION_START_OR_SINGLE_OUTCOME_REQUIRED')
   sameSubmission(observation,prior.start)
   requireAcceptedMessageClassObservation(observation)
   assert.ok(observation.finishedAt)
   const finished=Date.parse(observation.finishedAt)
   assert.ok(finished>=started&&finished<=now+120_000,'ACTUAL_SUBMISSION_TIME_ORDER_REQUIRED')
   prior.finished=true
   complete.set(observation.messageClass,[...(complete.get(observation.messageClass)??[]),observation])
  }
 }
 assert.ok([...pending.values()].every(value=>value.finished),'UNRESOLVED_ACTUAL_PROVIDER_SUBMISSION')
 return Object.fromEntries(classes.map(messageClass=>{
  const accepted=complete.get(messageClass)??[]
  assert.ok(accepted.length>0,'ALL_THREE_ACTUAL_MESSAGE_CLASSES_REQUIRED')
  const latest=accepted.at(-1)!
  for(const observation of accepted){
   for(const field of ['objectId','candidate','planSha256','configSha256','recipientSha256','subjectSha256','textSha256','htmlSha256','invitationTokenSha256','idempotencyKeySha256','providerMessageId'] as const)
    assert.equal(observation[field],latest[field],'ACTUAL_MESSAGE_OR_PROVIDER_IDENTITY_CHANGED')
  }
  if(accepted.length>1)assert.ok(latest.idempotencyKeySha256,'REPEATED_ACTUAL_SUBMISSION_REQUIRES_ONE_STABLE_KEY')
  return [messageClass,{latest,submissions:accepted.length}]
 })) as Record<MessageClass,{latest:MessageClassObservation;submissions:number}>
}
export function verifyMessageClassSubmissionJournal(raw:unknown,owned:OwnedMessageQualification,reservations:MessageClassReservations,now=Date.now()){
 return verifySubmissionPopulation(raw,owned,reservations,MESSAGE_CLASSES,now)
}
/** The opt-in C01 journey must run first, with exactly its actual invitation
 * in the complete journal. It cannot filter another class or unknown effect. */
export function verifySingleMessageClassSubmissionJournal(raw:unknown,owned:OwnedMessageQualification,messageClass:MessageClass,reservation:MessageClassReservations[MessageClass],now=Date.now()){
 assert.ok(MESSAGE_CLASSES.includes(messageClass))
 const result=verifySubmissionPopulation(raw,owned,{[messageClass]:reservation},[messageClass],now)[messageClass]
 assert.equal(result.submissions,1,'ONE_INITIAL_ACTUAL_SUBMISSION_REQUIRED')
 return result
}
const inboxShape=z.strictObject({schema:z.literal('ue.message-class-inbox-receipt.v1'),
 messageClass:z.enum(MESSAGE_CLASSES),objectId:uuid,candidate:z.string().regex(/^[a-f0-9]{40}$/),planSha256:sha,configSha256:sha,
 inboxProviderId:z.string().min(3).max(100),recipientSha256:sha,subjectSha256:sha,textSha256:sha,htmlSha256:sha,
 providerMessageId:uuid,matchingInboxMessages:z.literal(1),inboxMessageId:z.string().regex(/^[A-Za-z0-9_.:@-]{1,160}$/),receivedAt:z.iso.datetime({offset:true}),signature:z.string().max(128),
})
export function messageClassInboxPayload(value:Omit<z.infer<typeof inboxShape>,'signature'>|z.infer<typeof inboxShape>){
 return JSON.stringify({schema:value.schema,messageClass:value.messageClass,objectId:value.objectId,candidate:value.candidate,
 planSha256:value.planSha256,configSha256:value.configSha256,inboxProviderId:value.inboxProviderId,recipientSha256:value.recipientSha256,
 subjectSha256:value.subjectSha256,textSha256:value.textSha256,htmlSha256:value.htmlSha256,providerMessageId:value.providerMessageId,
 inboxMessageId:value.inboxMessageId,matchingInboxMessages:value.matchingInboxMessages,receivedAt:value.receivedAt})
}
export function verifyMessageClassInbox(raw:unknown,observation:MessageClassObservation,config:ReturnType<typeof parseEmailCanaryConfiguration>,now=Date.now()){
 const receipt=inboxShape.parse(raw),signature=Buffer.from(receipt.signature,'base64')
 for(const key of ['messageClass','objectId','candidate','planSha256','configSha256','recipientSha256','subjectSha256','textSha256','htmlSha256'] as const)
  assert.equal(receipt[key],observation[key],'EXACT_ACTUAL_MESSAGE_CLASS_REQUIRED')
 assert.equal(receipt.inboxProviderId,config.inboxProviderId);assert.equal(receipt.configSha256,config.configSha256)
 if(observation.providerMessageId)assert.equal(receipt.providerMessageId,observation.providerMessageId)
 const at=Date.parse(receipt.receivedAt);assert.ok(at>=Date.parse(observation.startedAt)&&at<=now+120_000&&now-Date.parse(observation.startedAt)<24*3600_000)
 assert.equal(signature.length,64);assert.equal(signature.toString('base64'),receipt.signature)
 assert.ok(verify(null,Buffer.from(messageClassInboxPayload(receipt)),createPublicKey(config.inboxPublicKey),signature),'INDEPENDENT_INBOX_SIGNATURE_REQUIRED')
 return {messageClass:receipt.messageClass,objectId:receipt.objectId,providerAccepted:observation.phase==='PROVIDER_ACCEPTED',
  inboxVerified:true as const,providerMessageIdSha256:digest(receipt.providerMessageId),inboxMessageIdSha256:digest(receipt.inboxMessageId),
  receiptSha256:digest(messageClassInboxPayload(receipt)),receiverEffectCount:receipt.matchingInboxMessages,receivedAt:receipt.receivedAt}
}
export function readPrivateMessageQualification(file:string){
 assert.ok(path.isAbsolute(file)&&realpathSync(file)===path.resolve(file));const stat=lstatSync(file)
 assert.ok(stat.isFile()&&!stat.isSymbolicLink()&&stat.size>0&&stat.size<=1024*1024&&!(stat.mode&0o077))
 const bytes=readFileSync(file);return {value:JSON.parse(bytes.toString()) as unknown,sha256:digest(bytes)}
}
export function loadMessageClassQualification(){
 const file=process.env.UE_MESSAGE_CLASS_QUALIFICATION_PLAN;if(!file)return null
 assert.ok(isLocalQaRuntime(),'OWNED_LOCAL_MESSAGE_QUALIFICATION_ONLY')
 const document=readPrivateMessageQualification(file),plan=messageClassPlanShape.parse(document.value),state=process.env.UE_RUNTIME_STATE_DIR??''
 assert.ok(path.isAbsolute(state)&&realpathSync(state)===state);const stat=lstatSync(state);assert.ok(stat.isDirectory()&&!(stat.mode&0o077))
 const origin=new URL(process.env.NEXT_PUBLIC_APP_URL??'');assert.ok(origin.protocol==='http:'&&origin.hostname==='127.0.0.1'&&Number(origin.port)>1024)
 const primary=new URL(process.env.DATABASE_URL??'');assert.ok(primary.protocol==='postgresql:'&&primary.hostname==='127.0.0.1'&&primary.pathname==='/ue_v2_clean_runtime'&&Number(primary.port)>1024)
 for(const key of ['SYSTEM_DATABASE_URL','AUTH_DATABASE_URL','AUTH_SYSTEM_DATABASE_URL']){const url=new URL(process.env[key]??'');assert.ok(url.protocol===primary.protocol&&url.hostname===primary.hostname&&url.port===primary.port&&url.pathname===primary.pathname)}
 assert.equal(plan.candidate,process.env.GITHUB_SHA)
 assert.ok(Date.parse(plan.expiresAt)>Date.now()&&Date.parse(plan.expiresAt)<=Date.now()+24*3600_000)
 assert.deepEqual(plan.messages.map(m=>m.messageClass).sort(),[...MESSAGE_CLASSES].sort())
 assert.ok(plan.messages.every(m=>m.objectId!==null||m.messageClass==='invitation'))
 const config=parseEmailCanaryConfiguration(process.env.UE_EMAIL_CANARY_CONFIGURATION??'',process.env.UE_EMAIL_CANARY_INBOX_TOKEN??'',process.env.EVIDENCE_SEAL_KEY??'')
 return {plan,planSha256:document.sha256,state,config}
}
function reserve(file:string,value:unknown){
 const fd=openSync(file,'wx',0o600)
 try{writeFileSync(fd,JSON.stringify(value)+'\n');fsyncSync(fd)}finally{closeSync(fd)}
 const directory=openSync(path.dirname(file),constants.O_RDONLY|constants.O_DIRECTORY)
 try{fsyncSync(directory)}finally{closeSync(directory)}
}
function append(file:string,value:unknown){
 if(existsSync(file)){const stat=lstatSync(file);assert.ok(stat.isFile()&&!stat.isSymbolicLink()&&!(stat.mode&0o077))}
 const fd=openSync(file,constants.O_WRONLY|constants.O_CREAT|constants.O_APPEND|constants.O_NOFOLLOW,0o600)
 try{writeFileSync(fd,JSON.stringify(value)+'\n');fsyncSync(fd)}finally{closeSync(fd)}
}
const features:Record<string,MessageClass>={'organization-invitation':'invitation','approved-correspondence':'correspondence','deadline-reminder':'reminder'}
/** A configured qualification plan is a restrictive recipient/effect bound.
 * No class/recipient outside it may reach the actual provider on this host. */
export function beginMessageClassSubmission(payload:{from?:unknown;to?:unknown;cc?:unknown;bcc?:unknown;subject?:unknown;text?:unknown;html?:unknown},context:{feature?:string;correlationId?:string;idempotencyKey?:string;qualificationSource?:{kind:'organization-invitation';invitationId:string;tokenSha256:string}}){
 const owned=loadMessageClassQualification();if(!owned)return null
 const messageClass=features[context.feature??''];assert.ok(messageClass,'UNADMITTED_QUALIFICATION_MESSAGE_CLASS')
 const objectId=uuid.parse(context.correlationId),entry=owned.plan.messages.find(m=>m.messageClass===messageClass)!
 assert.ok(entry.objectId===objectId||(messageClass==='invitation'&&entry.objectId===null))
 let invitationTokenSha256:string|null=null
 if(messageClass==='invitation'){assert.equal(context.qualificationSource?.kind,'organization-invitation');assert.equal(context.qualificationSource?.invitationId,objectId);invitationTokenSha256=sha.parse(context.qualificationSource?.tokenSha256)}
 const to=Array.isArray(payload.to)?payload.to:[payload.to];assert.equal(to.length,1)
 assert.equal(typeof to[0],'string')
 const destination=String(to[0]).trim().toLowerCase(),recipient=owned.config.recipient
 // The actual invitation wrapper uses the address as its display name. Keep
 // this isolated observer narrower than general RFC mailbox-list parsing.
 assert.ok(destination===recipient||destination===`${recipient} <${recipient}>`,'EXACT_SINGLE_QUALIFICATION_RECIPIENT_REQUIRED')
 assert.equal(payload.from,owned.config.from)
 assert.ok(payload.cc===undefined||Array.isArray(payload.cc)&&payload.cc.length===0);assert.ok(payload.bcc===undefined||Array.isArray(payload.bcc)&&payload.bcc.length===0)
 assert.equal(typeof payload.subject,'string');assert.equal(typeof payload.text,'string');assert.ok(payload.html===undefined||typeof payload.html==='string')
 const lock=path.join(owned.state,'message-class-'+messageClass+'.reservation.json')
 if(existsSync(lock))assert.deepEqual(readPrivateMessageQualification(lock).value,{planSha256:owned.planSha256,objectId})
 else reserve(lock,{planSha256:owned.planSha256,objectId})
 const observation:MessageClassObservation={schema:'ue.actual-message-class-submission.v1',submissionId:randomUUID(),messageClass,objectId,
  candidate:owned.plan.candidate,planSha256:owned.planSha256,configSha256:owned.config.configSha256,recipientSha256:digest(owned.config.recipient),
  subjectSha256:digest(payload.subject as string),textSha256:digest(payload.text as string),htmlSha256:digest((payload.html as string|undefined)??''),
  invitationTokenSha256,idempotencyKeySha256:context.idempotencyKey?digest(context.idempotencyKey):null,startedAt:new Date().toISOString(),phase:'STARTED',providerMessageId:null,finishedAt:null}
 const file=path.join(owned.state,'actual-message-class-submissions.jsonl');append(file,observation)
 return (result:{success:boolean;messageId?:string})=>append(file,{...observation,phase:result.success&&uuid.safeParse(result.messageId).success?'PROVIDER_ACCEPTED':'UNCONFIRMED',
  providerMessageId:result.success&&uuid.safeParse(result.messageId).success?result.messageId:null,finishedAt:new Date().toISOString()})
}

/** Same adopted inbox identity as the operational canary; this endpoint must
 * observe actual class messages independently, never echo a request payload. */
export function configuredMessageClassInbox(config:ReturnType<typeof parseEmailCanaryConfiguration>,fetcher:typeof fetch=fetch){
 return async(messageClass:MessageClass,objectId:string):Promise<unknown|null>=>{
  assert.ok(MESSAGE_CLASSES.includes(messageClass));uuid.parse(objectId)
  const response=await fetcher(config.inboxOrigin+'/v1/ue-email-message-classes/'+messageClass+'/'+objectId,{
   headers:{authorization:'Bearer '+config.token},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000)})
  try{
   if(response.status===404)return null
   assert.ok(response.ok&&Number(response.headers.get('content-length')??0)<=16384)
   const reader=response.body?.getReader();assert.ok(reader);const chunks:Uint8Array[]=[];let bytes=0
   try{for(;;){const next=await reader.read();if(next.done)break;bytes+=next.value.byteLength;assert.ok(bytes<=16384);chunks.push(next.value)}}
   finally{await reader.cancel().catch(()=>undefined);reader.releaseLock()}
   return JSON.parse(Buffer.concat(chunks).toString()) as unknown
  }finally{await response.body?.cancel().catch(()=>undefined)}
 }
}

/** Required class qualification never turns an unknown send into acceptance.
 * Independent inbox facts can still be inspected separately above. */
export function requireAcceptedMessageClassObservation(observation:MessageClassObservation){
 assert.equal(observation.phase,'PROVIDER_ACCEPTED','ACTUAL_PROVIDER_ACCEPTANCE_REQUIRED')
 uuid.parse(observation.providerMessageId)
}
