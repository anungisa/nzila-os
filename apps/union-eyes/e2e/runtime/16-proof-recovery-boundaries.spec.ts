/** Actual same-build HTTP/browser negative CR-25 journey. No auth, kernel, DB,
 * API response or provider is mocked. This default-off journey does NOT qualify
 * positive authorized recovery, provider settlement or institutional approval.
 */
import { randomUUID } from 'node:crypto'
import {ownedRuntimeOperatorClient} from '../../scripts/runtime/owned-fixture-client'
import { expect, test } from '@playwright/test'
import { runtimeRequestAs, loginRuntimePage } from '../helpers/runtime-auth'
import { registerOptionalCookieRejection } from '../helpers/auth'
import { ownedRuntimeOperatorUrl, readRuntimeFixtureAuth } from '../../scripts/runtime/fixture-auth'
import { UE_TEST_USERS } from '../../tests/fixtures/test-users'
import { UE_TEST_ORGS } from '../../tests/fixtures/test-orgs'

const actor=UE_TEST_USERS.adminPrimary, org=UE_TEST_ORGS.primary.id, base='/api/admin/operations/proof-obligations'
const labels={ en:{title:'Governed proof recovery',open:'Review proof obligations',empty:'No proof obligations visible under your current authority.',propose:'Request independent recovery review',admit:'Admit approved recovery'},
 fr:{title:'Rétablissement gouverné des preuves',open:'Examiner les obligations de preuve',empty:'Aucune obligation de preuve visible selon votre autorité actuelle.',propose:'Demander un examen indépendant',admit:'Admettre le rétablissement approuvé'} } as const
for(const locale of ['en','fr'] as const)test(`proof-recovery-boundary ${locale}: actual administrator session grants no recovery power and default-off leaves proofs unchanged`,async({page})=>{
 expect(process.env.QA_TEST_ENV).toBe('true');expect(process.env.UE_ENVIRONMENT).toBe('local');expect(process.env.UE_CANONICAL_BOOTSTRAP_V2).toBe('1')
 const operator=ownedRuntimeOperatorUrl();expect(readRuntimeFixtureAuth(operator)).toBeTruthy()
 const db=ownedRuntimeOperatorClient();await db.connect()
 const http=await runtimeRequestAs(actor.userId,org,{'x-ue-expected-organization':org})
 const snapshot=async()=>{
  const results=[]
  for(const table of ['claims','ue_decision_proof_obligations','ue_decision_proof_recovery_requests','ue_decision_proof_recovery_attempts','ue_decision_proof_attempt_events']){
   const result=await db.query(`SELECT count(*)::text AS count,coalesce(array_agg(encode(sha256(convert_to(to_jsonb(row)::text,'UTF8')),'hex') ORDER BY encode(sha256(convert_to(to_jsonb(row)::text,'UTF8')),'hex')),'{}'::text[]) AS hashes FROM public.${table} row WHERE organization_id=$1::uuid`,[org])
   results.push({table,...result.rows[0]})
  }
  return results
 }
 try{
  const version=Number((await db.query('SHOW server_version_num')).rows[0].server_version_num);expect(version).toBeGreaterThanOrEqual(160000);expect(version).toBeLessThan(170000)
  await db.query('BEGIN READ ONLY');expect((await db.query("SELECT current_setting('transaction_read_only') AS mode")).rows[0].mode).toBe('on')
  const before=await snapshot()
  const list=await http.get(base);expect(list.status(),await list.text()).toBe(200)
  const receipt=await list.json();expect(receipt.success).toBe(true);expect(receipt.data.recoveryEnabled).toBe(false)
  expect(receipt.data.obligations).toEqual([]);expect(receipt.data.next).toBeNull()
  const id=randomUUID(),requestId=randomUUID()
  const absent=await http.get(`${base}/${id}`);expect(absent.status()).toBe(403)
  const body={operationId:requestId,envelopeDigest:'a'.repeat(64),baseGeneration:0,expectedFailureCode:'PROVIDER_OBJECT_UNAVAILABLE_RETRY_EXHAUSTED',policyVersionId:randomUUID(),purpose:'provider_restored',evidenceReference:'owned-runtime:default-off-negative'}
  const proposed=await http.post(`${base}/${id}/recovery`,{data:body});expect(proposed.status()).toBe(503)
  const admitted=await http.post(`${base}/${id}/recovery/${requestId}/admit`,{data:{}});expect(admitted.status()).toBe(503)
  const changed=await http.get(base,{headers:{'x-ue-expected-organization':UE_TEST_ORGS.secondary.id}});expect(changed.status()).toBe(409)
  const override=await http.post(`${base}/${id}/recovery`,{data:{...body,actorId:UE_TEST_USERS.executivePrimary.userId}});expect(override.status()).toBe(400)
  await registerOptionalCookieRejection(page);await loginRuntimePage(page,actor.userId,org)
  await page.goto(`/${locale}/dashboard/operations/controls`,{waitUntil:'domcontentloaded'})
  const panel=page.getByRole('region',{name:labels[locale].title});await expect(panel).toBeVisible()
  await panel.getByRole('button',{name:labels[locale].open,exact:true}).click()
  await expect(panel.getByText(labels[locale].empty,{exact:true})).toBeVisible()
  await expect(panel.getByRole('button',{name:labels[locale].propose,exact:true})).toHaveCount(0)
  await expect(panel.getByRole('button',{name:labels[locale].admit,exact:true})).toHaveCount(0)
  expect(await snapshot()).toEqual(before)
 }finally{await http.dispose();await db.query('ROLLBACK');await db.end()}
})
