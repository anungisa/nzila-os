import {expect,it} from 'vitest'
import {spawnSync} from 'node:child_process'
import {chmodSync,existsSync,mkdtempSync,rmSync,unlinkSync,writeFileSync} from 'node:fs'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {admitNarProviderQualificationPlan,requireCompleteNarProviderQualification,NAR_PROVIDER_SCENARIO_CONTRACTS,REQUIRED_NAR_PROVIDER_SCENARIOS} from '../../../../../tooling/scripts/nar-provider-qualification-contract.mjs'
const now=Date.parse('2026-12-16T12:00:00.000Z'),org='11111111-1111-4111-8111-111111111111'
const plan=()=>({contract:'ue.nar.provider-recovery-qualification.v1',candidate:'a'.repeat(40),authorizationReference:'owner:synthetic',expiresAt:'2026-12-16T13:00:00.000Z',account:'ownedfixture',container:'ue-nar-qualification-owned',fixtureOrganizationId:org,acceptsNonDisposableImmutableObjects:true,retentionYears:7,maxNewObjects:1,cases:[{id:'create_locked',mode:'create_only',expected:'verified',envelope:{record:{organizationId:org,decisionType:'nar.provider.qualification',resourceType:'qualification'}}}]})
it('admits only a bounded owner-scoped synthetic qualification plan without granting execution',()=>{expect(admitNarProviderQualificationPlan(plan(),now)).toEqual(plan())})
it.each([['container','audit-records'],['account','https://foreign.invalid'],['expiresAt','2026-12-16T12:00:00.000Z'],['expiresAt','2026-12-18T12:00:00.000Z'],['maxNewObjects',0],['acceptsNonDisposableImmutableObjects',false],['candidate','HEAD'],['providerCredentials','protected']])('refuses unsafe or unbounded %s', (field,value)=>{expect(()=>admitNarProviderQualificationPlan({...plan(),[field]:value},now)).toThrow()})
it('refuses real business envelope scope and duplicate scenarios before loading provider modules',()=>{
 const p=plan();p.cases[0].envelope.record.resourceType='claim';expect(()=>admitNarProviderQualificationPlan(p,now)).toThrow('SYNTHETIC_OWNED_RECORD_REQUIRED')
 const duplicate=plan();duplicate.cases.push(duplicate.cases[0]);expect(()=>admitNarProviderQualificationPlan(duplicate,now)).toThrow()
})
it('requires distinct bounded native decisions/databases and includes native objects in the same owner budget',()=>{
 const native={contract:'ue.nar.native-settlement-qualification.v1',canonicalDatabaseName:'ue_nar_qualification_canonical',platformDatabaseName:'ue_nar_qualification_platform',fixtureOrganizationId:org,maxNewObjects:2,cases:[
  {id:'ledger_failure_orphan',decisionId:org,envelope:{},lease:{decisionId:org,leaseId:org}},
  {id:'same_decision_concurrency',decisionId:'22222222-2222-4222-8222-222222222222',envelope:{},lease:{decisionId:'22222222-2222-4222-8222-222222222222',leaseId:org}},
 ]}
 const full={...plan(),maxNewObjects:3,nativeSettlement:native};expect(admitNarProviderQualificationPlan(full,now).nativeSettlement).toEqual(native)
 expect(()=>admitNarProviderQualificationPlan({...full,maxNewObjects:2},now)).toThrow('OWNER_OBJECT_BUDGET_EXCEEDED')
 expect(()=>admitNarProviderQualificationPlan({...full,nativeSettlement:{...native,platformDatabaseName:native.canonicalDatabaseName}},now)).toThrow()
 expect(()=>admitNarProviderQualificationPlan({...full,nativeSettlement:{...native,fixtureOrganizationId:'33333333-3333-4333-8333-333333333333'}},now)).toThrow('NATIVE_FIXTURE_SCOPE_REQUIRED')
 expect(()=>admitNarProviderQualificationPlan({...full,nativeSettlement:{...native,maxNewObjects:3}},now)).toThrow()
})

