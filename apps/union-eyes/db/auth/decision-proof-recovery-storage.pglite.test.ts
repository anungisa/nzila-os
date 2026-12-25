/** Source-created component catalogues, not native/current constructor admission. */
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { compileProofRecoveryStorageSql, proofRecoveryStorageViolations, PROOF_RECOVERY_STORAGE_CATALOG_QUERY, PROOF_RECOVERY_TABLES } from './decision-proof-recovery-storage'
import { decisionProofObligationStorageViolations, DECISION_PROOF_OBLIGATION_CATALOG_QUERY } from './decision-proof-obligation-storage'
import { registeredSecurityCompanions } from './security-companions'
import type { SecurityCompanionInspectionContext } from './security-companions'
import type { CurrentPolicyDescriptor } from '../../../../tooling/scripts/lib/union-eyes-current-security-contract'
import { AUTHORITY_PHYSICAL_GUARDS } from './authority-physical-guards'
import { CASE_DECISION_JSON_CATALOG_QUERY, caseDecisionJsonViolations } from './case-decision-json-source'
import { PROOF_RECOVERY_GUARDS, PROOF_ORIGINAL_ATTEMPT_HISTORY_GUARD } from './decision-proof-recovery-guards'
import { physicalGuardViolations } from './physical-guard-catalog'

vi.mock('@nzila/db/platform',()=>({platformDb:{}}))
const { recoveryFixture } = await import('../../lib/audit/__tests__/decision-proof-recovery-testkit')
type Fixture=Awaited<ReturnType<typeof recoveryFixture>>
let source:Fixture,forward:Fixture,sourceRows:Record<string,unknown>[],forwardRows:Record<string,unknown>[],context:SecurityCompanionInspectionContext
beforeAll(async()=>{
  vi.stubEnv('UE_CANONICAL_BOOTSTRAP_V2','1')
  source=await recoveryFixture(async db=>{await db.exec(compileProofRecoveryStorageSql())})
  forward=await recoveryFixture(async()=>{throw Error('forward increment must own installation')},{forwardRecovery:true})
  sourceRows=await source.k.asAdmin(async()=>(await source.db.query(PROOF_RECOVERY_STORAGE_CATALOG_QUERY)).rows)
  forwardRows=await forward.k.asAdmin(async()=>(await forward.db.query(PROOF_RECOVERY_STORAGE_CATALOG_QUERY)).rows)
  const policies=sourceRows.flatMap(row=>row.policies as CurrentPolicyDescriptor[])
  context={functions:[],requiredPhysicalTriggers:[],policies}
},120000)
afterAll(async()=>{await source?.db.close();await forward?.db.close();vi.unstubAllEnvs()})

