/** Demo09 actual HTTP refusal cohort. Requires the completed, closed packet producer from runtime17.
 * WorkAid counsel-side issuer/key custody remains an external gate; the recipe also runs the existing missing-verifier component. */
import { randomUUID } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import {ownedRuntimeOperatorClient} from '../../scripts/runtime/owned-fixture-client'
import { expect, test } from '@playwright/test'
import { runtimeRequestAs } from '../helpers/runtime-auth'
import { packetObject } from '../helpers/runtime-packet-journey'
import { ownedRuntimeOperatorUrl, readRuntimeFixtureAuth } from '../../scripts/runtime/fixture-auth'
import { financeBoundarySnapshot } from '../../scripts/runtime/runtime-fixture-observations'
import { UE_TEST_USERS as U } from '../../tests/fixtures/test-users'
import { UE_TEST_CASES } from '../../tests/fixtures/test-cases'
import { UE_TEST_ORGS } from '../../tests/fixtures/test-orgs'
import {requirePrivateQualifiedTest} from '../../../../tooling/scripts/lib/ue-c01-private-run.mjs'

test('Demo09 linked source recipe: revoked routing, tenant substitution, absent finance mandate, restricted voting and counsel default deny',async({},info)=>{
 requirePrivateQualifiedTest(info)
 expect(process.env.QA_TEST_ENV).toBe('true');expect(process.env.UE_ENVIRONMENT).toBe('local');expect(process.env.UE_CANONICAL_BOOTSTRAP_V2).toBe('1')
 const directory=process.env.UE_RUNTIME_STATE_DIR;if(!directory||!path.isAbsolute(directory))throw Error('Explicit private cohort directory required')
 const file=path.join(directory,`packet-accessibility-${info.project.name}.json`);expect(statSync(file).mode&0o077).toBe(0)
 const source=packetObject(JSON.parse(readFileSync(file,'utf8'))),operator=ownedRuntimeOperatorUrl(),fixture=readRuntimeFixtureAuth(operator)
 expect(source.candidateSha).toBe(process.env.UE_RUNTIME_CANDIDATE_SHA??process.env.GITHUB_SHA);expect(source.schema).toBe('ue.runtime-packet-accessibility.v1');expect(source.fingerprint).toBe(fixture?.databaseFingerprint)
 expect(source.complete,'actual preceding bilingual packet journey required').toBe(true);expect(source.authorityClosed).toBe(true)
 expect(Array.isArray(source.receipts)&&(source.receipts as unknown[]).length===2).toBe(true)
 const packet=packetObject((source.packets as unknown[])[0]),caseId=String(packet.caseId),org=UE_TEST_ORGS.primary.id
 const issuer=await runtimeRequestAs(U.executivePrimary.userId,org),coordinator=await runtimeRequestAs(U.officerPrimary.userId,org)
 const member=await runtimeRequestAs(U.memberPrimary.userId,org),swapped=await runtimeRequestAs(U.memberPrimary.userId,UE_TEST_ORGS.secondary.id)
 const counsel=await runtimeRequestAs(U.externalCounsel.userId,U.externalCounsel.orgId)
 const governanceUser=Object.values(U).find(user=>user.userId==='ue-qa-title-only-clc_executive');if(!governanceUser)throw Error('Declared governance-system fixture required')
 const governance=await runtimeRequestAs(governanceUser.userId,governanceUser.orgId)
 const db=ownedRuntimeOperatorClient();await db.connect()
 try{
  await db.query('BEGIN READ ONLY');expect((await db.query("SELECT current_setting('transaction_read_only') AS mode")).rows[0].mode).toBe('on')
  const grant=(await db.query('SELECT principal_user_id,scope,powers,status,revoked_at FROM ue_authority_mandates WHERE organization_id=$1 AND id=$2',[org,source.supervisionId])).rows[0]
  expect(grant).toMatchObject({principal_user_id:U.officerPrimary.userId,powers:['read','assign'],status:'revoked'});expect(grant.revoked_at).not.toBeNull();expect(grant.scope.resourceIds).toContain(caseId)
  // Council elections are one global record set, so the whole table must stay unchanged.
  const elections=async()=>(await db.query("SELECT id::text,encode(sha256(convert_to(to_jsonb(e)::text,'UTF8')),'hex') AS sha256 FROM public.council_elections e ORDER BY id")).rows
  const packetRows=async()=>(await db.query("SELECT id::text,encode(sha256(convert_to(to_jsonb(r)::text,'UTF8')),'hex') AS sha256 FROM public.grievance_representation_records r WHERE organization_id=$1 AND grievance_id=$2 ORDER BY id",[org,caseId])).rows
  const before={finance:await financeBoundarySnapshot(),elections:await elections(),packet:await packetRows()};expect(before.finance.fixtureFinancialMandates).toBe(0)
  const revoked=await coordinator.post(`/api/grievances/${caseId}/access`,{data:{userId:U.stewardPrimary.userId,accessRole:'read_only',purpose:'case_review',expiresAt:new Date(Date.now()+3_600_000).toISOString()}})
  expect(revoked.status(),'valid grant terms must reach the revoked authority check').toBe(403)
  const revokedBody=packetObject(await revoked.json());expect(revokedBody.code).toBe('FORBIDDEN')
  expect(revokedBody.message).toBe('The kernel did not authorize this change: case:assign authority under an adopted issuance rule is required.')
  const foreignCase=Object.values(UE_TEST_CASES).find(value=>value.organizationId===UE_TEST_ORGS.secondary.id)
  expect(foreignCase,'declared other-tenant source case').toBeTruthy()
  const swap=await swapped.get(`/api/cases/${foreignCase!.claimId}`);expect([401,403,404]).toContain(swap.status())
  for(const url of ['/api/dues/ledger','/api/dues/remittances'])expect([403,501]).toContain((await issuer.get(url)).status())
  const finance=await issuer.post('/api/dues/remittances',{data:{employerId:randomUUID(),periodStart:'2026-09-01',periodEnd:'2026-09-30',fiscalYear:2026,fiscalMonth:9,remittanceDate:'2026-10-05',totalAmount:'125.00',memberCount:1,remittanceNumber:'SYNTHETIC-MUST-REFUSE'}})
  expect([403,501]).toContain(finance.status())
  const electionId=before.elections[0]?.id??randomUUID()
  const restricted=await member.post(`/api/elections/${electionId}/vote`,{data:{candidateId:randomUUID()}});expect(restricted.status()).toBe(403)
  const unmandated=await issuer.post(`/api/elections/${electionId}/vote`,{data:{candidateId:randomUUID()}});expect(unmandated.status()).toBe(403)
  // Even the one role class the route admits gets the honest "not implemented", never a counted vote.
  const unsupported=await governance.post(`/api/elections/${electionId}/vote`,{data:{candidateId:randomUUID()}});expect(unsupported.status()).toBe(501)
  // This is the actual union gateway default deny, not a claim of WorkAid activation or external key custody.
  const unactivated=await counsel.get(`/api/external/grievances/${caseId}?organizationId=${org}`);expect([403,404]).toContain(unactivated.status())
  const packetDenied=await counsel.get(`/api/grievances/${caseId}/handoff-packets/${packet.packetId}/lifecycle`);expect([403,404]).toContain(packetDenied.status())
  expect(await financeBoundarySnapshot()).toEqual(before.finance);expect(await elections()).toEqual(before.elections);expect(await packetRows()).toEqual(before.packet)
  await info.attach('Demo09-http-refusal-receipts.json',{body:JSON.stringify({runId:source.runId,fingerprint:source.fingerprint,caseId,statuses:{revoked:revoked.status(),tenantSwap:swap.status(),absentFinance:finance.status(),restrictedVoting:restricted.status(),unqualifiedVotingEngine:unsupported.status(),counselGateway:unactivated.status(),counselPacket:packetDenied.status()},storedStatePreserved:true,
   counselActivation:'not_configured_external_gate',missingVerifierComponent:'db/__tests__/workaid-union-side.pglite.test.ts: with no counsel verifier configured every counsel read fails closed, before any union data is touched'},null,2),contentType:'application/json'})
 }finally{await db.query('ROLLBACK').catch(()=>undefined);await db.end();for(const ctx of [issuer,coordinator,member,swapped,counsel,governance])await ctx.dispose()}
})
