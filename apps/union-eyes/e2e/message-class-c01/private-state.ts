/** Private local qualification custody. Never attached to a runner report. */
import assert from 'node:assert/strict'
import {createHash,randomBytes} from 'node:crypto'
import {closeSync,constants,existsSync,fstatSync,fsyncSync,openSync,readFileSync,realpathSync,renameSync,writeFileSync} from 'node:fs'
import path from 'node:path'
import {z} from 'zod'

export const digest=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex')
const sha=z.string().regex(/^[a-f0-9]{64}$/)
const profileShape=z.strictObject({schema:z.literal('ue.message-class-c01-recipient.v1'),
 candidate:z.string().regex(/^[a-f0-9]{40}$/),planSha256:sha,configSha256:sha,recipientSha256:sha,
 organizationId:z.uuid(),locale:z.enum(['en-CA','fr-CA']),password:z.string().min(32).max(128),
 userId:z.string().min(1).max(255).nullable(),mfaSecret:z.string().regex(/^[A-Z2-7]{32}$/).nullable(),
 createdAt:z.iso.datetime({offset:true})})
export type RecipientProfile=z.infer<typeof profileShape>
export type ProfileBinding=Pick<RecipientProfile,'candidate'|'planSha256'|'configSha256'|'recipientSha256'|'organizationId'|'locale'>

export function privateBytes(file:string){
 assert.ok(path.isAbsolute(file)&&realpathSync(file)===path.resolve(file),'CANONICAL_PRIVATE_STATE_REQUIRED')
 const fd=openSync(file,constants.O_RDONLY|constants.O_NOFOLLOW)
 try{const stat=fstatSync(fd);assert.ok(stat.isFile()&&stat.size>0&&stat.size<=1024*1024&&!(stat.mode&0o077),'BOUNDED_PRIVATE_STATE_REQUIRED');return readFileSync(fd)}
 finally{closeSync(fd)}
}
function syncDirectory(file:string){const fd=openSync(path.dirname(file),constants.O_RDONLY|constants.O_DIRECTORY);try{fsyncSync(fd)}finally{closeSync(fd)}}
export function persistRecipientProfile(file:string,value:RecipientProfile,previousSha256?:string){
 const parsed=profileShape.parse(value)
 if(previousSha256){
  assert.equal(digest(privateBytes(file)),previousSha256,'RECIPIENT_STATE_CHANGED_CONCURRENTLY')
  const pending=file+'.pending',fd=openSync(pending,'wx',0o600)
  try{writeFileSync(fd,JSON.stringify(parsed)+'\n');fsyncSync(fd)}finally{closeSync(fd)}
  assert.equal(digest(privateBytes(file)),previousSha256,'RECIPIENT_STATE_CHANGED_CONCURRENTLY')
  renameSync(pending,file)
 }else{
  const fd=openSync(file,'wx',0o600)
  try{writeFileSync(fd,JSON.stringify(parsed)+'\n');fsyncSync(fd)}finally{closeSync(fd)}
 }
 syncDirectory(file)
 return digest(privateBytes(file))
}
export function openRecipientProfile(file:string,binding:ProfileBinding){
 if(!existsSync(file))persistRecipientProfile(file,{schema:'ue.message-class-c01-recipient.v1',...binding,
  password:'C01!Aa9-'+randomBytes(36).toString('base64url'),userId:null,mfaSecret:null,createdAt:new Date().toISOString()})
 const bytes=privateBytes(file),profile=profileShape.parse(JSON.parse(bytes.toString()))
 for(const key of ['candidate','planSha256','configSha256','recipientSha256','organizationId','locale'] as const)
  assert.equal(profile[key],binding[key],'EXACT_PRIVATE_RECIPIENT_BINDING_REQUIRED')
 return {profile,sha256:digest(bytes)}
}
export function privateJsonLines(file:string){return privateBytes(file).toString().trim().split('\n').filter(Boolean).map(line=>JSON.parse(line) as unknown)}

/** Called only after independently signed inbox verification. The current
 * canonical invite and the actual submission must name this same bearer. */
export function exactPrivateInvitationBearer(raw:unknown[],input:{recipient:string;invitationTokenSha256:string;currentTokenHash:string;startedAt:string}){
 assert.match(input.invitationTokenSha256,/^[a-f0-9]{64}$/)
 assert.equal(input.currentTokenHash,input.invitationTokenSha256,'CURRENT_CANONICAL_INVITE_REQUIRED')
 const entries=z.array(z.object({to:z.string(),token:z.string().regex(/^[A-Za-z0-9_-]{43}$/),at:z.iso.datetime({offset:true})})).parse(raw)
 const matches=entries.filter(entry=>entry.to===input.recipient&&digest(entry.token)===input.invitationTokenSha256)
 assert.equal(matches.length,1,'ONE_EXACT_PRIVATE_OUTBOX_BEARER_REQUIRED')
 // The ordinary wrapper records custody immediately before actual submission.
 assert.ok(Math.abs(Date.parse(matches[0].at)-Date.parse(input.startedAt))<120_000,'ACTUAL_SUBMISSION_OUTBOX_TIME_REQUIRED')
 return matches[0].token
}
