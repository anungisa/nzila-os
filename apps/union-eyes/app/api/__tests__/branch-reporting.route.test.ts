/** Transport/source separation: actual kernel publication proof is in the22-branch SQL fixture. */
import { beforeEach, expect, it, vi } from 'vitest'
import type { z } from 'zod'
const m=vi.hoisted(()=>({publish:vi.fn(),read:vi.fn(),exec:{},config:undefined as unknown}))
const ORG='11111111-1111-4111-8111-111111111111'
const cohort=Array.from({length:22},(_,i)=>`22222222-2222-4222-8222-${String(i+1).padStart(12,'0')}`)
vi.mock('@/lib/api/framework',()=>({withApi:(config:unknown,handler:(input:unknown)=>Promise<Response>)=>{m.config=config;return async(request:Request)=>handler({request,body:await request.json(),organizationId:ORG,userId:'canonical-recipient'})}}))
vi.mock('@/lib/audit/atomic-audit',()=>({persistAtomicAudit:vi.fn()}))
vi.mock('@/lib/governance/branch-reporting',()=>({publishBranchReport:m.publish,readNationalBranchReport:m.read}))
vi.mock('@/lib/governance/authority-route-support',()=>({GOVERNANCE_AUTHORITY_AUTH:{required:true,minRole:'member'},requireActor:(a:unknown)=>a,
 parseBody:(input:unknown,schema:z.ZodType)=>{const r=schema.safeParse(input);return r.success?{ok:true,data:r.data}:{ok:false,response:Response.json({success:false},{status:400})}},
 runAuthority:async(_actor:unknown,work:(exec:unknown)=>Promise<unknown>)=>Response.json({success:true,data:await work(m.exec)})}))
const {POST}=await import('../governance/branch-reporting/route')
const post=(body:unknown)=>POST(new Request('http://localhost/api/governance/branch-reporting',{method:'POST',body:JSON.stringify(body)}) as never)
beforeEach(()=>{vi.clearAllMocks();m.publish.mockResolvedValue({immutable:true});m.read.mockResolvedValue({branchCount:22})})
it('binds publication to canonical actor/org and offers no caller-supplied counts or source policy',async()=>{
 expect((await post({action:'publish'})).status).toBe(200)
 expect(m.config).toMatchObject({auth:{required:true,minRole:'member'},rlsOrgContext:false})
 expect(m.publish).toHaveBeenCalledWith(m.exec,{organizationId:ORG,userId:'canonical-recipient'},expect.any(Function))
})
it('routes only the fixed22-branch request through canonical national context',async()=>{
 expect((await post({action:'read_national',branchOrganizationIds:cohort})).status).toBe(200)
 expect(m.read).toHaveBeenCalledWith(m.exec,{organizationId:ORG,userId:'canonical-recipient'},{branchOrganizationIds:cohort},expect.any(Function))
})
it.each([
 {action:'publish',activeCount:200},
 {action:'publish',organizationId:ORG},
 {action:'read_national',branchOrganizationIds:cohort.slice(1)},
 {action:'read_national',branchOrganizationIds:[...cohort.slice(0,21),cohort[0]]},
 {action:'read_national',branchOrganizationIds:cohort,fields:['claim_id']},
 {action:'read_national',branchOrganizationIds:cohort,publicationMonth:'2026-01'},
 {action:'read_national',branchOrganizationIds:cohort,userId:'forged'},
])('refuses authority injection or alternative aggregate cuts %j',async body=>{
 expect((await post(body)).status).toBe(400);expect(m.publish).not.toHaveBeenCalled();expect(m.read).not.toHaveBeenCalled()
})
