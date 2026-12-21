/** Canonical transport only; actual approval/acceptance/source enforcement is proved in SQL. */
import { beforeEach, expect, it, vi } from 'vitest'
import type { z } from 'zod'
const m=vi.hoisted(()=>({propose:vi.fn(),accept:vi.fn(),read:vi.fn(),exec:{},config:undefined as unknown}))
const ORG='11111111-1111-4111-8111-111111111111',ID='22222222-2222-4222-8222-222222222222'
vi.mock('@/lib/api/framework',()=>({withApi:(config:unknown,handler:(input:unknown)=>Promise<Response>)=>{m.config=config;return async(request:Request)=>handler({request,body:request.method==='GET'?undefined:await request.json(),organizationId:ORG,userId:'canonical-member'})}}))
vi.mock('@/lib/audit/atomic-audit',()=>({persistAtomicAudit:vi.fn()}))
vi.mock('@/lib/authority/store/route-adapter',()=>({kernelDeps:{canonical:true}}))
vi.mock('@/lib/authority/store/private-author-transition',async importOriginal=>({...await importOriginal<Record<string,unknown>>(),proposePrivateAuthorTransition:m.propose,acceptPrivateAuthorTransition:m.accept,readPrivateAuthorTransition:m.read}))
vi.mock('@/lib/governance/authority-route-support',()=>({GOVERNANCE_AUTHORITY_AUTH:{required:true,minRole:'member'},requireActor:(actor:unknown)=>actor,
 parseBody:(value:unknown,schema:z.ZodType)=>{const parsed=schema.safeParse(value);return parsed.success?{ok:true,data:parsed.data}:{ok:false,response:Response.json({success:false},{status:400})}},
 runAuthority:async(_actor:unknown,work:(exec:unknown)=>Promise<unknown>)=>Response.json({success:true,data:await work(m.exec)})}))
const {GET,POST}=await import('../governance/private-author-transitions/route')
const post=(body:unknown)=>POST(new Request('http://localhost/api/governance/private-author-transitions',{method:'POST',body:JSON.stringify(body)}) as never)
const proposal={action:'propose',instrumentKey:'privacy-notification.'+ID,predecessorVersionId:ID,predecessorContentSha256:'a'.repeat(64),newAuthorId:'incoming',namedApproverIds:['reviewer-a','reviewer-b'],purpose:'Explicit documentary author handover',windowHours:24,includeVisibleHistory:false}
beforeEach(()=>{vi.clearAllMocks();m.propose.mockResolvedValue({versionId:ID});m.accept.mockResolvedValue({acceptanceVersionId:ID});m.read.mockResolvedValue({current:null,pending:[],acceptance:null,grantsAuthority:false})})
it('uses canonical identity and existing member gate for the exact proposal',async()=>{
 expect((await post(proposal)).status).toBe(200)
 expect(m.config).toMatchObject({auth:{required:true,minRole:'member'},rlsOrgContext:false})
 expect(m.propose).toHaveBeenCalledWith(m.exec,{canonical:true},{organizationId:ORG,userId:'canonical-member'},proposal,expect.any(Function))
})
it.each([{...proposal,organizationId:ID},{...proposal,userId:'forged'},{...proposal,namedApproverIds:['one']},{...proposal,windowHours:25},{...proposal,disclosure:'all_history'}])('rejects injected scope and unbounded handover %j',async body=>{
 expect((await post(body)).status).toBe(400);expect(m.propose).not.toHaveBeenCalled()
})
it('routes personal acceptance and separate readback through canonical context',async()=>{
 const input={action:'accept',instrumentKey:proposal.instrumentKey,transitionVersionId:ID,transitionContentSha256:'a'.repeat(64)}
 expect((await post(input)).status).toBe(200)
 expect(m.accept).toHaveBeenCalledWith(m.exec,{canonical:true},{organizationId:ORG,userId:'canonical-member'},input,expect.any(Function))
 expect((await GET(new Request('http://localhost/?instrumentKey='+proposal.instrumentKey) as never)).status).toBe(200)
 expect(m.read).toHaveBeenCalledWith(m.exec,{organizationId:ORG,userId:'canonical-member'},proposal.instrumentKey)
 expect((await GET(new Request('http://localhost/?instrumentKey='+proposal.instrumentKey+'&organizationId='+ID) as never)).status).toBe(400)
})
