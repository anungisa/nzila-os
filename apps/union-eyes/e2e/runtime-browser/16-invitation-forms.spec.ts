import {requirePrivateQualifiedTest} from '../../../../tooling/scripts/lib/ue-c01-private-run.cjs'
/** C01: real bilingual forms from organization invite to first sealed case.
 * Local private outbox custody only; no live inbox/provider delivery claim.
 * No database mutation, auth response substitute or manufactured member session. */
import {randomUUID} from 'node:crypto'
import {existsSync,readFileSync} from 'node:fs'
import path from 'node:path'
import {expect,test} from '@playwright/test'
import {loginRuntimePage,runtimeRequestAs} from '../helpers/runtime-auth'
import {registerOptionalCookieRejection,settleOptionalCookieNotice,submitWithKeyboard} from '../helpers/auth'
import {ownedRuntimeOperatorUrl,readRuntimeFixtureAuth} from '../../scripts/runtime/fixture-auth'
import {queryOwnedRuntime} from '../../scripts/runtime/db-inspect'
import {UE_TEST_USERS as U} from '../../tests/fixtures/test-users'
import {UE_TEST_ORGS} from '../../tests/fixtures/test-orgs'
import {invitationCopy} from '../../app/invite/accept/invitation-copy'
import {refuseInvalidInvitation,verifyInvitationFirstCase} from '../helpers/invitation-evidence'

