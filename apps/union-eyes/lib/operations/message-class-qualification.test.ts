/** Controlled source contracts only: no provider or genuine inbox evidence. */
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { beginMessageClassSubmission, loadMessageClassQualification, messageClassInboxPayload, messageClassObservationShape, verifyMessageClassInbox, requireAcceptedMessageClassObservation, verifyMessageClassSubmissionJournal, verifySingleMessageClassSubmissionJournal, type MessageClassReservations } from './message-class-qualification'
import { parseEmailCanaryConfiguration } from './email-canary'
const keys=generateKeyPairSync('ed25519'),other=generateKeyPairSync('ed25519'),candidate='a'.repeat(40),sha=(value:string)=>createHash('sha256').update(value).digest('hex')
const configRaw=JSON.stringify({schema:'ue.email-canary.configuration.v1',provider:'resend',syntheticRecipient:true,recipient:'ue-canary@owned.invalid',from:'sender@owned.invalid',inboxProviderId:'owned.independent',inboxOrigin:'https://inbox.invalid',inboxPublicKey:keys.publicKey.export({type:'spki',format:'pem'}).toString()})
const folders:string[]=[]
afterEach(()=>{vi.unstubAllEnvs();for(const file of folders.splice(0))rmSync(file,{recursive:true})})
function owned(){
 const state=realpathSync(mkdtempSync(path.join(tmpdir(),'ue-message-class-source-')));folders.push(state);chmodSync(state,0o700)
 const plan=path.join(state,'plan.json'),correspondence=randomUUID(),reminder=randomUUID()
 writeFileSync(plan,JSON.stringify({schema:'ue.message-class-qualification-plan.v1',candidate,sourcePlanSha256:'b'.repeat(64),authorizationReference:'SYNTHETIC UNIT AUTHORITY ONLY',syntheticRecipient:true,expiresAt:new Date(Date.now()+3600_000).toISOString(),messages:[{messageClass:'invitation',objectId:null},{messageClass:'correspondence',objectId:correspondence},{messageClass:'reminder',objectId:reminder}]}),{mode:0o600})
 for(const [key,value]of Object.entries({UE_MESSAGE_CLASS_QUALIFICATION_PLAN:plan,UE_RUNTIME_STATE_DIR:state,QA_TEST_ENV:'true',UE_ENVIRONMENT:'local',NODE_ENV:'production',GITHUB_SHA:candidate,UE_EMAIL_CANARY_CONFIGURATION:configRaw,UE_EMAIL_CANARY_INBOX_TOKEN:'s'.repeat(40),EVIDENCE_SEAL_KEY:'s'.repeat(40),NEXT_PUBLIC_APP_URL:'http://127.0.0.1:3002',DATABASE_URL:'postgresql://synthetic@127.0.0.1:5555/ue_v2_clean_runtime',SYSTEM_DATABASE_URL:'postgresql://synthetic@127.0.0.1:5555/ue_v2_clean_runtime',AUTH_DATABASE_URL:'postgresql://synthetic@127.0.0.1:5555/ue_v2_clean_runtime',AUTH_SYSTEM_DATABASE_URL:'postgresql://synthetic@127.0.0.1:5555/ue_v2_clean_runtime'}))vi.stubEnv(key,value)
 return {state,plan,correspondence,reminder}
}
const mail={from:'sender@owned.invalid',to:'ue-canary@owned.invalid',subject:'Synthetic class source check',text:'Synthetic only',html:'<p>Synthetic only</p>'}
it('leaves ordinary sender behavior without a configured qualification plan',()=>{vi.stubEnv('UE_MESSAGE_CLASS_QUALIFICATION_PLAN','');expect(beginMessageClassSubmission({},{})).toBeNull()})
it('durably records actual call-start and actual returned acceptance separately with one invitation reservation',()=>{
 const host=owned(),objectId=randomUUID(),providerId=randomUUID(),finish=beginMessageClassSubmission(mail,{feature:'organization-invitation',correlationId:objectId,qualificationSource:{kind:'organization-invitation',invitationId:objectId,tokenSha256:sha('actual-synthetic-token')}})!
 let lines=readFileSync(path.join(host.state,'actual-message-class-submissions.jsonl'),'utf8').trim().split('\n').map(line=>messageClassObservationShape.parse(JSON.parse(line)))
 expect(lines).toHaveLength(1);expect(lines[0]).toMatchObject({phase:'STARTED',providerMessageId:null,objectId})
 finish({success:true,messageId:providerId});lines=readFileSync(path.join(host.state,'actual-message-class-submissions.jsonl'),'utf8').trim().split('\n').map(line=>messageClassObservationShape.parse(JSON.parse(line)))
 expect(lines).toHaveLength(2);expect(lines[1]).toMatchObject({phase:'PROVIDER_ACCEPTED',providerMessageId:providerId})
 expect(()=>beginMessageClassSubmission(mail,{feature:'organization-invitation',correlationId:randomUUID()})).toThrow()
})
it.each(['recipient','class','object','production','foreign-db','no-key'] as const)('refuses unadmitted %s before a provider can be called',changed=>{
 const host=owned(),payload={...mail},context={feature:'approved-correspondence',correlationId:host.correspondence}
 if(changed==='recipient')payload.to='someone@outside.invalid'
 if(changed==='class')context.feature='arbitrary-notification'
 if(changed==='object')context.correlationId=randomUUID()
 if(changed==='production')vi.stubEnv('UE_ENVIRONMENT','production')
 if(changed==='foreign-db')vi.stubEnv('AUTH_DATABASE_URL','postgresql://synthetic@remote.invalid:5555/ue_v2_clean_runtime')
 if(changed==='no-key')vi.stubEnv('UE_EMAIL_CANARY_INBOX_TOKEN','')
 expect(()=>beginMessageClassSubmission(payload,context)).toThrow()
})
it.each(['extra@example.invalid, Approved <ue-canary@owned.invalid>','Approved <ue-canary@owned.invalid>>','<ue-canary@owned.invalid','ue-canary@owned.invalid,extra@example.invalid','Approved <ue-canary@owned.invalid>'])( 'refuses ambiguous or additional qualification recipient syntax: %s',to=>{
 const host=owned();expect(()=>beginMessageClassSubmission({...mail,to},{feature:'approved-correspondence',correlationId:host.correspondence})).toThrow('EXACT_SINGLE_QUALIFICATION_RECIPIENT_REQUIRED')
})
it('accepts the exact address-as-name form emitted by the actual invitation sender',()=>{
 const host=owned();expect(beginMessageClassSubmission({...mail,to:`${mail.to} <${mail.to}>`},{feature:'approved-correspondence',correlationId:host.correspondence})).toBeTypeOf('function')
})
it('records failed/invalid provider IDs as unconfirmed and represents the actual text-only correspondence payload',()=>{
 const host=owned(),{html:_,...textOnly}=mail,finish=beginMessageClassSubmission(textOnly,{feature:'approved-correspondence',correlationId:host.correspondence,idempotencyKey:'ue-letter/'+host.correspondence})!
 finish({success:true,messageId:'not-a-provider-id'})
 const last=JSON.parse(readFileSync(path.join(host.state,'actual-message-class-submissions.jsonl'),'utf8').trim().split('\n').at(-1)!)
 expect(last).toMatchObject({phase:'UNCONFIRMED',providerMessageId:null,htmlSha256:sha('')})
})
function receipt(){
 const config=parseEmailCanaryConfiguration(configRaw,'s'.repeat(40),'s'.repeat(40)),objectId=randomUUID(),providerMessageId=randomUUID()
 const observation=messageClassObservationShape.parse({schema:'ue.actual-message-class-submission.v1',submissionId:randomUUID(),messageClass:'reminder',objectId,candidate,planSha256:'b'.repeat(64),configSha256:config.configSha256,recipientSha256:sha(mail.to),subjectSha256:sha(mail.subject),textSha256:sha(mail.text),htmlSha256:sha(mail.html),invitationTokenSha256:null,idempotencyKeySha256:sha('fixed-key'),startedAt:new Date(Date.now()-1000).toISOString(),phase:'PROVIDER_ACCEPTED',providerMessageId,finishedAt:new Date().toISOString()})
 const value={schema:'ue.message-class-inbox-receipt.v1' as const,messageClass:'reminder' as const,objectId,candidate,planSha256:observation.planSha256,configSha256:config.configSha256,inboxProviderId:config.inboxProviderId,recipientSha256:observation.recipientSha256,subjectSha256:observation.subjectSha256,textSha256:observation.textSha256,htmlSha256:observation.htmlSha256,providerMessageId,matchingInboxMessages:1 as const,inboxMessageId:'actual-synthetic-receiver-object',receivedAt:new Date().toISOString()}
 return {config,observation,value,signed:{...value,signature:sign(null,Buffer.from(messageClassInboxPayload(value)),keys.privateKey).toString('base64')}}
}
it('requires independently signed exact actual message readback; provider acceptance alone is absent inbox evidence',()=>{
 const x=receipt();expect(verifyMessageClassInbox(x.signed,x.observation,x.config)).toMatchObject({inboxVerified:true,providerAccepted:true})
 expect(()=>verifyMessageClassInbox({providerMessageId:x.value.providerMessageId},x.observation,x.config)).toThrow()
})
it.each(['objectId','candidate','planSha256','recipientSha256','subjectSha256','textSha256','htmlSha256','providerMessageId','inboxMessageId','receivedAt'])('refuses signed receipt substitution in %s',field=>{
 const x=receipt(),value={...x.signed,[field]:'substituted'};expect(()=>verifyMessageClassInbox(value,x.observation,x.config)).toThrow()
})
it('refuses another inbox signing identity and keeps provider uncertainty separate from a valid inbox fact',()=>{
 const x=receipt(),signature=sign(null,Buffer.from(messageClassInboxPayload(x.value)),other.privateKey).toString('base64')
 expect(()=>verifyMessageClassInbox({...x.value,signature},x.observation,x.config)).toThrow()
 expect(verifyMessageClassInbox(x.signed,{...x.observation,phase:'UNCONFIRMED',providerMessageId:null},x.config)).toMatchObject({inboxVerified:true,providerAccepted:false})
})
it('refuses a publicly readable qualification plan',()=>{const x=owned();chmodSync(x.plan,0o644);expect(()=>loadMessageClassQualification()).toThrow()})

