/** Actual owned HTTP/SQL operations and independently signed executed recovery
 * evidence. A controlled inbox signal never establishes external delivery or
 * service health; a synthetic restore never attests managed production DR. */
import {createHash,randomUUID} from 'node:crypto'
import {lstatSync,readFileSync} from 'node:fs'
import path from 'node:path'
import {expect,test} from '@playwright/test'
import {demoArray,demoData,demoObject,prepareFrozenDemo,openFrozenDemoPage,checkFrozenDemoPage} from '../helpers/frozen-demo-runtime'
import {runtimeRequestAs} from '../helpers/runtime-auth'
import {UE_TEST_USERS as U} from '../../tests/fixtures/test-users'
import {UE_TEST_ORGS} from '../../tests/fixtures/test-orgs'
import {operationsCopy} from '../../components/operations/operations-copy'
import {probeRestoreDrill,verifySignedRestoreDrill} from '../../lib/operations/restore-drill-evidence'

const sha=(bytes:Buffer|string)=>createHash('sha256').update(bytes).digest('hex')
function privateBytes(name:string){
 const file=process.env[name]
 if(!file||!path.isAbsolute(file))throw Error('Actual owned restore artifact required: '+name)
 const stat=lstatSync(file)
 if(!stat.isFile()||stat.isSymbolicLink()||stat.mode&0o077||stat.size<=0||stat.size>4*1024*1024)throw Error('Private regular restore artifact required')
 return readFileSync(file)
}
function actualRestore(candidate:string){
 const receipt=privateBytes('UE_RESTORE_DRILL_RECEIPT_FILE'),publicKey=privateBytes('UE_RESTORE_DRILL_PUBLIC_KEY_FILE').toString('utf8')
 const keyId=process.env.UE_RESTORE_DRILL_KEY_ID,operator=process.env.UE_RESTORE_DRILL_OPERATOR
 if(!keyId||!operator)throw Error('Independently configured operator and key identity required')
 const envelope:unknown=JSON.parse(receipt.toString('utf8')),payload=verifySignedRestoreDrill(envelope,publicKey,keyId)
 expect(payload.candidate).toBe(candidate);expect(payload.operator).toBe(operator)
 const root=path.resolve(__dirname,'../../../..')
 const plan=JSON.parse(readFileSync(path.join(root,'docs/union-eyes/bootstrap-v2/UE_CANONICAL_SCHEMA_V2_SOURCE_PLAN.json'),'utf8')) as unknown
 expect(payload.sourcePlanDigest).toBe(sha(JSON.stringify(plan)))
 expect(payload.producerSha256).toBe(sha(readFileSync(path.join(root,'apps/union-eyes/scripts/dr/owned-restore-drill.ts'))))
 const trust={candidate,operator,keyId,publicKeyPem:publicKey,environment:'qualification'}
 expect(probeRestoreDrill(envelope,trust).state).toBe('pass')
 expect(probeRestoreDrill(envelope,{...trust,candidate:'0'.repeat(40)}).state).toBe('unknown')
 return{receiptSha256:sha(receipt),candidate,operator,keyId,scope:payload.scope,archive:payload.archive,
  sourcePlanDigest:payload.sourcePlanDigest,measurement:payload.measurement,times:payload.times,
  admissionBeforeSha256:payload.admissionBeforeSha256,admissionAfterSha256:payload.admissionAfterSha256,
  schemas:payload.verification.map(value=>({schema:value.schema,tables:value.tables.length,allMatch:value.allMatch})),
  application:payload.application,cleanupVerified:payload.cleanupVerified,managedProductionRecovery:'NOT_ATTESTED'}
}
async function actualList(response:{status():number;json():Promise<unknown>}){
 expect(response.status()).toBe(200);const body=demoObject(await response.json());expect(body.success).toBe(true);return demoArray(body.data)
}