for(const locale of ['en-CA','fr-CA'] as const)test(`invitation forms to first sealed case · ${locale}`,async({page,browser},info)=>{
 requirePrivateQualifiedTest(info)
 expect(process.env.QA_TEST_ENV).toBe('true');expect(process.env.UE_ENVIRONMENT).toBe('local');expect(process.env.UE_CANONICAL_BOOTSTRAP_V2).toBe('1')
 const directory=process.env.UE_RUNTIME_STATE_DIR;if(!directory||!path.isAbsolute(directory))throw Error('Explicit private owned state directory required')
 const base=new URL(process.env.PLAYWRIGHT_BASE_URL??'');expect(['127.0.0.1','localhost']).toContain(base.hostname);expect(base.protocol).toBe('http:')
 const provenance=readRuntimeFixtureAuth(ownedRuntimeOperatorUrl());expect(provenance).toBeTruthy()
 const candidate=process.env.UE_RUNTIME_CANDIDATE_SHA??process.env.GITHUB_SHA;expect(candidate).toMatch(/^[a-f0-9]{40}$/)
 const org=UE_TEST_ORGS.primary.id,email=`forms.${randomUUID()}@nzila.test`,fr=locale==='fr-CA'
 await registerOptionalCookieRejection(page);await loginRuntimePage(page,U.adminPrimary.userId,org)
 const version=await page.context().request.get('/api/version');expect(version.status()).toBe(200);expect((await version.json()).gitSha).toBe(candidate)
 const response=await page.goto(`/${locale}/dashboard/admin/members`);expect(response?.status()).toBeLessThan(400)
 const panel=page.locator('section').filter({has:page.getByRole('heading',{name:fr?'Invitations de l’organisation':'Organization invitations',exact:true})}).last()
 await expect(panel).toBeVisible();await settleOptionalCookieNotice(page);await panel.getByRole('textbox',{name:fr?'Courriel':'Email',exact:true}).fill(email)
 await panel.getByRole('combobox',{name:fr?'Rôle':'Role',exact:true}).selectOption('member')
 const created=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/auth/invite/create'&&r.request().method()==='POST')
 const create=panel.getByRole('button',{name:fr?'Créer une invitation':'Create invitation',exact:true});await expect(create,'the current list has loaded').toBeEnabled();await submitWithKeyboard(page,create,'/api/auth/invite/create')
 const creation=await created;expect(creation.status()).toBe(201);const offered=await creation.json()
 expect(offered.inviteId).toMatch(/^[a-f0-9-]{36}$/i);expect(offered).not.toHaveProperty('token');expect(offered.delivery).toBe('failed')
 const token=()=>{const file=path.join(directory,'invitation-outbox.jsonl');if(!existsSync(file))return undefined
  return readFileSync(file,'utf8').trim().split('\n').filter(Boolean).map(line=>JSON.parse(line) as {to:string;token:string}).filter(entry=>entry.to===email).at(-1)?.token}
 await expect.poll(token,{message:'private local mailbox custody of the actual generated bearer'}).toBeTruthy()
 const invitationToken=token();expect(typeof invitationToken).toBe('string');if(!invitationToken)throw Error('Actual invitation bearer required')
 const guest=await browser.newContext({baseURL:base.origin,locale,viewport:page.viewportSize()??undefined}),memberPage=await guest.newPage()
 let caseId:string|undefined
 try{
  await registerOptionalCookieRejection(memberPage)
  await memberPage.goto(`/${locale}/invite/accept?${new URLSearchParams({token:invitationToken})}`)
  await expect(memberPage.getByRole('heading',{name:invitationCopy[locale].title,exact:true})).toBeVisible()
  expect(new URL(memberPage.url()).pathname).toBe('/invite/accept');expect(new URL(memberPage.url()).searchParams.get('locale')).toBe(locale)
  await memberPage.locator('#firstName').fill('Synthetic');await memberPage.locator('#lastName').fill('InvitedMember')
  const accepted=memberPage.waitForResponse(r=>new URL(r.url()).pathname==='/api/auth/invite/accept'&&r.request().method()==='POST')
  const accept=memberPage.getByRole('button',{name:invitationCopy[locale].accept,exact:true});await expect(accept).toBeEnabled();await submitWithKeyboard(memberPage,accept,'/api/auth/invite/accept')
  const acceptanceResponse=await accepted;expect(acceptanceResponse.status()).toBe(200);const acceptance=await acceptanceResponse.json()
  expect(acceptance.requiresMfa,'new member must not bypass a required second factor').not.toBe(true);expect(acceptance.user.organizationId).toBe(org);expect(acceptance.user.email).toBe(email)
  await expect(memberPage).toHaveURL(new RegExp(`/${locale}/dashboard`))
  // The invitation itself minted this session. No fixture login or manual org
  // switch is used for the new member's browser.
  await memberPage.goto(`/${locale}/dashboard/claims/new`)
  const form=memberPage.getByTestId('new-claim-form');await expect(form).toHaveAttribute('data-hydrated','true');await settleOptionalCookieNotice(memberPage)
  const title=`Invited browser case ${randomUUID()}`
  await memberPage.locator('#new-case-title').fill(title);await memberPage.locator('#new-case-category').selectOption({index:1})
  await memberPage.locator('#new-case-description').fill('Owned synthetic invitation form journey; no live member or institutional filing.')
  await memberPage.locator('#new-case-incident-date').fill('2026-10-01');await memberPage.locator('#new-case-location').fill('Owned synthetic workplace')
  expect(await memberPage.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1)
  const filed=memberPage.waitForResponse(r=>new URL(r.url()).pathname==='/api/cases/intake'&&r.request().method()==='POST')
  const file=form.locator('button[type=submit]');await expect(file).toBeEnabled();await submitWithKeyboard(memberPage,file,'/api/cases/intake');const filedResponse=await filed;expect(filedResponse.status()).toBe(201)
  const filing=await filedResponse.json();caseId=filing.claimId;expect(caseId).toMatch(/^[a-f0-9-]{36}$/i)
  await verifyInvitationFirstCase(filing,acceptance.user.id,org)
  const rows=await queryOwnedRuntime(`SELECT member_id,organization_id::text,metadata->>'title' AS title FROM public.claims WHERE claim_id=$1`,[caseId])
  expect(rows).toEqual([{member_id:acceptance.user.id,organization_id:org,title}])
  const memberships=await queryOwnedRuntime('SELECT organization_id::text FROM user_management.organization_users WHERE user_id=$1 AND is_active',[acceptance.user.id]);expect(memberships).toEqual([{organization_id:org}])
  await memberPage.goto(`/${locale}/dashboard/claims/${caseId}`);await expect(memberPage.getByRole('heading',{level:1})).toBeVisible()
  await memberPage.close()
  const replay=await refuseInvalidInvitation(guest.request,email,{token:invitationToken,firstName:'Replay'})
  const outsider=await runtimeRequestAs(U.memberSecondary.userId,UE_TEST_ORGS.secondary.id)
  try{expect((await outsider.get(`/api/cases/${caseId}`)).status()).toBe(404)}finally{await outsider.dispose()}
  await info.attach('invitation-forms-readback.json',{body:JSON.stringify({locale,project:info.project.name,candidate,buildIdentity:'api_version_metadata_only',fingerprint:provenance!.databaseFingerprint,inviteId:offered.inviteId,userId:acceptance.user.id,caseId,proof:filing.decision.proof,inboxEvidence:'PRIVATE_LOCAL_QA_OUTBOX_ONLY',liveDelivery:'NOT_ASSERTED',replay:replay.status()}),contentType:'application/json'})
 }finally{await guest.close()}
})
