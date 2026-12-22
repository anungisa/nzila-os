/** Read-only qualification reconciliation of THREE ACTUAL production-class
 * submissions. It creates/sends no mail, fabricates no receipt and writes no
 * delivery state. Existing real routes/workers supply the observed effects. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { readOwnedServedRuntimeAdmission } from '../../../tooling/scripts/lib/ue-served-runtime-admission.mjs'
const require=createRequire(import.meta.url),app=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),repo=path.resolve(app,'../..')
const {MESSAGE_CLASSES,loadMessageClassQualification,readPrivateMessageQualification,messageClassObservationShape,configuredMessageClassInbox,verifyMessageClassInbox,verifyMessageClassSubmissionJournal}=require('../lib/operations/message-class-qualification') as typeof import('../lib/operations/message-class-qualification')
const {assertPrivateProducerFile,assertOwnedProducerOutput}=require('../e2e/proof-recovery-enabled/producer-lineage-host') as typeof import('../e2e/proof-recovery-enabled/producer-lineage-host')
const {ownedRuntimeOperatorUrl}=require('./runtime/fixture-auth') as typeof import('./runtime/fixture-auth')
const {verifiedCorrespondenceEmail,verifiedCorrespondenceEmailReceipt,correspondenceEmailKey}=require('../lib/correspondence/email-intent') as typeof import('../lib/correspondence/email-intent')
const {verifyDeadlineDeliveryIntent}=require('../lib/deadline-engine/delivery-intent') as typeof import('../lib/deadline-engine/delivery-intent')
const hash=(bytes:string|Buffer)=>createHash('sha256').update(bytes).digest('hex')
async function main(){
 const args=process.argv.slice(2);assert.deepEqual([args[0],args[2],args[4]],['--plan','--out','--execute']);assert.equal(args.length,5)
 assert.equal(process.env.UE_MESSAGE_CLASS_QUALIFICATION_PLAN,args[1]);const owned=loadMessageClassQualification();assert.ok(owned)
 const candidate=execFileSync('git',['rev-parse','HEAD'],{cwd:repo,encoding:'utf8'}).trim();assert.equal(candidate,owned.plan.candidate)
 const plan=readFileSync(path.join(repo,'docs/union-eyes/bootstrap-v2/UE_CANONICAL_SCHEMA_V2_SOURCE_PLAN.json'));assert.equal(hash(plan),owned.plan.sourcePlanSha256)
 const {assertCurrentSourceCommitments}=require('./bootstrap-v2/source') as typeof import('./bootstrap-v2/source');assertCurrentSourceCommitments(JSON.parse(plan.toString()))
 const output=path.resolve(args[3]);assertOwnedProducerOutput(owned.state,output);assert.ok(!existsSync(output))
 const operatorUrl=ownedRuntimeOperatorUrl(),origin=process.env.NEXT_PUBLIC_APP_URL!
 const admission=await readOwnedServedRuntimeAdmission({stateDirectory:owned.state,sourceSha:candidate,origin,operatorUrl})
 const journalFile=path.join(owned.state,'actual-message-class-submissions.jsonl');assertPrivateProducerFile(journalFile)
 const journalBytes=readFileSync(journalFile),observations=journalBytes.toString().trim().split('\n').map(line=>messageClassObservationShape.parse(JSON.parse(line)))
 assert.ok(observations.length>0&&observations.length<=100)
 const reservations=Object.fromEntries(MESSAGE_CLASSES.map(messageClass=>[messageClass,readPrivateMessageQualification(path.join(owned.state,'message-class-'+messageClass+'.reservation.json')).value])) as import('../lib/operations/message-class-qualification').MessageClassReservations
 const verifiedSubmissions=verifyMessageClassSubmissionJournal(observations,owned,reservations)
 mkdirSync(output,{mode:0o700});const fd=openSync(path.join(output,'qualification.jsonl'),'wx',0o600)
 const record=(value:unknown)=>{writeFileSync(fd,JSON.stringify(value)+'\n');fsyncSync(fd)}
 const client=new pg.Client({connectionString:operatorUrl,connectionTimeoutMillis:10000,query_timeout:30000});await client.connect()
 let failures=0
 try{
  await client.query('BEGIN READ ONLY')
  for(const messageClass of MESSAGE_CLASSES){
   try{
    const reservation=reservations[messageClass],{latest,submissions}=verifiedSubmissions[messageClass]
    let canonicalAccepted=false,canonicalAttempts=0
    if(messageClass==='invitation'){
     const rows=(await client.query('SELECT email,token_hash FROM user_management.invites WHERE id=$1',[reservation.objectId])).rows
     assert.equal(rows.length,1);assert.equal(String(rows[0].email).toLowerCase(),owned.config.recipient);assert.equal(rows[0].token_hash,latest.invitationTokenSha256)
     canonicalAccepted=latest.phase==='PROVIDER_ACCEPTED'
    }else if(messageClass==='correspondence'){
     const [row]=(await client.query('SELECT id::text,organization_id::text AS "organizationId",created_at AS "createdAt",payload,status FROM notification_queue WHERE id=$1',[reservation.objectId])).rows;assert.ok(row)
     const intent=verifiedCorrespondenceEmail(row.payload,row,correspondenceEmailKey())
     assert.equal(intent.mail.to.toLowerCase(),owned.config.recipient);assert.equal(hash(intent.mail.subject),latest.subjectSha256)
     assert.equal(hash(intent.mail.text),latest.textSha256);assert.equal(latest.htmlSha256,hash(''))
     const logs=(await client.query("SELECT details FROM notification_delivery_log WHERE notification_id=$1 AND event='accepted'",[reservation.objectId])).rows
     const receipt=logs.map(log=>verifiedCorrespondenceEmailReceipt(log.details,intent,correspondenceEmailKey())).find(Boolean)
     canonicalAccepted=Boolean(receipt&&row.status==='completed'&&receipt.providerMessageId===latest.providerMessageId)
    }else{
     const [row]=(await client.query('SELECT * FROM deadline_reminders WHERE id=$1',[reservation.objectId])).rows;assert.ok(row)
     const intent=verifyDeadlineDeliveryIntent(row.delivery_intent,row,correspondenceEmailKey())
     for(const field of ['subject','text','html'] as const)assert.equal(hash(intent.mail[field]),latest[(field+'Sha256') as 'subjectSha256'|'textSha256'|'htmlSha256'])
     assert.equal(hash(intent.idempotencyKey),latest.idempotencyKeySha256);assert.equal(intent.mail.to.toLowerCase(),owned.config.recipient)
     canonicalAccepted=row.status==='sent'&&row.provider==='resend'&&row.provider_message_id===latest.providerMessageId
     canonicalAttempts=Number(row.attempt_count)
    }
    const raw=await configuredMessageClassInbox(owned.config)(messageClass,reservation.objectId);assert.ok(raw,'ACTUAL_INDEPENDENT_INBOX_RECEIPT_REQUIRED')
    const result=verifyMessageClassInbox(raw,latest,owned.config)
    assert.ok(canonicalAccepted,'CANONICAL_PROVIDER_ACCEPTANCE_RECONCILIATION_REQUIRED')
    record({event:'actual_message_class_verified',candidate,...result,canonicalProviderAccepted:canonicalAccepted,actualSourceSubmissions:submissions,
     workerReplayInvocationsObserved:messageClass==='reminder'&&submissions>=2&&canonicalAttempts>=2&&result.receiverEffectCount===1,c21ProviderReplayAcceptanceClaimed:false,scope:'ACTUAL_CLASS_MAIL_AND_INDEPENDENT_INBOX_ONLY',c01EndToEndAcceptanceClaimed:false})
   }catch{failures++;record({event:'message_class_unverified',candidate,messageClass,reason:'SOURCE_PROVIDER_CANONICAL_OR_INDEPENDENT_INBOX_EVIDENCE_MISSING_OR_INVALID'})}
  }
  assert.equal(hash(readFileSync(journalFile)),hash(journalBytes),'ACTUAL_SUBMISSION_JOURNAL_CHANGED_DURING_RECONCILIATION')
  const current=await readOwnedServedRuntimeAdmission({stateDirectory:owned.state,sourceSha:candidate,origin,operatorUrl})
  assert.equal(current.bindingFile.sha256,admission.bindingFile.sha256)
  record({event:'qualification_summary',candidate,classes:3,failures,sourcePlanSha256:owned.plan.sourcePlanSha256,planSha256:owned.planSha256,
   actualSubmissionJournalSha256:hash(journalBytes),servedBindingSha256:admission.bindingFile.sha256,productionActivated:false,mailSentByReconciler:false,acceptance:'NOT_ASSERTED'})
 }finally{await client.query('ROLLBACK').catch(()=>undefined);await client.end();closeSync(fd)}
 assert.equal(failures,0,'ALL_THREE_ACTUAL_MESSAGE_CLASSES_REQUIRED')
}
main().catch(()=>{process.stderr.write('UE_MESSAGE_CLASSES_UNVERIFIED_PRIVATE_PROGRESS_RETAINED\n');process.exitCode=1})
