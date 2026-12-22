import {chmodSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {afterEach,describe,expect,it} from 'vitest'
import {digest,exactPrivateInvitationBearer,openRecipientProfile,persistRecipientProfile,privateBytes,type ProfileBinding} from '../../../e2e/message-class-c01/private-state'

const directories:string[]=[]
const temporary=()=>{const directory=realpathSync(mkdtempSync(path.join(tmpdir(),'ue-c01-private-')));directories.push(directory);return directory}
afterEach(()=>{for(const directory of directories.splice(0))rmSync(directory,{recursive:true,force:true})})
const binding:ProfileBinding={candidate:'a'.repeat(40),planSha256:'b'.repeat(64),configSha256:'c'.repeat(64),recipientSha256:'d'.repeat(64),organizationId:'11111111-1111-4111-8111-111111111111',locale:'en-CA'}
describe('C01 private recipient and exact bearer custody',()=>{
 it('preserves genuine preparation credentials across interruption and rejects changed candidate, plan, recipient or locale',()=>{
  const file=path.join(temporary(),'recipient.json'),first=openRecipientProfile(file,binding)
  expect(openRecipientProfile(file,binding)).toEqual(first)
  for(const changed of [{candidate:'f'.repeat(40)},{planSha256:'f'.repeat(64)},{configSha256:'f'.repeat(64)},{recipientSha256:'f'.repeat(64)},{locale:'fr-CA' as const}])
   expect(()=>openRecipientProfile(file,{...binding,...changed})).toThrow('EXACT_PRIVATE_RECIPIENT_BINDING_REQUIRED')
  expect(digest(readFileSync(file))).toBe(first.sha256)
 })
 it('persists real preparation outcomes privately and refuses stale concurrent state or exposed credentials',()=>{
  const file=path.join(temporary(),'recipient.json'),first=openRecipientProfile(file,binding)
  const profile={...first.profile,userId:'genuine-owned-signup-id',mfaSecret:'A'.repeat(32)}
  persistRecipientProfile(file,profile,first.sha256)
  expect(openRecipientProfile(file,binding).profile).toEqual(profile)
  expect(()=>persistRecipientProfile(file,first.profile,first.sha256)).toThrow('RECIPIENT_STATE_CHANGED_CONCURRENTLY')
  chmodSync(file,0o644);expect(()=>privateBytes(file)).toThrow('BOUNDED_PRIVATE_STATE_REQUIRED')
 })
 it('requires exactly the actual submitted private token and current canonical hash, never the latest email token',()=>{
  const token='A'.repeat(43),other='B'.repeat(43),at='2026-12-22T12:00:00.000Z',recipient='owned@example.test'
  const rows=[{to:recipient,token,at},{to:recipient,token:other,at}],input={recipient,invitationTokenSha256:digest(token),currentTokenHash:digest(token),startedAt:at}
  expect(exactPrivateInvitationBearer(rows,input)).toBe(token)
  expect(()=>exactPrivateInvitationBearer(rows,{...input,currentTokenHash:digest(other)})).toThrow('CURRENT_CANONICAL_INVITE_REQUIRED')
  expect(()=>exactPrivateInvitationBearer([rows[0],rows[0]],input)).toThrow('ONE_EXACT_PRIVATE_OUTBOX_BEARER_REQUIRED')
  expect(()=>exactPrivateInvitationBearer([{...rows[0],to:'foreign@example.test'}],input)).toThrow('ONE_EXACT_PRIVATE_OUTBOX_BEARER_REQUIRED')
  expect(()=>exactPrivateInvitationBearer([{...rows[0],at:'2026-12-21T12:00:00.000Z'}],input)).toThrow('ACTUAL_SUBMISSION_OUTBOX_TIME_REQUIRED')
 })
 it('refuses oversized or nonprivate state before parsing bearer custody',()=>{
  const file=path.join(temporary(),'outbox.jsonl');writeFileSync(file,'x'.repeat(1024*1024+1),{mode:0o600})
  expect(()=>privateBytes(file)).toThrow('BOUNDED_PRIVATE_STATE_REQUIRED')
 })
})