for(const locale of ['en-CA','fr-CA'] as const)test(`Demo10 actual operations, audited support consent and executed restore evidence (${locale})`,async({page},info)=>{
 const d=await prepareFrozenDemo(info),w=locale==='fr-CA'?operationsCopy.fr:operationsCopy.en
 const reviewer=await d.api(U.executivePrimary)
 // A real executive of another tenant. Changing only the selection cookie of the primary administrator is ignored by the server,
 // which keeps them in their own organization, so it cannot stand for a foreign caller.
 const foreign=await runtimeRequestAs(U.federationExecutive.userId,UE_TEST_ORGS.secondary.id)
 try{
  const restore=actualRestore(d.candidateSha)
  await openFrozenDemoPage(page,info,locale,'/dashboard/operations/controls')
  await expect(page.getByRole('heading',{name:w.title,exact:true})).toBeVisible()
  // Exercise the rendered control. The HTTP request, execution and actual
  // persisted inbox receipt are observed; no page/network port is mocked.
  const alertResponse=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/admin/alerts/executions/test'&&response.request().method()==='POST')
  await page.getByRole('button',{name:w.test,exact:true}).click()
  const response=await alertResponse,alert=await demoData(response),request=demoObject(response.request().postDataJSON())
  expect(alert).toMatchObject({channel:'in_app',persisted:1,outcome:'in_app_persisted',providerDelivery:'not_attempted',monitorEvaluation:'not_executed',serviceHealth:'not_assessed'})
  expect(demoArray(alert.receipts)).toHaveLength(1)
  const alertId=String(alert.id)
  expect(await demoData(await d.admin.get('/api/admin/alerts/executions/test?executionId='+encodeURIComponent(alertId)))).toEqual(alert)
  expect((await demoData(await d.admin.post('/api/admin/alerts/executions/test',{data:request}))).id).toBe(alertId)
  expect((await d.member.post('/api/admin/alerts/executions/test',{data:{clientRequestId:randomUUID(),channel:'in_app'}})).status()).toBe(403)
  expect([403,404]).toContain((await foreign.get('/api/admin/alerts/executions/test?executionId='+encodeURIComponent(alertId))).status())
  const execution=(await d.db.query("SELECT id::text,status,trigger_data,actions_executed FROM public.alert_executions WHERE id=$1",[alertId])).rows
  expect(execution).toHaveLength(1);expect(execution[0].status).toBe('success')
  expect(execution[0].trigger_data).toMatchObject({organizationId:d.organizationId,actorId:U.adminPrimary.userId,requestId:request.clientRequestId,signal:'controlled_test'})
  expect(execution[0].actions_executed).toMatchObject({channels:['in_app'],recipients:1})
  // Low severity explicitly cannot page an external channel.
  const incidentInput={clientRequestId:randomUUID(),kind:'operational',severity:'low',summary:'SYNTHETIC owned Demo10 recovery evidence '+d.runId}
  const created=await demoData(await d.admin.post('/api/admin/operations/incidents',{data:incidentInput}),201)
  const incident=demoObject(created.incident),incidentId=String(incident.id)
  expect(created.duplicate).toBe(false);expect(demoObject(created.onCall)).toMatchObject({attempted:false,delivered:false,reason:'below_on_call_threshold'})
  expect(demoObject((await demoData(await d.admin.post('/api/admin/operations/incidents',{data:incidentInput}),201)).incident).id).toBe(incidentId)
  let version=Number(incident.version)
  for(const action of ['contain','remediate','close']){
   // Only the current owner may act, so an independent closer is refused until the owner hands the incident over.
   if(action==='close'){
    expect((await reviewer.post('/api/admin/operations/incidents/'+incidentId,{data:{action,expectedVersion:version,evidence:'Not yet the owner of this incident'}})).status()).toBe(403)
    const handed=await demoData(await d.admin.post('/api/admin/operations/incidents/'+incidentId,{data:{action:'assign',expectedVersion:version,ownerUserId:U.executivePrimary.userId}}))
    expect(handed.status).toBe('remediated');expect(handed.version).toBe(++version)
   }
   const actor=action==='close'?reviewer:d.admin
   const changed=await demoData(await actor.post('/api/admin/operations/incidents/'+incidentId,{data:{action,expectedVersion:version,evidence:'Owned executed restore receipt sha256:'+restore.receiptSha256}}))
   expect(changed.status).toBe(action==='contain'?'contained':action==='remediate'?'remediated':'closed');expect(changed.version).toBe(++version)
  }
  const recorded=(await actualList(await d.admin.get('/api/admin/operations/incidents'))).filter(row=>row.id===incidentId)
  expect(recorded).toHaveLength(1);expect(recorded[0]).toMatchObject({organization_id:d.organizationId,status:'closed',version})
  const grant=await demoData(await d.admin.post('/api/admin/support-access',{data:{purpose:'operational_diagnostics',granteeUserId:U.platformOperator.userId,reason:'SYNTHETIC bounded Demo10 support consent '+d.runId,durationMinutes:5}}),201)
  const grantId=String(grant.id);expect(grant).toMatchObject({status:'requested',scope:'read',granteeUserId:U.platformOperator.userId})
  expect((await d.admin.post('/api/admin/support-access/'+grantId,{data:{action:'approve'}})).status()).toBe(403)
  const approved=await demoData(await reviewer.post('/api/admin/support-access/'+grantId,{data:{action:'approve',note:'Synthetic independent administrator consent; not platform authority'}}))
  expect(approved.status).toBe('approved')
  const stored=(await d.db.query('SELECT requested_by,decided_by,grantee_user_id,purpose,status,authority_protocol_version,expires_at>clock_timestamp() AS live FROM public.ue_support_access_grants WHERE organization_id=$1 AND id=$2',[d.organizationId,grantId])).rows
  expect(stored).toEqual([expect.objectContaining({requested_by:U.adminPrimary.userId,decided_by:U.executivePrimary.userId,grantee_user_id:U.platformOperator.userId,purpose:'operational_diagnostics',status:'approved',authority_protocol_version:1,live:true})])
  expect([403,404]).toContain((await foreign.post('/api/admin/support-access/'+grantId,{data:{action:'revoke'}})).status())
  expect((await demoData(await d.admin.post('/api/admin/support-access/'+grantId,{data:{action:'revoke'}}))).status).toBe('revoked')
  expect((await d.admin.post('/api/admin/support-access/'+grantId,{data:{action:'revoke'}})).status()).toBe(409)
  const retained=(await actualList(await d.admin.get('/api/admin/support-access'))).filter(row=>row.id===grantId)
  expect(retained).toHaveLength(1);expect(retained[0].status).toBe('revoked')
  const audit=(await d.db.query('SELECT action,user_id,resource_id::text FROM public.audit_logs WHERE organization_id=$1 AND resource_id::text=ANY($2::text[]) ORDER BY action',[d.organizationId,[alertId,incidentId,grantId]])).rows
  for(const action of ['observability.alert.emit','operations.incident.created','operations.incident.contain','operations.incident.remediate','operations.incident.assign','operations.incident.close','support_access.requested','support_access.approved','support_access.revoked'])expect(audit.filter(row=>row.action===action)).toHaveLength(1)
  await page.reload({waitUntil:'domcontentloaded'})
  await expect(page.getByText(incidentInput.summary,{exact:true})).toBeVisible()
  await checkFrozenDemoPage(page)
  await info.attach('Demo10-actual-operations-and-recovery.json',{body:JSON.stringify(d.receipt('Demo-10','actual organization administrator and distinct consent approver','Live database/auth/catalog probes; actual inbox/audit and incident readback; independent support consent and revocation; separately executed signed owned restore',{locale,restore,alert,execution,incident:recorded[0],support:retained[0],audit,httpOrDbReceipt:true,platformDiagnosticsAuthority:'NOT_CONFERRED_BY_ORGANIZATION_CONSENT',externalDelivery:'NOT_TESTED'}),null,2),contentType:'application/json'})
 }finally{await foreign.dispose();await d.close()}
})
