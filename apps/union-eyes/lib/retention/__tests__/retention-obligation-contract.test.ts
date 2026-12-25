import {randomUUID} from 'node:crypto'
import {expect,it} from 'vitest'
import {DATA_CLASSES} from '../data-classes'
import {retentionObligationSchema} from '../retention-obligation-contract'
const reference=()=>({versionId:randomUUID(),contentSha256:'a'.repeat(64)})
const plan=()=>({schema:'ue.retention-obligation.v1',state:'active',organizationId:randomUUID(),obligationId:randomUUID(),retentionPolicy:reference(),informationInventory:reference(),catalogueSha256:'a'.repeat(64),purpose:'Governed preservation of the exact institutional source population',validFrom:'2020-01-01T00:00:00.000Z',expiresAt:'2099-01-01T00:00:00.000Z',classes:DATA_CLASSES.map(c=>({dataClass:c.id,retainDays:c.floorDays??1,decision:'retain',basis:'Independently determined continuing retention obligation',reviewAt:'2099-01-01T00:00:00.000Z'})),relations:[{relation:'audit_logs',shapeSha256:'a'.repeat(64),dataClass:'audit_log',retentionBasis:'Immutable canonical evidentiary audit chain'}],noticeIds:[] as string[]})
it('requires all eight accountable class decisions with current review windows',()=>{
 expect(retentionObligationSchema.safeParse(plan()).success).toBe(true)
 const missing=plan();missing.classes.pop();expect(retentionObligationSchema.safeParse(missing).success).toBe(false)
 const stale=plan();stale.classes[0].reviewAt=stale.validFrom;expect(retentionObligationSchema.safeParse(stale).success).toBe(false)
 const window=plan();window.expiresAt=window.validFrom;expect(retentionObligationSchema.safeParse(window).success).toBe(false)
})
it('refuses blanket destruction or reclassification of protected audit and financial populations',()=>{
 for(const dataClass of ['audit_log','financial_record','member_record','case_file','document']){
  const value=plan();value.classes.find(c=>c.dataClass===dataClass)!.decision='expire_verified_notice_payloads';expect(retentionObligationSchema.safeParse(value).success).toBe(false)
 }
 const value=plan();value.relations[0].dataClass='communication';expect(retentionObligationSchema.safeParse(value).success).toBe(false)
 expect(retentionObligationSchema.safeParse({...plan(),classes:plan().classes.map(c=>({...c,decision:'delete'}))}).success).toBe(false)
})
it('binds the only executable adapter to distinct exact verified notice identities and a communication decision',()=>{
 const value=plan();value.noticeIds=[randomUUID()];expect(retentionObligationSchema.safeParse(value).success).toBe(false)
 value.classes.find(c=>c.dataClass==='communication')!.decision='expire_verified_notice_payloads';expect(retentionObligationSchema.safeParse(value).success).toBe(true)
 value.noticeIds.push(value.noticeIds[0]);expect(retentionObligationSchema.safeParse(value).success).toBe(false)
})
it('retains qualified auth metadata explicitly and preserves the protected membership class',()=>{
 const value=plan()
 value.relations.push({relation:'user_management.organization_users',shapeSha256:'b'.repeat(64),dataClass:'member_record',retentionBasis:'Continuing protected canonical institution membership metadata'})
 expect(retentionObligationSchema.safeParse(value).success).toBe(true)
 value.relations[1].dataClass='communication'
 expect(retentionObligationSchema.safeParse(value).success).toBe(false)
 value.relations[1].relation='user_management.organization_users.extra'
 expect(retentionObligationSchema.safeParse(value).success).toBe(false)
})