function fullPlan(){
 const ids=[org,'22222222-2222-4222-8222-222222222222']
 return admitNarProviderQualificationPlan({...plan(),maxNewObjects:6,cases:REQUIRED_NAR_PROVIDER_SCENARIOS.map(id=>({id,...NAR_PROVIDER_SCENARIO_CONTRACTS[id],envelope:plan().cases[0].envelope})),nativeSettlement:{contract:'ue.nar.native-settlement-qualification.v1',canonicalDatabaseName:'ue_nar_qualification_canonical',platformDatabaseName:'ue_nar_qualification_platform',fixtureOrganizationId:org,maxNewObjects:2,cases:ids.map((decisionId,i)=>({id:i?'same_decision_concurrency':'ledger_failure_orphan',decisionId,envelope:{},lease:{decisionId,leaseId:org}}))}},now)
}
it('requires fixed mode, status and redacted observation for the complete nine-scenario gate',()=>{
 const p=fullPlan();expect(requireCompleteNarProviderQualification(p)).toEqual(p)
 const relabelled={...p,cases:p.cases.map(c=>({...c,mode:'read_only' as const,expected:'verified' as const,expectedReason:null}))}
 expect(()=>requireCompleteNarProviderQualification(relabelled)).toThrow('FIXED_PROVIDER_SCENARIO_OBSERVATION_REQUIRED')
 expect(()=>requireCompleteNarProviderQualification({...p,cases:p.cases.slice(1)})).toThrow('COMPLETE_PROVIDER_AND_NATIVE_SCENARIOS_REQUIRED')
 expect(()=>requireCompleteNarProviderQualification({...p,nativeSettlement:undefined})).toThrow('COMPLETE_PROVIDER_AND_NATIVE_SCENARIOS_REQUIRED')
})
it.each(REQUIRED_NAR_PROVIDER_SCENARIOS)('refuses weakened mode, outcome or reason for full-gate %s',id=>{
 const p=fullPlan(),c=p.cases.find(c=>c.id===id)!
 for(const patch of [{mode:c.mode==='read_only'?'create_only' as const:'read_only' as const},{expected:c.expected==='verified'?'unavailable' as const:'verified' as const},{expectedReason:undefined},{expectedReason:c.expectedReason===null?'PROVIDER_OBJECT_READ_UNAVAILABLE':null}]){
  expect(()=>requireCompleteNarProviderQualification({...p,cases:p.cases.map(entry=>entry.id===id?{...entry,...patch}:entry)})).toThrow('FIXED_PROVIDER_SCENARIO_OBSERVATION_REQUIRED')
 }
})
it.each([1,6,8,100])('refuses full native retention policy %s before execution admission',retentionYears=>{
 const p=admitNarProviderQualificationPlan({...fullPlan(),retentionYears},now)
 expect(()=>requireCompleteNarProviderQualification(p)).toThrow('EXACT_OWNER_PROVIDER_POLICY_REQUIRED')
})
it.each([1,100])('retains explicit provider-only component retention %s without granting the full gate',retentionYears=>{
 expect(admitNarProviderQualificationPlan({...plan(),retentionYears},now).retentionYears).toBe(retentionYears)
})
it('rejects a wrong full retention policy before Git admission, receipt creation or any provider loading',()=>{
 const directory=mkdtempSync(path.join(tmpdir(),'ue-nar-policy-admission-'))
 const root=fileURLToPath(new URL('../../../../../',import.meta.url)),marker=path.join(directory,'git-called'),input=path.join(directory,'plan.json'),output=path.join(directory,'receipt.jsonl')
 try{
  const git=path.join(directory,'git')
  writeFileSync(git,'#!/bin/sh\nprintf called > "$UE_PROVIDER_TEST_GIT_MARKER"\nexit 19\n');chmodSync(git,0o700)
  const invoke=(retentionYears:number)=>{
   writeFileSync(input,JSON.stringify({...fullPlan(),retentionYears,expiresAt:new Date(Date.now()+60_000).toISOString()}),{mode:0o600})
   return spawnSync(process.execPath,['--import','tsx',path.join(root,'tooling/scripts/qualify-nar-provider-recovery.mts'),'--input',input,'--output',output,'--execute'],{
    cwd:root,encoding:'utf8',timeout:15_000,env:{...process.env,NODE_ENV:'test',PATH:directory+path.delimiter+process.env.PATH,UE_PROVIDER_TEST_GIT_MARKER:marker,TSX_TSCONFIG_PATH:path.join(root,'apps/union-eyes/tsconfig.json')},
   })
  }
  // A valid full policy reaches the deliberately refusing Git boundary. It
  // cannot reach provider construction, regardless of the surrounding host.
  expect(invoke(7).status).toBe(2);expect(existsSync(marker)).toBe(true);expect(existsSync(output)).toBe(false);unlinkSync(marker)
  expect(invoke(1).status).toBe(2);expect(existsSync(marker)).toBe(false);expect(existsSync(output)).toBe(false)
 }finally{rmSync(directory,{recursive:true})}
})
