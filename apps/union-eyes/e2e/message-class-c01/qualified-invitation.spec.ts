import {requirePrivateQualifiedTest} from '../../../../tooling/scripts/lib/ue-c01-private-run.cjs'
/** C01 real provider/inbox continuation. Explicit opt-in, one actual message,
 * one genuine invitation MFA redemption and one first case. No receipt signer,
 * provider substitute, database mutation or manufactured browser session. */
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {existsSync} from 'node:fs'
import path from 'node:path'
import {expect,test,type APIRequestContext} from '@playwright/test'
import {computeTotp,decryptSecret} from '@nzila/platform-auth/mfa'
import {z} from 'zod'
import type {NarRecord} from '@nzila/nar'
import {readOwnedServedRuntimeAdmission} from '../../../../tooling/scripts/lib/ue-served-runtime-admission.mjs'
import {configuredMessageClassInbox,loadMessageClassQualification,readPrivateMessageQualification,
 verifyMessageClassInbox,verifySingleMessageClassSubmissionJournal} from '../../lib/operations/message-class-qualification'
import {queryOwnedRuntime} from '../../scripts/runtime/db-inspect'
import {ownedRuntimeOperatorUrl,readRuntimeFixtureAuth} from '../../scripts/runtime/fixture-auth'
import {UE_TEST_ORGS} from '../../tests/fixtures/test-orgs'
import {UE_TEST_USERS as U} from '../../tests/fixtures/test-users'
import {invitationCopy} from '../../app/invite/accept/invitation-copy'
import {inspectCanonicalCaseProof} from '../../lib/audit/canonical-case-proof-status'
import {registerOptionalCookieRejection,settleOptionalCookieNotice} from '../helpers/auth'
import {loginRuntimePage,runtimeRequestAs} from '../helpers/runtime-auth'
import {digest,exactPrivateInvitationBearer,openRecipientProfile,persistRecipientProfile,privateBytes,privateJsonLines,type ProfileBinding} from './private-state'