it('installs the forward increment with the same exact bounded ACLs, redacted invoker view and independently source-created policies',()=>{
  expect(proofRecoveryStorageViolations(sourceRows,context)).toEqual([])
  expect(proofRecoveryStorageViolations(forwardRows,context)).toEqual([])
  expect(forwardRows).toEqual(sourceRows)
})
it('extends original metadata admission only when the complete new family is declared',async()=>{
  const names=['ue_decision_proof_obligations',...PROOF_RECOVERY_TABLES].map(name=>({name}))
  const old=registeredSecurityCompanions([{name:'ue_decision_proof_obligations'}]).find(row=>row.id==='decision-proof-obligations')!
  const current=registeredSecurityCompanions(names).find(row=>row.id==='decision-proof-obligations')!
  const rows=await forward.k.asAdmin(async()=>(await forward.db.query(DECISION_PROOF_OBLIGATION_CATALOG_QUERY)).rows)
  expect(decisionProofObligationStorageViolations(rows,true)).toEqual([])
  expect(old.inspect(rows)).not.toEqual([])
  expect(current.inspect(rows)).toEqual([])
  expect(registeredSecurityCompanions(names).filter(row=>row.id.startsWith('proof-recovery')).map(row=>row.id)).toEqual(['proof-recovery-storage'])
})
it.each(['table_acl','column_acl'])('refuses additional privilege, wrong grantor or grant option in %s',key=>{
  for(const entry of key==='table_acl'
    ? [['PUBLIC','SELECT','ue_v2_owner','false'],['union_eyes_runtime','UPDATE','ue_v2_owner','false']]
    : [['actor_id','union_eyes_runtime','UPDATE','ue_v2_owner','false'],['actor_id','union_eyes_runtime','SELECT','union_eyes_runtime','false'],['actor_id','union_eyes_runtime','SELECT','ue_v2_owner','true']]) {
    const rows=structuredClone(forwardRows);(rows.find(row=>row.relname==='ue_decision_proof_recovery_requests')![key] as unknown[]).push(entry)
    expect(proofRecoveryStorageViolations(rows,context).length).toBeGreaterThan(0)
  }
})
it('refuses view authority expansion, altered selection, missing policies and unfenced source context',()=>{
  for(const replacement of [{reloptions:['security_barrier=true']},{definition:String(sourceRows.find(row=>row.relkind==='v')!.definition).replace('DESC','ASC')},{owner:'union_eyes_runtime'}]) {
    const rows=structuredClone(forwardRows);Object.assign(rows.find(row=>row.relkind==='v')!,replacement)
    expect(proofRecoveryStorageViolations(rows,context).length).toBeGreaterThan(0)
  }
  const rows=structuredClone(forwardRows);(rows.find(row=>row.relkind==='r')!.policies as unknown[]).pop()
  expect(proofRecoveryStorageViolations(rows,context).length).toBeGreaterThan(0)
  expect(proofRecoveryStorageViolations(forwardRows).length).toBeGreaterThan(0)
})
it('installs the source-owned nondelegable actions and proof-specific recusals in the forward path',async()=>{
  for(const name of ['ue_authority_recusal_resource_chk','ue_authority_deleg_nondelegable_chk']) {
    const expected=AUTHORITY_PHYSICAL_GUARDS.constraints.find(row=>row.name===name)!
    const rows=await forward.k.asAdmin(async()=>(await forward.db.query<{definition:string}>(`SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conname=$1`,[name])).rows)
    expect(rows).toHaveLength(1)
    expect(rows[0].definition.replace(/\s+/g,' ')).toBe(expected.definition)
  }
  const sql=readFileSync(new URL('../migrations-platform/0133_decision_proof_recovery.sql',import.meta.url),'utf8')
  expect(sql).not.toMatch(/GRANT\s+(?:INSERT|UPDATE|DELETE)[^;]+ue_authority_[^;]+union_eyes_system/i)
})
it('accounts for the exact additional reader on shared pure JSON functions without accepting a public signing-support path',async()=>{
  const rows=()=>forward.k.asAdmin(async()=>(await forward.db.query(CASE_DECISION_JSON_CATALOG_QUERY)).rows)
  expect(await caseDecisionJsonViolations(await rows(),true)).toEqual([])
  expect((await caseDecisionJsonViolations(await rows(),false)).length).toBeGreaterThan(0)
  await forward.k.asAdmin(()=>forward.db.exec('GRANT EXECUTE ON FUNCTION public.ue_case_decision_compact_json_v1(jsonb) TO PUBLIC'))
  try { expect((await caseDecisionJsonViolations(await rows(),true)).length).toBeGreaterThan(0) }
  finally { await forward.k.asAdmin(()=>forward.db.exec('REVOKE EXECUTE ON FUNCTION public.ue_case_decision_compact_json_v1(jsonb) FROM PUBLIC')) }
})
it('matches the literal forward/source guard bodies, owner, invoker attributes and exclusive trigger family, refusing a definer substitution',async()=>{
  for(const fixture of [source,forward]) for(const contract of [PROOF_RECOVERY_GUARDS,PROOF_ORIGINAL_ATTEMPT_HISTORY_GUARD]) {
    const violations=await fixture.k.asAdmin(()=>physicalGuardViolations(contract,async sql=>(await fixture.db.query(sql)).rows))
    expect(violations).toEqual([])
  }
  await forward.k.asAdmin(()=>forward.db.exec('ALTER FUNCTION public.ue_proof_recovery_attempt_guard() SECURITY DEFINER'))
  try {
    const violations=await forward.k.asAdmin(()=>physicalGuardViolations(PROOF_RECOVERY_GUARDS,async sql=>(await forward.db.query(sql)).rows))
    expect(violations.length).toBeGreaterThan(0)
  } finally { await forward.k.asAdmin(()=>forward.db.exec('ALTER FUNCTION public.ue_proof_recovery_attempt_guard() SECURITY INVOKER')) }
})
it('refuses speculative rollback and retains every admitted request instead of deleting evidence or guessing shared ACL history',async()=>{
  const sql=readFileSync(new URL('../migrations-platform/0133_decision_proof_recovery.rollback.sql',import.meta.url),'utf8')
  const run=()=>forward.k.asAdmin(()=>forward.db.exec(sql))
  await expect(run()).rejects.toThrow('UE_PROOF_RECOVERY_ROLLBACK_REQUIRES_FROZEN_PREDECESSOR_COMPENSATION')
  const {proposeProofRecovery}=await import('../../lib/audit/decision-proof-recovery')
  const requested=await forward.k.as(forward.actor.userId)(tx=>proposeProofRecovery(tx,forward.k.deps,forward.actor,forward.envelope.decisionId,forward.input()))
  await expect(run()).rejects.toThrow('UE_PROOF_RECOVERY_ROLLBACK_REFUSES_RETAINED_HISTORY')
  expect(await forward.k.asAdmin(async()=>(await forward.db.query('SELECT id FROM ue_decision_proof_recovery_requests')).rows)).toEqual([{id:requested.requestId}])
})