it('never credits required provider acceptance from a signed inbox receipt plus a null/unknown send identity',()=>{
 const x=receipt();expect(()=>requireAcceptedMessageClassObservation(x.observation)).not.toThrow()
 expect(()=>requireAcceptedMessageClassObservation({...x.observation,phase:'UNCONFIRMED',providerMessageId:null})).toThrow()
 expect(()=>requireAcceptedMessageClassObservation({...x.observation,providerMessageId:null})).toThrow()
})
it('refuses invitation delivery qualification without the actual source token binding',()=>{
 owned();expect(()=>beginMessageClassSubmission(mail,{feature:'organization-invitation',correlationId:randomUUID()})).toThrow()
})

function completeJournal(){
 const host=owned(),qualification=loadMessageClassQualification()!,invitation=randomUUID()
 const reservations:MessageClassReservations={invitation:{objectId:invitation,planSha256:qualification.planSha256},correspondence:{objectId:host.correspondence,planSha256:qualification.planSha256},reminder:{objectId:host.reminder,planSha256:qualification.planSha256}}
 for(const [messageClass,feature] of [['invitation','organization-invitation'],['correspondence','approved-correspondence'],['reminder','deadline-reminder']] as const){
  const objectId=reservations[messageClass].objectId
  beginMessageClassSubmission(mail,{feature,correlationId:objectId,...(messageClass==='invitation'?{qualificationSource:{kind:'organization-invitation' as const,invitationId:objectId,tokenSha256:sha('actual-synthetic-token')}}:{idempotencyKey:'actual-stable-key/'+objectId})})!({success:true,messageId:randomUUID()})
 }
 const rows=readFileSync(path.join(host.state,'actual-message-class-submissions.jsonl'),'utf8').trim().split('\n').map(line=>messageClassObservationShape.parse(JSON.parse(line)))
 return {host,qualification,reservations,rows}
}
it('reconciles all three actual call-start/outcome pairs and permits only exact completed idempotent replays',()=>{
 const x=completeJournal(),result=verifyMessageClassSubmissionJournal(x.rows,x.qualification,x.reservations)
 expect(Object.values(result).map(row=>row.submissions)).toEqual([1,1,1])
 const replayId=randomUUID(),replayed=[...x.rows,{...x.rows[4],submissionId:replayId},{...x.rows[5],submissionId:replayId}]
 expect(verifyMessageClassSubmissionJournal(replayed,x.qualification,x.reservations).reminder.submissions).toBe(2)
})
it.each(['unfinished','unconfirmed-before-success','unselected-object','missing-start','duplicate-start','duplicate-outcome','changed-provider','changed-content','invitation-repeat','outcome-time'] as const)('rejects complete-population false acceptance: %s',changed=>{
 const x=completeJournal();let rows=structuredClone(x.rows)
 if(changed==='unfinished')rows=rows.slice(0,-1)
 if(changed==='unconfirmed-before-success'){
  const id=randomUUID();rows=[{...rows[4],submissionId:id},{...rows[5],submissionId:id,phase:'UNCONFIRMED',providerMessageId:null},...rows]
 }
 if(changed==='unselected-object')rows.push({...rows[4],objectId:randomUUID(),submissionId:randomUUID()})
 if(changed==='missing-start')rows=[rows[1],...rows.slice(2)]
 if(changed==='duplicate-start')rows.splice(1,0,rows[0])
 if(changed==='duplicate-outcome')rows.push(rows[5])
 if(changed==='changed-provider'){
  const id=randomUUID();rows.push({...rows[4],submissionId:id},{...rows[5],submissionId:id,providerMessageId:randomUUID()})
 }
 if(changed==='changed-content')rows[5].textSha256=sha('substituted message')
 if(changed==='invitation-repeat'){
  const id=randomUUID();rows.push({...rows[0],submissionId:id},{...rows[1],submissionId:id})
 }
 if(changed==='outcome-time')rows[5].finishedAt=new Date(Date.parse(rows[5].startedAt)-1).toISOString()
 expect(()=>verifyMessageClassSubmissionJournal(rows,x.qualification,x.reservations)).toThrow()
})


it('requires the initial single actual invitation population for the opt-in C01 join',()=>{
 const x=completeJournal(),rows=x.rows.slice(0,2)
 const result=verifySingleMessageClassSubmissionJournal(rows,x.qualification,'invitation',x.reservations.invitation)
 expect(result).toEqual({latest:rows[1],submissions:1})
 expect(()=>verifySingleMessageClassSubmissionJournal(x.rows,x.qualification,'invitation',x.reservations.invitation)).toThrow()
 expect(()=>verifySingleMessageClassSubmissionJournal(rows.slice(0,1),x.qualification,'invitation',x.reservations.invitation)).toThrow()
 expect(()=>verifySingleMessageClassSubmissionJournal([rows[0],{...rows[1],phase:'UNCONFIRMED',providerMessageId:null}],x.qualification,'invitation',x.reservations.invitation)).toThrow()
 expect(()=>verifySingleMessageClassSubmissionJournal(rows,x.qualification,'invitation',{...x.reservations.invitation,objectId:randomUUID()})).toThrow()
})
