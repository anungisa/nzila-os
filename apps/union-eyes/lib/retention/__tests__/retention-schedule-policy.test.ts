import { expect, it, vi } from 'vitest'
const history=vi.hoisted(()=>vi.fn())
vi.mock('@/lib/authority/store/governance-instruments',()=>({readInstrumentHistory:history}))
vi.mock('@/lib/authority/store/route-adapter',()=>({drizzleExecutor:(value:unknown)=>value}))
const { retentionPolicySchema, resolveRetention, readRetentionSchedule }=await import('../policy')
it('allows adopted periods for all inventoried classes without claiming a content-disposition adapter exists',async()=>{
  const content={schema:'ue.retention.v1',basis:'Institution adopted retention schedule',classes:{member_record:{retainDays:800},audit_log:{retainDays:1000},inbound_payload:{retainDays:200}}}
  expect(retentionPolicySchema.safeParse(content).success).toBe(true)
  history.mockResolvedValue({current:{id:'version',version:2,contentSha256:'a'.repeat(64),content}})
  const result=await readRetentionSchedule({}as never,'org')
  expect(result.classes).toContainEqual(expect.objectContaining({id:'member_record',retainDays:800,source:'adopted',primaryDispositionImplemented:false}))
  expect(result.classes).toContainEqual(expect.objectContaining({id:'document',retainDays:null,source:'adoption_required'}))
  expect(await resolveRetention({}as never,'org')).toEqual(expect.arrayContaining([expect.objectContaining({dataClass:'inbound_payload',retainDays:200})]))
})
it.each([{schema:'wrong',basis:'Institution schedule',classes:{}},{schema:'ue.retention.v1',basis:'Institution schedule',classes:{inbound_payload:{retainDays:1}}}])('never silently falls back to a shorter floor from malformed current adoption: %j',async content=>{
  history.mockResolvedValue({current:{id:'bad-current',version:4,content}})
  await expect(resolveRetention({}as never,'org')).rejects.toThrow('UE_RETENTION_CURRENT_POLICY_INVALID')
  await expect(readRetentionSchedule({}as never,'org')).rejects.toThrow('UE_RETENTION_CURRENT_POLICY_INVALID')
})
