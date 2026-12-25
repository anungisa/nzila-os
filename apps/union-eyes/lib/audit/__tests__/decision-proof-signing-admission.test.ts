import { beforeEach, expect, it, vi } from 'vitest'
import { getDecisionType } from '@nzila/decision-core'
import { PgDialect } from 'drizzle-orm/pg-core'
const m = vi.hoisted(() => ({ execute: vi.fn(), active: vi.fn(), transaction: vi.fn() }))
vi.mock('@/db/system-context-storage', () => ({ getActiveSystemDb: m.active }))
vi.mock('@/lib/db/system-transaction-scope', () => ({ withSystemContext: m.transaction }))
import { authorizePlatformDecision } from '../platform-decision-obligation'
import { assertDecisionProofSigningAdmission as admit } from '../decision-proof-signing-admission'
const organizationId = '11111111-1111-4111-8111-111111111111'
const claimId = '22222222-2222-4222-8222-222222222222'
const leaseId = '33333333-3333-4333-8333-333333333333'
function fixture() {
 const envelope = authorizePlatformDecision('union.case.escalated', claimId, {
  organizationId, resourceId: claimId, actionType: 'case:escalate',
  actor: { id: 'member-1', type: 'user', authorityScope: ['case:escalate'] }, authorityScope: ['case:escalate'],
  input: { caseId: claimId, reason: 'escalated_to_grievance' },
  policy: { id: 'labour.case.escalation', version: '1.0.0', domain: 'labour' },
 }, { operation: 'POST /api/cases/[caseId]/escalate' })
 const row = { organizationId, claimId, operation: 'escalation', actorId: 'member-1', envelope, digest: envelope.envelopeDigest }
 const lease = { decisionId: envelope.decisionId, leaseId }
 const context = { decisionType: envelope.decisionType, actionType: envelope.actionType, entry: getDecisionType(envelope.decisionType)! }
 return { envelope, row, lease, context }
}
beforeEach(() => {
 vi.clearAllMocks()
 m.active.mockReturnValue(undefined)
 m.transaction.mockImplementation(async fn => fn({ execute: m.execute }))
})
it('reloads exact immutable producer binding under a DB-current committed lease', async () => {
 const f = fixture(); m.execute.mockResolvedValue({ rows: [f.row] })
 await expect(admit(f.lease, f.envelope.decision, f.context)).resolves.toBeUndefined()
 const query = new PgDialect().sqlToQuery(m.execute.mock.calls[0][0])
 expect(query.sql).toContain("status = 'processing' AND lease_expires_at > statement_timestamp()")
 expect(query.sql).toContain('public.ue_decision_proof_obligations')
 expect(query.params).toEqual([f.lease.decisionId, leaseId])
})
it.each([undefined, {}, { decisionId: 'forged', leaseId }, { decisionId: organizationId, leaseId }])('refuses caller admission %j without any worker read', async lease => {
 const f=fixture()
 await expect(admit(lease as typeof f.lease, f.envelope.decision, f.context)).rejects.toThrow('UE_DECISION_PROOF_SIGNING_LEASE_REQUIRED')
 expect(m.execute).not.toHaveBeenCalled()
})
it('refuses ambient uncommitted worker context', async () => {
 const f=fixture(); m.active.mockReturnValue({})
 await expect(admit(f.lease, f.envelope.decision, f.context)).rejects.toThrow('REQUIRES_COMMITTED_LEASE')
 expect(m.transaction).not.toHaveBeenCalled()
})
it.each([{ rows: [] }, { rows: [{}, {}] }])('refuses absent, expired, superseded or ambiguous lease result %j', async rows => {
 const f=fixture(); m.execute.mockResolvedValue(rows)
 await expect(admit(f.lease, f.envelope.decision, f.context)).rejects.toThrow('LEASE_NOT_CURRENT')
})
it.each(['organizationId', 'claimId', 'operation', 'actorId', 'digest'] as const)('refuses altered durable %s binding', async field => {
 const f=fixture(); m.execute.mockResolvedValue([{ ...f.row, [field]: 'foreign' }])
 await expect(admit(f.lease, f.envelope.decision, f.context)).rejects.toThrow('BINDING_INVALID')
})
it('does not accept self-consistent caller history in place of the actual immutable row', async () => {
 const f=fixture(); const other=fixture(); other.envelope.decision.input.reason='manufactured'
 m.execute.mockResolvedValue([f.row])
 await expect(admit(f.lease, other.envelope.decision, f.context)).rejects.toThrow('BINDING_INVALID')
})
it.each(['decisionType','actionType','entry'] as const)('refuses altered signing context %s', async field => {
 const f=fixture(); m.execute.mockResolvedValue([f.row])
 await expect(admit(f.lease, f.envelope.decision, { ...f.context, [field]: field==='entry' ? {} : 'foreign' })).rejects.toThrow('BINDING_INVALID')
})
it('does not convert a provider/database outage into admission', async () => {
 const f=fixture(); m.execute.mockRejectedValue(new Error('worker database unavailable'))
 await expect(admit(f.lease, f.envelope.decision, f.context)).rejects.toThrow('worker database unavailable')
})

it('reloads a recovery lease through the exact generation, resettle mode and live authority fence', async () => {
 const f=fixture();m.execute.mockResolvedValue({rows:[f.row]})
 const recoveryAttemptId='44444444-4444-4444-8444-444444444444'
 await expect(admit({...f.lease,recoveryAttemptId,recoveryGeneration:2},f.envelope.decision,f.context)).resolves.toBeUndefined()
 const query=new PgDialect().sqlToQuery(m.execute.mock.calls[0][0])
 expect(query.params).toEqual([f.lease.decisionId,recoveryAttemptId,2,leaseId])
 expect(query.sql).toContain("o.status='quarantined'")
 expect(query.sql).toContain("a.recovery_mode='resettle'")
 expect(query.sql).toContain('a.envelope_sha256=o.envelope_sha256')
 expect(query.sql).toContain('public.ue_decision_proof_recovery_live(a.id) IS TRUE')
 expect(query.sql).toContain("a.status='processing' AND a.lease_expires_at>statement_timestamp()")
})
it.each([
 {recoveryAttemptId:'44444444-4444-4444-8444-444444444444'},
 {recoveryGeneration:1},
 {recoveryAttemptId:'forged',recoveryGeneration:1},
 ...[0,4,1.5].map(recoveryGeneration=>({recoveryAttemptId:'44444444-4444-4444-8444-444444444444',recoveryGeneration})),
])('refuses partial or invalid recovery identity without falling back to original signing %j',async recovery=>{
 const f=fixture()
 await expect(admit({...f.lease,...recovery},f.envelope.decision,f.context)).rejects.toThrow('SIGNING_LEASE_REQUIRED')
 expect(m.transaction).not.toHaveBeenCalled();expect(m.execute).not.toHaveBeenCalled()
})
it('does not fall back to the original obligation when the exact recovery lease is no longer live',async()=>{
 const f=fixture();m.execute.mockResolvedValue({rows:[]})
 await expect(admit({...f.lease,recoveryAttemptId:'44444444-4444-4444-8444-444444444444',recoveryGeneration:1},
  f.envelope.decision,f.context)).rejects.toThrow('LEASE_NOT_CURRENT')
 expect(m.execute).toHaveBeenCalledTimes(1)
})