async function prepareRecipient(api:APIRequestContext,file:string,binding:ProfileBinding,email:string){
 // An existing account without this private preparation record is not ours.
 const existing=await queryOwnedRuntime<{user_id:string}>('SELECT user_id FROM user_management.users WHERE lower(email)=$1',[email])
 assert.ok(existing.length<=1&&(!existing.length||existsSync(file)),'EXISTING_UNOWNED_RECIPIENT_REFUSED')
 let {profile,sha256}=openRecipientProfile(file,binding)
 const save=()=>{sha256=persistRecipientProfile(file,profile,sha256)}
 if(!existing.length){
  assert.equal(profile.userId,null,'PRIOR_OWNED_RECIPIENT_WAS_REMOVED')
  const signup=await api.post('/api/auth/signup',{data:{email,password:profile.password,firstName:'Synthetic',lastName:'QualificationRecipient'}})
  assert.equal(signup.status(),201,'SUPPORTED_LOCAL_RECIPIENT_SIGNUP_REQUIRED')
  const result=await signup.json();assert.ok(typeof result.user?.id==='string','REAL_SIGNUP_IDENTITY_REQUIRED')
  profile={...profile,userId:result.user.id};save()
 }else{
  const login=await api.post('/api/auth/login',{data:{email,password:profile.password}})
  assert.equal(login.status(),200,'REAL_OWNED_RECIPIENT_PASSWORD_LOGIN_REQUIRED')
  const result=await login.json()
  if(result.requiresMfa===true){
   assert.ok(profile.mfaSecret&&typeof result.mfaChallengeToken==='string','PRIVATE_ENROLLED_RECIPIENT_REQUIRED')
   const challenge=await api.post('/api/auth/mfa/challenge',{data:{challengeToken:result.mfaChallengeToken,code:computeTotp(profile.mfaSecret)}})
   assert.equal(challenge.status(),200,'REAL_RECIPIENT_PREPARATION_MFA_REQUIRED')
   assert.equal((await challenge.json()).userId,existing[0].user_id)
  }else assert.equal(result.user?.id,existing[0].user_id,'REAL_RECIPIENT_LOGIN_IDENTITY_REQUIRED')
  if(profile.userId)assert.equal(profile.userId,existing[0].user_id,'EXACT_OWNED_RECIPIENT_REQUIRED')
  profile={...profile,userId:existing[0].user_id};save()
 }
 const response=await api.get('/api/auth/mfa/status');assert.equal(response.status(),200,'REAL_MFA_STATUS_REQUIRED')
 const status=await response.json()
 if(status.enabled!==true){
  // Re-enrollment of an unfinished local setup uses the supported self route;
  // an enabled enrollment is never reset or replaced by this harness.
  if(!profile.mfaSecret){
   const enrolled=await api.post('/api/auth/mfa/enroll',{data:{}})
   assert.equal(enrolled.status(),200,'SUPPORTED_SELF_MFA_ENROLLMENT_REQUIRED')
   const result=await enrolled.json();assert.match(result.secret,/^[A-Z2-7]{32}$/)
   profile={...profile,mfaSecret:result.secret};save()
  }
  const verified=await api.post('/api/auth/mfa/verify-enroll',{data:{code:computeTotp(profile.mfaSecret!)}})
  assert.equal(verified.status(),200,'GENUINE_SELF_MFA_ENROLLMENT_VERIFICATION_REQUIRED')
 }
 assert.ok(profile.userId&&profile.mfaSecret,'COMPLETE_PRIVATE_RECIPIENT_REQUIRED')
 const rows=await queryOwnedRuntime<{user_id:string;email:string;is_active:boolean;lifecycle_state:string;enabled_at:unknown;disabled_at:unknown;secret_encrypted:string}>(
  `SELECT u.user_id,u.email,u.is_active,u.lifecycle_state,m.enabled_at,m.disabled_at,m.secret_encrypted
   FROM user_management.users u JOIN user_management.mfa_totp m ON m.user_id=u.user_id WHERE u.user_id=$1`,[profile.userId])
 assert.equal(rows.length,1);const row=rows[0]
 assert.ok(row.user_id===profile.userId&&row.email===email&&row.is_active&&row.lifecycle_state==='active'&&row.enabled_at&&!row.disabled_at,'CURRENT_ACTIVE_MFA_RECIPIENT_REQUIRED')
 assert.equal(digest(decryptSecret(row.secret_encrypted)),digest(profile.mfaSecret),'ACTUAL_ENROLLMENT_SECRET_REQUIRED')
 const logout=await api.post('/api/auth/logout');assert.equal(logout.status(),200,'PREPARATION_SESSION_LOGOUT_REQUIRED')
 return profile as typeof profile&{userId:string;mfaSecret:string}
}

