/** Canonical transport ports only; store lifecycle has separate actual-kernel SQL tests. */
import { expect, it, vi, beforeEach } from 'vitest'
import type { z } from 'zod'
const m = vi.hoisted(() => ({ config: undefined as unknown, request: vi.fn(), issue: vi.fn(), revoke: vi.fn(), transition:vi.fn(), closeReview:vi.fn(), readClosure:vi.fn(), audit:vi.fn(), exec: {} }))
const ORG = '11111111-1111-4111-8111-111111111111', VERSION = '22222222-2222-4222-8222-222222222222'
vi.mock('@/lib/api/framework', () => ({ withApi: (config: unknown, handler: (input: unknown) => Promise<Response>) => {
  m.config = config
  return async (request: Request) => handler({ request, body: request.method==='GET'?undefined:await request.json(), organizationId: ORG, userId: 'canonical-member' })
} }))
vi.mock('@/lib/audit/atomic-audit',()=>({persistAtomicAudit:m.audit}))
vi.mock('@/lib/authority/store/institutional-restoration',()=>({recordInterventionTransition:m.transition,closeInterventionReview:m.closeReview,readInterventionReviewClosure:m.readClosure}))
vi.mock('@/lib/governance/intervention-evidence', () => ({ verifyInterventionEvidenceIn: async () => ({ marker: 'controlled-source-proof' }) }))
vi.mock('@/lib/authority/store/route-adapter', () => ({ kernelDeps: { marker: 'canonical-kernel' } }))
vi.mock('@/lib/authority/store/institutional-intervention', () => ({
  requestTargetInterventionMandate: m.request, issueTargetInterventionMandate: m.issue, revokeTargetInterventionMandate: m.revoke,
}))
vi.mock('@/lib/governance/authority-route-support', () => ({
  GOVERNANCE_AUTHORITY_AUTH: { required: true, minRole: 'member' }, requireActor: (actor: unknown) => actor,
  parseBody: (value: unknown, schema: z.ZodType) => {
    const parsed = schema.safeParse(value)
    return parsed.success ? { ok: true, data: parsed.data } : { ok: false, response: Response.json({ success: false }, { status: 400 }) }
  },
  runAuthority: async (_actor: unknown, work: (exec: unknown) => Promise<unknown>) => Response.json({ success: true, data: await work(m.exec) }),
}))
const { GET, POST } = await import('../governance/institutional-interventions/route')
const body = { action: 'request', policyVersionId: VERSION, policyContentSha256: 'a'.repeat(64), namedApproverIds: ['independent-member'] }
const post = (value: unknown) => POST(new Request('http://localhost/api/governance/institutional-interventions', { method: 'POST', body: JSON.stringify(value), headers: { 'content-type': 'application/json' } }) as never)
beforeEach(() => { vi.clearAllMocks(); m.request.mockResolvedValue({ mandateId: VERSION, approvalRequestId: VERSION }); m.issue.mockResolvedValue({ mandateId: VERSION }) })
it('uses the canonical organization/actor and existing member admission plus transaction kernel', async () => {
  expect((await post(body)).status).toBe(200)
  expect(m.config).toMatchObject({ auth: { required: true, minRole: 'member' }, rlsOrgContext: false })
  expect(m.request).toHaveBeenCalledWith(m.exec, { marker: 'canonical-kernel' }, { ...body, organizationId: ORG, actorUserId: 'canonical-member', evidenceProof: { marker: 'controlled-source-proof' } })
})
it.each([{ ...body, organizationId: VERSION }, { ...body, actorUserId: 'forged' }, { ...body, action: 'activate_parent_authority' }])('refuses caller scope overrides and unsupported action %j', async input => {
  expect((await post(input)).status).toBe(400); expect(m.request).not.toHaveBeenCalled(); expect(m.issue).not.toHaveBeenCalled()
})
it('routes issue and revocation only through their kernel store lifecycle', async () => {
  expect((await post({ action: 'issue', policyVersionId: VERSION, policyContentSha256: 'a'.repeat(64), approvalRequestId: VERSION })).status).toBe(200)
  expect(m.issue).toHaveBeenCalledOnce()
  expect((await post({ action: 'revoke', mandateId: VERSION })).status).toBe(200)
  expect(m.revoke).toHaveBeenCalledWith(m.exec, { marker: 'canonical-kernel' }, { action: 'revoke', mandateId: VERSION, organizationId: ORG, actorUserId: 'canonical-member' })
})

it('binds restoration recording to the canonical actor, tenant, exact adopted plan and atomic audit',async()=>{
  m.transition.mockResolvedValue({receiptId:VERSION,receiptKey:`institutional-restoration-receipt.${VERSION}`,grantsAuthority:false})
  const input={action:'record_transition',transitionVersionId:VERSION,transitionContentSha256:'a'.repeat(64)}
  expect((await post(input)).status).toBe(200)
  expect(m.transition).toHaveBeenCalledWith(m.exec,{marker:'canonical-kernel'},{...input,organizationId:ORG,actorUserId:'canonical-member'},expect.any(Function))
  expect((await post({...input,actorUserId:'forged'})).status).toBe(400)
  expect((await post({...input,acceptedOffices:true})).status).toBe(400)
})

it('closes and independently reads a review using canonical identity and rejects forged scope or short evidence',async()=>{
  const result={reviewId:VERSION,status:'closed',closedAt:'2026-12-17T01:00:00.000Z'}
  m.closeReview.mockResolvedValue(result);m.readClosure.mockResolvedValue(result)
  const input={action:'close_review',reviewId:VERSION,evidence:'Synthetic independent review closure evidence'}
  expect((await post(input)).status).toBe(200)
  expect(m.closeReview).toHaveBeenCalledWith(m.exec,{marker:'canonical-kernel'},{...input,organizationId:ORG,actorUserId:'canonical-member'})
  const response=await GET(new Request(`http://localhost/api/governance/institutional-interventions?reviewId=${VERSION}`) as never)
  expect(await response.json()).toMatchObject({data:result})
  expect(m.readClosure).toHaveBeenCalledWith(m.exec,{marker:'canonical-kernel'},{organizationId:ORG,actorUserId:'canonical-member',reviewId:VERSION})
  expect((await post({...input,organizationId:VERSION})).status).toBe(400)
  expect((await post({...input,evidence:'short'})).status).toBe(400)
  expect((await GET(new Request(`http://localhost/api/governance/institutional-interventions?reviewId=${VERSION}&organizationId=${VERSION}`) as never)).status).toBe(400)
})