test('configured invitation: independent exact inbox, current private bearer, single-use MFA and first sealed case',async({page,browser},info)=>{
 requirePrivateQualifiedTest(info)
 assert.equal(process.env.UE_MESSAGE_CLASS_C01_ENABLED,'1','EXPLICIT_C01_PROVIDER_QUALIFICATION_OPT_IN_REQUIRED')
 assert.equal(process.env.PLAYWRIGHT_TEST_AUTH,'false');assert.equal(process.env.QA_TEST_ENV,'true')
 assert.equal(process.env.UE_ENVIRONMENT,'local');assert.equal(process.env.UE_CANONICAL_BOOTSTRAP_V2,'1')
 assert.equal(info.retry,0);assert.equal(info.repeatEachIndex,0);assert.equal(info.config.workers,1);assert.equal(info.project.retries,0)
 assert.equal(info.config.projects.length,1);assert.equal(info.project.name,'qualified-invitation-chromium')
 assert.equal(info.project.use.trace,'off');assert.equal(info.project.use.screenshot,'off');assert.equal(info.project.use.video,'off')
 const owned=loadMessageClassQualification();assert.ok(owned,'ACTUAL_PRIVATE_MESSAGE_CLASS_PLAN_REQUIRED')
 const candidate=owned.plan.candidate,base=new URL(process.env.PLAYWRIGHT_BASE_URL??'')
 assert.equal(base.origin,new URL(process.env.NEXT_PUBLIC_APP_URL??'').origin);assert.equal(base.hostname,'127.0.0.1');assert.equal(base.protocol,'http:')
 const locale=z.enum(['en-CA','fr-CA']).parse(process.env.UE_MESSAGE_CLASS_C01_LOCALE),org=UE_TEST_ORGS.primary.id,fr=locale==='fr-CA'
 const provenance=readRuntimeFixtureAuth(ownedRuntimeOperatorUrl());assert.ok(provenance)
 const admissionInput={stateDirectory:owned.state,sourceSha:candidate,origin:base.origin,operatorUrl:ownedRuntimeOperatorUrl()}
 const servedAdmission=await readOwnedServedRuntimeAdmission(admissionInput)
 const journal=path.join(owned.state,'actual-message-class-submissions.jsonl'),reservationFile=path.join(owned.state,'message-class-invitation.reservation.json')
 let reservation:{objectId:string;planSha256:string}|undefined
 if(existsSync(journal)||existsSync(reservationFile)){
  assert.ok(existsSync(journal)&&existsSync(reservationFile),'PARTIAL_SUBMISSION_STATE_REQUIRES_RECOVERY_NOT_RESEND')
  reservation=z.strictObject({objectId:z.uuid(),planSha256:z.string().regex(/^[a-f0-9]{64}$/)}).parse(readPrivateMessageQualification(reservationFile).value)
  verifySingleMessageClassSubmissionJournal(privateJsonLines(journal),owned,'invitation',reservation)
 }else assert.equal(owned.plan.messages.find(message=>message.messageClass==='invitation')?.objectId,null,'INITIAL_ROUTE_GENERATED_INVITATION_RESERVATION_REQUIRED')
 // Local supported signup/enrollment is completed before the first provider
 // call. Only the actual route-generated invite ID is reserved by the sender.
 const setup=await browser.newContext({baseURL:base.origin})
 let recipient:Awaited<ReturnType<typeof prepareRecipient>>
 try{recipient=await prepareRecipient(setup.request,path.join(owned.state,'message-class-c01-recipient.json'),{
  candidate,planSha256:owned.planSha256,configSha256:owned.config.configSha256,recipientSha256:digest(owned.config.recipient),organizationId:org,locale},owned.config.recipient)}
 finally{await setup.close()}
 assert.deepEqual(await queryOwnedRuntime('SELECT organization_id::text FROM user_management.organization_users WHERE user_id=$1 AND organization_id=$2',[recipient.userId,org]),[],'RECIPIENT_ALREADY_HAS_TARGET_MEMBERSHIP')
 assert.deepEqual(await queryOwnedRuntime('SELECT claim_id FROM public.claims WHERE member_id=$1',[recipient.userId]),[],'FIRST_CASE_REQUIRES_NO_PRIOR_RECIPIENT_CASE')
 await registerOptionalCookieRejection(page);await loginRuntimePage(page,U.adminPrimary.userId,org)
 const version=await page.context().request.get('/api/version');assert.equal(version.status(),200);assert.equal((await version.json()).gitSha,candidate)
 if(!reservation){
  const pending=await queryOwnedRuntime('SELECT id FROM user_management.invites WHERE email=$1 AND organization_id=$2 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at>now()',[owned.config.recipient,org])
  assert.deepEqual(pending,[],'PRIOR_UNSUBMITTED_INVITE_REQUIRES_EXPLICIT_REISSUE_RECOVERY')
  const response=await page.goto(`/${locale}/dashboard/admin/members`);assert.ok(response&&response.status()<400)
  const panel=page.locator('section').filter({has:page.getByRole('heading',{name:fr?'Invitations de l’organisation':'Organization invitations',exact:true})}).last()
  await expect(panel).toBeVisible();await settleOptionalCookieNotice(page);await panel.getByRole('textbox',{name:fr?'Courriel':'Email',exact:true}).fill(owned.config.recipient)
  await panel.getByRole('combobox',{name:fr?'Rôle':'Role',exact:true}).selectOption('member')
  const responsePromise=page.waitForResponse(value=>new URL(value.url()).pathname==='/api/auth/invite/create'&&value.request().method()==='POST')
  const create=panel.getByRole('button',{name:fr?'Créer une invitation':'Create invitation',exact:true});await expect(create).toBeEnabled();await create.press('Enter')
  const created=await responsePromise;assert.equal(created.status(),201,'GENUINE_INVITATION_CREATION_REQUIRED')
  const offered=await created.json();assert.ok(!('token'in offered),'PUBLIC_BEARER_DISCLOSURE_REFUSED');assert.equal(offered.delivery,'sent','UNCONFIRMED_PROVIDER_EFFECT_REQUIRES_RECOVERY_NOT_RESEND')
  reservation=z.strictObject({objectId:z.uuid(),planSha256:z.string().regex(/^[a-f0-9]{64}$/)}).parse(readPrivateMessageQualification(reservationFile).value)
  assert.equal(reservation.objectId,offered.inviteId,'ACTUAL_ROUTE_GENERATED_RESERVATION_REQUIRED')
 }
 const journalBytes=privateBytes(journal),journalSha256=digest(journalBytes)
 const actual=verifySingleMessageClassSubmissionJournal(journalBytes.toString().trim().split('\n').filter(Boolean).map(line=>JSON.parse(line) as unknown),owned,'invitation',reservation)
 assert.ok(actual.latest.invitationTokenSha256,'ACTUAL_INVITATION_TOKEN_HASH_REQUIRED')
 const readInbox=configuredMessageClassInbox(owned.config)
 let inbox:ReturnType<typeof verifyMessageClassInbox>|undefined
 await expect.poll(async()=>{
  const raw=await readInbox('invitation',reservation.objectId)
  if(raw===null)return false
  inbox=verifyMessageClassInbox(raw,actual.latest,owned.config);return inbox.inboxVerified&&inbox.receiverEffectCount===1
 },{timeout:120000,message:'independently signed exact actual invitation inbox census of one'}).toBe(true)
 assert.ok(inbox?.inboxVerified&&inbox.providerAccepted&&inbox.receiverEffectCount===1)
 // Only now inspect local bearer custody, and bind it to the current canonical
 // invite and the exact independently observed submission. No inbox echo token.
 const invites=await queryOwnedRuntime<{email:string;organization_id:string;role:string;token_hash:string;invited_by:string;accepted_at:unknown;revoked_at:unknown;current:boolean}>(
  'SELECT email,organization_id::text,role,token_hash,invited_by,accepted_at,revoked_at,expires_at>now() AS current FROM user_management.invites WHERE id=$1',[reservation.objectId])
 assert.equal(invites.length,1);const invite=invites[0]
 assert.ok(invite.email===owned.config.recipient&&invite.organization_id===org&&invite.role==='member'&&invite.invited_by===U.adminPrimary.userId&&invite.current&&!invite.accepted_at&&!invite.revoked_at,'EXACT_CURRENT_UNREDEEMED_INVITATION_REQUIRED')
 const token=exactPrivateInvitationBearer(privateJsonLines(path.join(owned.state,'invitation-outbox.jsonl')),{recipient:owned.config.recipient,
  invitationTokenSha256:actual.latest.invitationTokenSha256,currentTokenHash:invite.token_hash,startedAt:actual.latest.startedAt})
 const guest=await browser.newContext({baseURL:base.origin,locale}),member=await guest.newPage()
 try{
  await registerOptionalCookieRejection(member)
  await member.goto(`/${locale}/invite/accept?${new URLSearchParams({token})}`)
  await expect(member.getByRole('heading',{name:invitationCopy[locale].title,exact:true})).toBeVisible()
  await settleOptionalCookieNotice(member)
  await member.locator('#firstName').fill('Synthetic');await member.locator('#lastName').fill('QualificationRecipient')
  const accepting=member.waitForResponse(value=>new URL(value.url()).pathname==='/api/auth/invite/accept'&&value.request().method()==='POST')
  await member.getByRole('button',{name:invitationCopy[locale].accept,exact:true}).press('Enter')
  const accepted=await accepting;assert.equal(accepted.status(),200);const acceptance=await accepted.json()
  assert.equal(acceptance.user.id,recipient.userId);assert.equal(acceptance.user.organizationId,org);assert.equal(acceptance.requiresMfa,true,'REAL_INVITATION_MFA_CHALLENGE_REQUIRED')
  assert.ok(typeof acceptance.challengeToken==='string'&&acceptance.challengeToken,'ACTUAL_MFA_CHALLENGE_REQUIRED')
  const denied=await guest.request.post('/api/cases/intake',{data:{}});assert.ok([401,403].includes(denied.status()),'NO_MEMBER_AUTHORITY_BEFORE_MFA')
  const at=Date.now(),validWindow=new Set([-2,-1,0,1,2].map(offset=>computeTotp(recipient.mfaSecret,at+offset*30000)))
  const wrong=['000000','111111','222222','333333','444444','555555'].find(code=>!validWindow.has(code))!
  const refused=await guest.request.post('/api/auth/mfa/challenge',{data:{challengeToken:acceptance.challengeToken,code:wrong}})
  assert.equal(refused.status(),401,'WRONG_SECOND_FACTOR_MUST_FAIL')
  await member.locator('#invite-mfa-code').fill(computeTotp(recipient.mfaSecret))
  const challenging=member.waitForResponse(value=>new URL(value.url()).pathname==='/api/auth/mfa/challenge'&&value.request().method()==='POST')
  await member.getByRole('button',{name:invitationCopy[locale].verify,exact:true}).press('Enter')
  const completed=await challenging;assert.equal(completed.status(),200);assert.deepEqual(await completed.json(),{ok:true,userId:recipient.userId})
  await expect(member).toHaveURL(new RegExp(`/${locale}/dashboard`))
  await member.goto(`/${locale}/dashboard/claims/new`)
  const form=member.getByTestId('new-claim-form');await expect(form).toHaveAttribute('data-hydrated','true')
  const title='Qualified invited member first case '+randomUUID()
  await member.locator('#new-case-title').fill(title);await member.locator('#new-case-category').selectOption({index:1})
  await member.locator('#new-case-description').fill('Owned synthetic exact provider/inbox invitation qualification; no institutional filing.')
  await member.locator('#new-case-incident-date').fill('2026-10-01');await member.locator('#new-case-location').fill('Owned synthetic workplace')
  const filing=member.waitForResponse(value=>new URL(value.url()).pathname==='/api/cases/intake'&&value.request().method()==='POST')
  await form.locator('button[type=submit]').press('Enter');const filed=await filing;assert.equal(filed.status(),201)
  const firstCase=await filed.json();assert.match(firstCase.claimId,/^[a-f0-9-]{36}$/i);assert.ok(firstCase.decision.proof)
  assert.equal(firstCase.filing.state,'committed');assert.equal(firstCase.evidence.state,'verified');assert.equal(firstCase.evidence.resubmissionRequired,false)
  assert.deepEqual(await queryOwnedRuntime(`SELECT member_id,organization_id::text,metadata->>'title' AS title FROM public.claims WHERE claim_id=$1`,[firstCase.claimId]),[{member_id:recipient.userId,organization_id:org,title}])
  const proofRows=await queryOwnedRuntime<{stage:'intake';auditRecordId:string;actorId:string;resourceType:string;record:NarRecord|null}>(
   `SELECT 'intake' AS stage,id::text AS "auditRecordId",user_id AS "actorId",resource_type AS "resourceType",details->'narRecord' AS record
    FROM public.audit_logs WHERE organization_id=$1 AND resource_id=$2 AND action='nar.decision.proof'`,[org,firstCase.claimId])
  const canonicalProof=await inspectCanonicalCaseProof(proofRows,'intake',{organizationId:org,claimId:firstCase.claimId})
  assert.ok(canonicalProof?.state==='verified','ACTUAL_PERSISTED_CANONICAL_FILING_SEAL_REQUIRED')
  assert.equal(canonicalProof.auditRecordId,firstCase.decision.proof.auditRecordId)
  assert.equal(proofRows[0].actorId,recipient.userId,'FILING_PROOF_ACTOR_MUST_BE_THE_INVITED_MEMBER')
  assert.deepEqual(await queryOwnedRuntime('SELECT organization_id::text,role FROM user_management.organization_users WHERE user_id=$1 AND is_active',[recipient.userId]),[{organization_id:org,role:'member'}])
  const replay=await guest.request.post('/api/auth/invite/accept',{data:{token,firstName:'Replay'}});assert.equal(replay.status(),400)
  assert.deepEqual(await replay.json(),{error:'Invalid or expired invite'})
  const challengeReplay=await guest.request.post('/api/auth/mfa/challenge',{data:{challengeToken:acceptance.challengeToken,code:computeTotp(recipient.mfaSecret)}});assert.equal(challengeReplay.status(),401)
  const outsider=await runtimeRequestAs(U.memberSecondary.userId,UE_TEST_ORGS.secondary.id)
  try{assert.equal((await outsider.get(`/api/cases/${firstCase.claimId}`)).status(),404)}finally{await outsider.dispose()}
  assert.deepEqual(await queryOwnedRuntime('SELECT accepted_user_id,accepted_at IS NOT NULL AS consumed FROM user_management.invites WHERE id=$1',[reservation.objectId]),[{accepted_user_id:recipient.userId,consumed:true}])
  const finalJournal=privateBytes(journal);assert.equal(digest(finalJournal),journalSha256,'EXACT_SIGNED_INBOX_SUBMISSION_JOURNAL_BYTES_REQUIRED')
  assert.equal(verifySingleMessageClassSubmissionJournal(finalJournal.toString().trim().split('\n').filter(Boolean).map(line=>JSON.parse(line) as unknown),owned,'invitation',reservation).submissions,1,'NO_DUPLICATE_EXTERNAL_EFFECT')
  const finalAdmission=await readOwnedServedRuntimeAdmission(admissionInput)
  assert.equal(finalAdmission.bindingFile.sha256,servedAdmission.bindingFile.sha256,'SAME_ACTUAL_MEASURED_SERVED_CANDIDATE_REQUIRED')
  await info.attach('qualified-invitation-redacted.json',{body:JSON.stringify({schema:'ue.message-class-c01-result.v1',candidate,locale,project:info.project.name,
   planSha256:owned.planSha256,configSha256:owned.config.configSha256,databaseFingerprint:provenance.databaseFingerprint,
   servedBindingFile:servedAdmission.bindingFile,journalSha256,
   invitationId:reservation.objectId,recipientSha256:digest(owned.config.recipient),userId:recipient.userId,firstCaseId:firstCase.claimId,
   firstCaseProof:firstCase.decision.proof,canonicalProofStorage:'canonical_append_only_audit_log',externalWormProven:false,
   inbox,actualProviderSubmissions:1,currentTokenHashVerified:true,realMfa:true,wrongMfa:refused.status(),
   inviteReplay:replay.status(),challengeReplay:challengeReplay.status(),sourcePreparationAloneIsNotQualification:true}),contentType:'application/json'})
 }finally{await guest.close()}
})
