import { installPrivateGovernanceFixture } from './private-governance-testkit'
import { compileTrusteeshipApprovalAuthoritySql } from '../auth/trusteeship-approval-authority'
import { closeInterventionReview, readInterventionReviewClosure, recordInterventionTransition } from '../../lib/authority/store/institutional-restoration'
import { instrumentContentHash } from '../../lib/authority/store/governance-instruments'
import { registerReview } from '../../lib/authority/store/workflow'
import { requestTargetInterventionMandate, issueTargetInterventionMandate, revokeTargetInterventionMandate } from '../../lib/authority/store/institutional-intervention'
import { acceptInstrument, liftRecusal } from '../../lib/authority/store/lifecycle'
import { enforceAuthority } from '../../lib/authority/store/enforce'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ORG, ORG_B, U, seedMembership } from './authority-kernel-harness'
import { freshDb, kit } from './authority-kernel-testkit'
import { acceptParentTrusteeship, parentTrusteeshipProposalBody, proposeParentTrusteeship, readParentTrusteeshipProposals } from '../../lib/authority/store/parent-trusteeship'
import { appendInstrumentVersion, approveInstrumentVersion, PARENT_TRUSTEESHIP_SUBJECT } from '../../lib/authority/store/governance-instruments'
import { insertRecusal, recordApprovalDecision } from '../../lib/authority/store/mutations'
import type { z } from 'zod'

// The kernel SQL lifecycle is actual; provider evidence is an explicit controlled component seam.
vi.mock('@/lib/auth/canonical-bootstrap', () => ({ currentStateContextEnabled: () => true }))
vi.mock('@/lib/governance/intervention-evidence', () => ({ assertInterventionEvidenceProof: async () => {} }))

let db: PGlite
let k: ReturnType<typeof kit>
const parentOf = async (target: string) => target === ORG_B ? ORG : undefined
const actor = (userId: string, organizationId = ORG) => ({ organizationId, userId })
const audit = vi.fn(async () => {})
const EXPIRES = '2027-01-01T00:00:00Z'
const BEFORE_EXPIRY = '2026-06-01T00:00:00Z'
const withClock = (now: string) => ({ ...k.deps, now: () => new Date(now) })
type Proposal = z.input<typeof parentTrusteeshipProposalBody>
const proposal = (overrides: Partial<Proposal> = {}): Proposal => ({
  operationId: randomUUID(), trusteeUserId: U.member, sourceInstrument: 'Synthetic institutional resolution',
  evidence: [{ documentId: randomUUID(), sha256: 'a'.repeat(64) }], reason: 'Synthetic recovery proposal for testing',
  powers: ['review_governance_recovery'], effectiveAt: '2026-01-01T00:00:00Z', expiresAt: EXPIRES,
  namedApproverIds: [U.vp, U.treasurer], ...overrides,
})
const replacement = () => proposal({ effectiveAt: EXPIRES, expiresAt: '2027-07-01T00:00:00Z' })
const propose = (body: Proposal, now = BEFORE_EXPIRY, who = U.president) =>
  k.as(who)((tx) => proposeParentTrusteeship(tx, withClock(now), actor(who), ORG_B.toUpperCase(), body, parentOf, audit))
const history = (who: string, now: string) =>
  k.as(who)((tx) => readParentTrusteeshipProposals(tx, withClock(now), actor(who), ORG_B))
const review = async (approvalRequestId: string) => {
  for (const approverUserId of [U.vp, U.treasurer]) {
    await k.as(approverUserId)((tx) => recordApprovalDecision(tx, k.deps, {
      organizationId: ORG, approvalRequestId, approverUserId, decision: 'approved',
    }))
  }
}

async function installGoverningFixture(){
  await k.asAdmin(async () => {
    await db.exec('CREATE TABLE public.organizations (id uuid PRIMARY KEY, parent_id uuid)')
    await db.query('INSERT INTO public.organizations (id) VALUES ($1), ($2)', [ORG, ORG_B])
    await db.exec('GRANT SELECT(id,parent_id), UPDATE(id) ON public.organizations TO union_eyes_runtime')
    await db.exec(readFileSync(new URL('../migrations-platform/0093_governance_instrument_versions.sql', import.meta.url), 'utf8'))
    await db.exec(`ALTER TABLE public.ue_governance_instrument_versions ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.ue_governance_instrument_versions FORCE ROW LEVEL SECURITY;
      CREATE POLICY test_instrument_tenant ON public.ue_governance_instrument_versions
      TO union_eyes_runtime USING (organization_id::text = current_setting('app.current_org_id', true));
      GRANT SELECT, INSERT ON public.ue_governance_instrument_versions TO union_eyes_runtime;
      GRANT UPDATE(approved_by, approved_at) ON public.ue_governance_instrument_versions TO union_eyes_runtime;`)
    await installPrivateGovernanceFixture(db)
  })
}
beforeEach(async () => {
  audit.mockClear()
  db=await freshDb({canonicalAudit:true})
  k=kit(db)
  await installGoverningFixture()
})
afterEach(async () => { await db?.close() })

it('records only the active nominee’s acceptance of the exact independently reviewed proposal, with rollback and replay', async () => {
  const clock = withClock(BEFORE_EXPIRY)
  const original = proposal()
  const saved = await propose(original)
  const read = (who: string) => history(who, BEFORE_EXPIRY)
  const input = { proposalId: saved.versionId, proposalContentSha256: saved.contentSha256 }
  const accept = (who: string, supplied = input, deps = clock) =>
    k.as(who)((tx) => acceptParentTrusteeship(tx, deps, actor(who), ORG_B, supplied, parentOf, audit))
  expect(await read(U.steward)).toEqual([])
  expect(await read(U.member)).toMatchObject([{ canAccept: false, acceptance: null, grantsAuthority: false }])
  await expect(accept(U.member)).rejects.toThrow('PARENT_TRUSTEESHIP_INDEPENDENT_REVIEW_REQUIRED')

  await review(saved.approvalRequestId!)
  expect(await read(U.member)).toMatchObject([{ canAccept: true, acceptance: null, grantsAuthority: false }])
  await expect(accept(U.president)).rejects.toThrow('PARENT_TRUSTEESHIP_PROPOSAL_NOT_FOUND')
  await expect(accept(U.member, { ...input, proposalContentSha256: '0'.repeat(64) })).rejects.toThrow('PARENT_TRUSTEESHIP_PROPOSAL_MISMATCH')
  await expect(accept(U.member, input, {
    ...clock, memberships: async (...args) => (await k.deps.memberships(...args)).filter((row) => row.userId !== U.treasurer),
  })).rejects.toThrow('PARENT_TRUSTEESHIP_INDEPENDENT_REVIEW_REQUIRED')
  audit.mockRejectedValueOnce(new Error('Controlled mandatory audit failure'))
  await expect(accept(U.member)).rejects.toThrow('Controlled mandatory audit failure')
  expect(await read(U.member)).toMatchObject([{ canAccept: true, acceptance: null }])

  const receipt = await accept(U.member)
  expect(receipt).toMatchObject({ replayed: false, grantsAuthority: false })
  expect(await accept(U.member)).toEqual({ ...receipt, replayed: true })
  expect(await read(U.president)).toMatchObject([{ canAccept: false, acceptance: { id: receipt.id }, grantsAuthority: false }])
  const second = await propose(replacement(), EXPIRES)
  const expiredClock = withClock(EXPIRES)
  const secondInput = { proposalId: second.versionId, proposalContentSha256: second.contentSha256 }
  const auditCalls = audit.mock.calls.length
  await expect(accept(U.member, secondInput, expiredClock)).rejects.toThrow('PARENT_TRUSTEESHIP_INDEPENDENT_REVIEW_REQUIRED')
  expect(await accept(U.member, input, expiredClock)).toEqual({ ...receipt, replayed: true })
  await expect(accept(U.steward, input, expiredClock)).rejects.toThrow('PARENT_TRUSTEESHIP_PROPOSAL_NOT_FOUND')
  expect(await propose(original, EXPIRES)).toEqual({ ...saved, replayed: true })
  expect(audit.mock.calls.length).toBe(auditCalls)
  expect(await history(U.member, EXPIRES)).toMatchObject([
    { id: saved.versionId, proposalStatus: 'expired', approvalStatus: 'satisfied', acceptance: { id: receipt.id }, canAccept: false, grantsAuthority: false },
    { id: second.versionId, proposalStatus: 'current', approvalStatus: 'open', acceptance: null, canAccept: false, grantsAuthority: false },
  ])
  await review(second.approvalRequestId!)
  expect(await accept(U.member, secondInput, expiredClock)).toMatchObject({ replayed: false, grantsAuthority: false })
  expect(await k.as(U.president, ORG_B)((tx) => tx.query('SELECT 1 FROM public.ue_authority_mandates WHERE organization_id = $1 AND principal_user_id = $2', [ORG_B, U.member])))
    .toMatchObject({ rows: [] })
})

it('appends one replacement at the expiry boundary, with independent review and atomic rollback', async () => {
  const original = proposal()
  const saved = await propose(original)
  const next = replacement()
  await expect(propose(next, '2026-12-31T23:59:59.999Z')).rejects.toThrow('PARENT_TRUSTEESHIP_LIVE_PROPOSAL_EXISTS')
  await expect(propose({ ...original, operationId: randomUUID() }, EXPIRES)).rejects.toThrow('PARENT_TRUSTEESHIP_TERM_INVALID')
  const before = await history(U.president, EXPIRES)
  expect(before).toMatchObject([{ id: saved.versionId, approvalStatus: 'open', proposalStatus: 'expired', canAccept: false }])

  audit.mockRejectedValueOnce(new Error('Controlled replacement audit failure'))
  await expect(propose(next, EXPIRES)).rejects.toThrow('Controlled replacement audit failure')
  expect(await history(U.president, EXPIRES)).toEqual(before)
  const requests = () => k.as(U.president)((tx) => tx.query(
    "SELECT id FROM public.ue_authority_approval_requests WHERE organization_id = $1 AND subject_type = 'parent_trusteeship'",
    [ORG],
  ))
  expect((await requests()).rows).toEqual([{ id: saved.approvalRequestId }])

  const written = await propose(next, EXPIRES)
  const replayed = await propose(next, EXPIRES)
  expect(written).toMatchObject({ version: 2, replayed: false, grantsAuthority: false })
  expect(replayed).toEqual({ ...written, replayed: true })
  expect(written.approvalRequestId).not.toBe(saved.approvalRequestId)
  await expect(propose({ ...next, operationId: randomUUID() }, EXPIRES)).rejects.toThrow('PARENT_TRUSTEESHIP_LIVE_PROPOSAL_EXISTS')
  await expect(propose({ ...original, reason: 'Different recovery reason for old operation' }, EXPIRES)).rejects.toThrow('PARENT_TRUSTEESHIP_PROPOSAL_MISMATCH')
  await expect(propose(original, EXPIRES, U.steward)).rejects.toThrow('PARENT_TRUSTEESHIP_EXECUTIVE_REQUIRED')
  expect((await requests()).rows).toHaveLength(2)
  expect(await history(U.president, EXPIRES)).toMatchObject([...before, { id: written.versionId, approvalStatus: 'open', proposalStatus: 'current' }])

  await review(saved.approvalRequestId!)
  await expect(k.as(U.member)((tx) => acceptParentTrusteeship(tx, withClock(EXPIRES), actor(U.member), ORG_B, {
    proposalId: saved.versionId, proposalContentSha256: saved.contentSha256,
  }, parentOf, audit))).rejects.toThrow('PARENT_TRUSTEESHIP_TERM_INVALID')
  expect(await history(U.member, EXPIRES)).toMatchObject([
    { id: saved.versionId, approvalStatus: 'satisfied', proposalStatus: 'expired', canAccept: false, acceptance: null },
    { id: written.versionId, approvalStatus: 'open', proposalStatus: 'current', canAccept: false, acceptance: null },
  ])
})

it('locks every named principal before checking reviewer standing and refuses a revoked reviewer without a receipt', async () => {
  const saved = await propose(proposal())
  await review(saved.approvalRequestId!)
  const clock = withClock(BEFORE_EXPIRY)
  const auditCalls = audit.mock.calls.length
  const membershipCheck = vi.fn<typeof clock.memberships>(async (tx, organizationId, userIds) => {
    const standing = await clock.memberships(tx, organizationId, userIds)
    if (!userIds.includes(U.treasurer)) return standing
    for (const principal of [U.member, U.president, U.vp, U.treasurer]) {
      const { rows: [row] } = await tx.query<{ held: boolean }>(`SELECT EXISTS(
        SELECT FROM pg_locks WHERE locktype='advisory' AND pid=pg_backend_pid() AND granted
          AND ((classid::bigint << 32) | objid::bigint)=hashtextextended($1,0)
      ) AS held`, [`ue.case-mail.principal:${principal}`])
      expect(row?.held).toBe(true)
    }
    return standing.map(member => member.userId === U.treasurer ? { ...member, status: 'revoked' as const } : member)
  })
  await expect(k.as(U.member)(tx => acceptParentTrusteeship(
    tx, { ...clock, memberships: membershipCheck }, actor(U.member), ORG_B,
    { proposalId: saved.versionId, proposalContentSha256: saved.contentSha256 }, parentOf, audit,
  ))).rejects.toThrow('PARENT_TRUSTEESHIP_INDEPENDENT_REVIEW_REQUIRED')
  expect(membershipCheck.mock.calls.some(([, , principals]) => principals.includes(U.treasurer))).toBe(true)
  expect((await history(U.member, BEFORE_EXPIRY))[0]).toMatchObject({ acceptance: null, grantsAuthority: false })
  expect(audit.mock.calls.length).toBe(auditCalls)
})

it.each(['ambiguous live versions', 'mismatched approval binding', 'duplicate operation IDs'])('refuses replacement and replay with %s', async (defect) => {
  const original = proposal()
  const saved = await propose(original)
  const [record] = await history(U.president, BEFORE_EXPIRY)
  await k.as(U.president)((tx) => appendInstrumentVersion(tx, k.deps, {
    organizationId: ORG, authorUserId: U.president, kind: 'policy', key: `parent-trusteeship.${ORG_B}`,
    content: {
      ...(record.content as object),
      operationId: defect === 'duplicate operation IDs' ? original.operationId : randomUUID(),
    },
    sourceInstrument: original.sourceInstrument, approval: PARENT_TRUSTEESHIP_SUBJECT, subjectAuthorId: U.member,
    namedApproverIds: defect === 'mismatched approval binding' ? [U.vp] : original.namedApproverIds,
  }, audit))
  const now = defect === 'ambiguous live versions' ? BEFORE_EXPIRY : EXPIRES
  await expect(propose(replacement(), now)).rejects.toThrow('PARENT_TRUSTEESHIP_RECONCILIATION_REQUIRED')
  await expect(propose(original, now)).rejects.toThrow('PARENT_TRUSTEESHIP_RECONCILIATION_REQUIRED')
  await expect(k.as(U.member)((tx) => acceptParentTrusteeship(tx, withClock(now), actor(U.member), ORG_B, {
    proposalId: saved.versionId, proposalContentSha256: saved.contentSha256,
  }, parentOf, audit))).rejects.toThrow('PARENT_TRUSTEESHIP_RECONCILIATION_REQUIRED')
  expect(await history(U.president, now)).toMatchObject([
    { id: saved.versionId, proposalStatus: 'reconciliation_required', canAccept: false },
    { proposalStatus: 'reconciliation_required', canAccept: false },
  ])
})


it.each([U.vp, U.member])('refuses acceptance after participant %s recuses from the reviewed request', async who => {
  const saved = await propose(proposal())
  await review(saved.approvalRequestId!)
  await k.as(who)(tx => insertRecusal(tx, { organizationId: ORG, principalUserId: who,
    resourceType: 'approval_request', resourceId: saved.approvalRequestId!, reason: 'Synthetic conflict discovered after review' }))
  await expect(k.as(U.member)(tx => acceptParentTrusteeship(tx, withClock(BEFORE_EXPIRY), actor(U.member), ORG_B,
    { proposalId: saved.versionId, proposalContentSha256: saved.contentSha256 }, parentOf, audit)))
    .rejects.toThrow(who === U.member ? 'PARENT_TRUSTEESHIP_NOMINEE_RECUSED' : 'PARENT_TRUSTEESHIP_INDEPENDENT_REVIEW_REQUIRED')
  expect((await history(U.member, BEFORE_EXPIRY))[0].acceptance).toBeNull()
})

it('refuses an invalid authority clock without recording a proposal or acceptance', async () => {
  await expect(propose(proposal(), 'invalid-date')).rejects.toThrow('PARENT_TRUSTEESHIP_CLOCK_INVALID')
  const saved = await propose(proposal()); await review(saved.approvalRequestId!)
  await expect(k.as(U.member)(tx => acceptParentTrusteeship(tx, withClock('invalid-date'), actor(U.member), ORG_B,
    { proposalId: saved.versionId, proposalContentSha256: saved.contentSha256 }, parentOf, audit)))
    .rejects.toThrow('PARENT_TRUSTEESHIP_CLOCK_INVALID')
  expect((await history(U.member, BEFORE_EXPIRY))[0].acceptance).toBeNull()
})


it('reconciles exact latest adopted governing scope without presenting parent approval as constituent authority', async () => {
  const original = proposal()
  await propose(original)
  const policy = { schema: 'ue.institutional-intervention.v1', parentOrganizationId: ORG, constituentOrganizationId: ORG_B,
    governingInstrument: original.sourceInstrument, evidenceReferences: original.evidence,
    allowedPowers: original.powers, effectiveAt: original.effectiveAt, expiresAt: original.expiresAt,
    maximumTermDays: 730, delegation: 'prohibited', constituentAdmission: 'independent_target_kernel_required',
    restoration: 'review_each_suspended_mandate' }
  const at = new Date().toISOString()
  expect((await history(U.president, at))[0].intervention).toMatchObject({ state: 'blocked', reason: 'GOVERNING_INSTRUMENT_MISSING' })
  const adopt = async (content: unknown) => {
    const v = await k.as(U.president)(tx => appendInstrumentVersion(tx, k.deps, { organizationId: ORG,
      authorUserId: U.president, kind: 'policy', key: `institutional-intervention.${ORG_B}`, content,
      approval: 'kernel', namedApproverIds: [U.vp] }, audit))
    await k.as(U.vp)(tx => recordApprovalDecision(tx, k.deps, { organizationId: ORG, approvalRequestId: v.approvalRequestId!,
      approverUserId: U.vp, decision: 'approved' }))
    await k.as(U.vp)(tx => approveInstrumentVersion(tx, k.deps, { organizationId: ORG, actorUserId: U.vp,
      kind: 'policy', key: `institutional-intervention.${ORG_B}`, versionId: v.versionId, approval: 'kernel' }, audit))
    return v
  }
  const adopted = await adopt(policy)
  expect((await history(U.president, new Date().toISOString()))[0].intervention).toMatchObject({ state: 'parent_scope_recorded',
    governingVersionId: adopted.versionId, constituentAuthorityIssued: false, providerVerification: 'not_established' })
  await adopt({ ...policy, evidenceReferences: [{ ...original.evidence[0], sha256: 'b'.repeat(64) }] })
  expect((await history(U.president, new Date().toISOString()))[0].intervention).toMatchObject({ state: 'blocked', reason: 'INTERVENTION_EVIDENCE_OUTSIDE_INSTRUMENT' })
  await adopt({ malformed: 'historical content must not fall back to an earlier adopted version' })
  expect((await history(U.president, new Date().toISOString()))[0].intervention).toMatchObject({ state: 'blocked', reason: 'GOVERNING_INSTRUMENT_INVALID' })
})


it('admits target-owned monitor-only mandate through existing kernel approvals, acceptance and revocation without parent privileges', async () => {
  await k.asAdmin(() => db.query('UPDATE organizations SET parent_id=$1 WHERE id=$2',[ORG_B,ORG]))
  await k.adoptDefaultRules(ORG, domain => domain === 'governance_review' || domain === 'recusal')
  const reviewId = await k.as(U.president)(tx => registerReview(tx,k.deps,{organizationId:ORG,openedBy:U.president,reviewType:'synthetic restoration'}))
  const otherReview = await k.as(U.president)(tx => registerReview(tx,k.deps,{organizationId:ORG,openedBy:U.president,reviewType:'separate review'}))
  const mandateId = randomUUID()
  const content = { schema: 'ue.institutional-intervention.v1', parentOrganizationId: ORG_B, constituentOrganizationId: ORG,
    governingInstrument: 'Independently adopted target constitutional scope', evidenceReferences: [{ documentId: randomUUID(), sha256: 'a'.repeat(64) }],
    allowedPowers: ['review_governance_recovery'], effectiveAt: new Date(Date.now()-60000).toISOString(), expiresAt: new Date(Date.now()+86400000).toISOString(),
    maximumTermDays: 30, delegation: 'prohibited', constituentAdmission: 'independent_target_kernel_required', restoration: 'review_each_suspended_mandate',
    targetMandate: { id: mandateId, trusteeUserId: U.member, reviewIds: [reviewId], powers: ['monitor'] } }
  const policy = await k.as(U.president)(tx => appendInstrumentVersion(tx, k.deps, { organizationId: ORG,
    authorUserId: U.president, kind: 'policy', key: `institutional-intervention.${ORG}`, content,
    approval: 'kernel', namedApproverIds: [U.vp] }, audit))
  await k.as(U.vp)(tx => recordApprovalDecision(tx,k.deps,{organizationId:ORG,approvalRequestId:policy.approvalRequestId!,approverUserId:U.vp,decision:'approved'}))
  await k.as(U.vp)(tx => approveInstrumentVersion(tx,k.deps,{organizationId:ORG,actorUserId:U.vp,kind:'policy',key:`institutional-intervention.${ORG}`,versionId:policy.versionId,approval:'kernel'},audit))
  const input={organizationId:ORG,actorUserId:U.president,policyVersionId:policy.versionId,policyContentSha256:policy.contentSha256,evidenceProof:{} as import('../../lib/governance/intervention-evidence').InterventionEvidenceProof}
  const monitor=(id=reviewId)=>k.as(U.member)(tx=>enforceAuthority(tx,k.deps,{principalUserId:U.member,organizationId:ORG,action:'review:monitor',resource:{type:'governance_review',id,organizationId:ORG}},{authenticated:true}))
  expect((await monitor()).effect).toBe('deny')
  await expect(k.as(U.president,ORG_B)(tx=>requestTargetInterventionMandate(tx,k.deps,{...input,organizationId:ORG_B,namedApproverIds:[U.treasurer]}))).rejects.toThrow('PRIVATE_GOVERNANCE_CURRENT_VERSION_UNAVAILABLE')
  await expect(k.as(U.president)(tx=>requestTargetInterventionMandate(tx,k.deps,{...input,policyContentSha256:'f'.repeat(64),namedApproverIds:[U.treasurer]}))).rejects.toThrow('INTERVENTION_TARGET_POLICY_STALE_OR_MISSING')
  await k.asAdmin(()=>db.query('UPDATE organizations SET parent_id=NULL WHERE id=$1',[ORG]))
  await expect(k.as(U.president)(tx=>requestTargetInterventionMandate(tx,k.deps,{...input,namedApproverIds:[U.treasurer]}))).rejects.toThrow('INTERVENTION_DIRECT_PARENT_REQUIRED')
  await k.asAdmin(()=>db.query('UPDATE organizations SET parent_id=$1 WHERE id=$2',[ORG_B,ORG]))
  const requested=await k.as(U.president)(tx=>requestTargetInterventionMandate(tx,k.deps,{...input,namedApproverIds:[U.treasurer]}))
  expect(await k.as(U.president)(tx=>requestTargetInterventionMandate(tx,k.deps,{...input,namedApproverIds:[U.treasurer]}))).toEqual({...requested,replayed:true})
  await expect(k.as(U.president)(tx=>requestTargetInterventionMandate(tx,k.deps,{...input,namedApproverIds:[U.vp]}))).rejects.toThrow('INTERVENTION_APPROVER_SUBSTITUTION')
  await expect(k.as(U.president)(tx=>issueTargetInterventionMandate(tx,k.deps,{...input,approvalRequestId:requested.approvalRequestId}))).rejects.toThrow()
  await k.as(U.treasurer)(tx=>recordApprovalDecision(tx,k.deps,{organizationId:ORG,approvalRequestId:requested.approvalRequestId,approverUserId:U.treasurer,decision:'approved'}))
  const recusal = await k.as(U.treasurer)(tx=>insertRecusal(tx,{organizationId:ORG,principalUserId:U.treasurer,resourceType:'approval_request',resourceId:requested.approvalRequestId,reason:'Controlled post-vote conflict'}))
  await expect(k.as(U.president)(tx=>issueTargetInterventionMandate(tx,k.deps,{...input,approvalRequestId:requested.approvalRequestId}))).rejects.toThrow('INTERVENTION_INDEPENDENT_APPROVAL_REQUIRED')
  await k.as(U.vp)(tx=>liftRecusal(tx,k.deps,{organizationId:ORG,issuerUserId:U.vp,recusalId:recusal}))
  await k.as(U.president)(tx=>issueTargetInterventionMandate(tx,k.deps,{...input,approvalRequestId:requested.approvalRequestId}))
  expect((await monitor()).effect).toBe('deny')
  await k.as(U.member)(tx=>acceptInstrument(tx,{organizationId:ORG,instrumentType:'mandate',instrumentId:mandateId,holderUserId:U.member}))
  expect((await monitor()).effect).toBe('allow')
  expect((await k.as(U.member)(tx => enforceAuthority(tx, {...k.deps,now:()=>new Date(Date.parse(content.expiresAt)+1)}, {principalUserId:U.member,organizationId:ORG,action:'review:monitor',resource:{type:'governance_review',id:reviewId,organizationId:ORG}},{authenticated:true}))).effect).toBe('deny')
  expect((await monitor(otherReview)).effect).toBe('deny')
  await k.as(U.president)(tx=>revokeTargetInterventionMandate(tx,k.deps,{organizationId:ORG,actorUserId:U.president,mandateId}))
  expect((await monitor()).effect).toBe('deny')
  const selfContent = { ...content, targetMandate: { ...content.targetMandate, id: randomUUID(), trusteeUserId: U.vp } }
  const selfPolicy = await k.as(U.president)(tx => appendInstrumentVersion(tx,k.deps,{organizationId:ORG,authorUserId:U.president,kind:'policy',key:`institutional-intervention.${ORG}`,content:selfContent,approval:'kernel',namedApproverIds:[U.vp]},audit))
  await k.as(U.vp)(tx=>recordApprovalDecision(tx,k.deps,{organizationId:ORG,approvalRequestId:selfPolicy.approvalRequestId!,approverUserId:U.vp,decision:'approved'}))
  await k.as(U.vp)(tx=>approveInstrumentVersion(tx,k.deps,{organizationId:ORG,actorUserId:U.vp,kind:'policy',key:`institutional-intervention.${ORG}`,versionId:selfPolicy.versionId,approval:'kernel'},audit))
  await expect(k.as(U.president)(tx=>requestTargetInterventionMandate(tx,k.deps,{...input,policyVersionId:selfPolicy.versionId,policyContentSha256:selfPolicy.contentSha256,namedApproverIds:[U.treasurer]}))).rejects.toThrow('INTERVENTION_SELF_REVIEWED_POLICY')
})

// These are SQL/kernel component cases. The document proof seam above stays controlled.
async function transitionFixture() {
  // All cases now use genuine canonical hashed sessions and the private governance programme. The document proof port remains controlled.
  await db.close()
  db=await freshDb({canonicalAudit:true})
  k=kit(db)
  await installGoverningFixture()
  await k.asAdmin(async()=>{
    await db.query('UPDATE organizations SET parent_id=$1 WHERE id=$2',[ORG_B,ORG])
    await db.exec(readFileSync(new URL('../migrations-platform/0099_governance_trusteeships.sql',import.meta.url),'utf8'))
    await db.exec(`ALTER TABLE public.ue_governance_trusteeships ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.ue_governance_trusteeships FORCE ROW LEVEL SECURITY;
      CREATE POLICY transition_fixture_tenant ON public.ue_governance_trusteeships TO union_eyes_runtime
        USING(organization_id::text=current_setting('app.current_org_id',true));
      GRANT SELECT,INSERT,UPDATE(status,activated_at,activated_by,end_approval_request_id,ended_at,ended_by,end_reason,restored_mandate_ids,revoked_mandate_ids) ON public.ue_governance_trusteeships TO union_eyes_runtime;`)
    await db.exec(compileTrusteeshipApprovalAuthoritySql())
  })
  await k.adoptDefaultRules(ORG,domain=>domain==='governance_review'||domain==='executive_office'||domain==='recusal')
  const recorderMandateId=await k.grantOffice(U.treasurer,U.president,U.vp)
  const officeMandateId=await k.grantOffice(U.vp)
  const reviewId=await k.as(U.president)(tx=>registerReview(tx,k.deps,{organizationId:ORG,openedBy:U.president,complainantUserId:U.treasurer,reviewType:'synthetic transition review'}))
  const adopt=async(key:string,content:unknown)=>{
    const v=await k.as(U.president)(tx=>appendInstrumentVersion(tx,k.deps,{organizationId:ORG,authorUserId:U.president,kind:'policy',key,content,approval:'kernel',namedApproverIds:[U.vp]},audit))
    await k.as(U.vp)(tx=>recordApprovalDecision(tx,k.deps,{organizationId:ORG,approvalRequestId:v.approvalRequestId!,approverUserId:U.vp,decision:'approved'}))
    await k.as(U.vp)(tx=>approveInstrumentVersion(tx,k.deps,{organizationId:ORG,actorUserId:U.vp,kind:'policy',key,versionId:v.versionId,approval:'kernel'},audit))
    return v
  }
  const content={schema:'ue.institutional-intervention.v1',parentOrganizationId:ORG_B,constituentOrganizationId:ORG,
    governingInstrument:'Synthetic target-owned succession instrument',evidenceReferences:[{documentId:randomUUID(),sha256:'a'.repeat(64)}],
    allowedPowers:['review_governance_recovery'],effectiveAt:new Date(Date.now()-60000).toISOString(),expiresAt:new Date(Date.now()+86400000).toISOString(),
    maximumTermDays:30,delegation:'prohibited',constituentAdmission:'independent_target_kernel_required',restoration:'review_each_suspended_mandate',
    targetMandate:{id:randomUUID(),trusteeUserId:U.member,reviewIds:[reviewId],powers:['monitor']}}
  const policy=await adopt(`institutional-intervention.${ORG}`,content)
  const input={organizationId:ORG,actorUserId:U.president,policyVersionId:policy.versionId,policyContentSha256:policy.contentSha256,evidenceProof:{} as import('../../lib/governance/intervention-evidence').InterventionEvidenceProof}
  const issue=async(i:typeof input,holder:string)=>{
    const req=await k.as(U.president)(tx=>requestTargetInterventionMandate(tx,k.deps,{...i,namedApproverIds:[U.treasurer]}))
    await k.as(U.treasurer)(tx=>recordApprovalDecision(tx,k.deps,{organizationId:ORG,approvalRequestId:req.approvalRequestId,approverUserId:U.treasurer,decision:'approved'}))
    await k.as(U.president)(tx=>issueTargetInterventionMandate(tx,k.deps,{...i,approvalRequestId:req.approvalRequestId}))
    await k.as(holder)(tx=>acceptInstrument(tx,{organizationId:ORG,instrumentType:'mandate',instrumentId:req.mandateId,holderUserId:holder}))
    return req
  }
  await issue(input,U.member)
  const predecessor={policyVersionId:policy.versionId,policyContentSha256:policy.contentSha256,mandateId:content.targetMandate.id}
  const plan={schema:'ue.institutional-restoration.v1',organizationId:ORG,purpose:'restore_offices',predecessor,
    recorderUserId:U.treasurer,recorderMandateId,recorderScopeSha256:instrumentContentHash({}),reason:'Synthetic governed transition reconciliation',
    reviewDispositions:[{reviewId,disposition:'closed'}],suspendedMandateIds:[],officeMandates:[{mandateId:officeMandateId,holderUserId:U.vp,scopeSha256:instrumentContentHash({})}]}
  const revoke=()=>k.as(U.president)(tx=>revokeTargetInterventionMandate(tx,k.deps,{organizationId:ORG,actorUserId:U.president,mandateId:predecessor.mandateId}))
  return{adopt,content,policy,input,issue,predecessor,plan,revoke,reviewId,officeMandateId,recorderMandateId}
}

it('requires a closed predecessor and exact target-owned succession plan before issuing a replacement',async()=>{
  const f=await transitionFixture()
  const content={...f.content,targetMandate:{...f.content.targetMandate,id:randomUUID(),trusteeUserId:U.steward}}
  const next=await f.adopt(`institutional-intervention.${ORG}`,content)
  const input={...f.input,policyVersionId:next.versionId,policyContentSha256:next.contentSha256}
  const request=()=>k.as(U.president)(tx=>requestTargetInterventionMandate(tx,k.deps,{...input,namedApproverIds:[U.treasurer]}))
  await expect(request()).rejects.toThrow('INTERVENTION_TRANSITION_ADOPTED_POLICY_REQUIRED')
  const successor={policyVersionId:next.versionId,policyContentSha256:next.contentSha256,mandateId:content.targetMandate.id}
  const plan={...f.plan,purpose:'successor',successor,officeMandates:[],reviewDispositions:[{reviewId:f.reviewId,disposition:'transfer_to_successor'}]}
  await f.adopt(`institutional-restoration.${ORG}`,plan)
  await expect(request()).rejects.toThrow('INTERVENTION_PREDECESSOR_STILL_EFFECTIVE_OR_UNRESOLVED')
  await f.revoke()
  expect(await request()).toMatchObject({mandateId:successor.mandateId,replayed:false})
  await f.adopt(`institutional-restoration.${ORG}`,{...plan,successor:{...successor,policyContentSha256:'b'.repeat(64)}})
  await expect(request()).rejects.toThrow('INTERVENTION_SUCCESSOR_PLAN_REQUIRED')
})

it('records restoration only after exact accepted office and review facts, with audit rollback, replay and consume-time revocation refusal',async()=>{
  const f=await transitionFixture()
  const transition=await f.adopt(`institutional-restoration.${ORG}`,f.plan)
  const input={organizationId:ORG,actorUserId:U.treasurer,transitionVersionId:transition.versionId,transitionContentSha256:transition.contentSha256}
  const record=()=>k.as(U.treasurer)(tx=>recordInterventionTransition(tx,k.deps,input,audit))
  await expect(record()).rejects.toThrow('INTERVENTION_PREDECESSOR_STILL_EFFECTIVE_OR_UNRESOLVED')
  await f.revoke()
  await expect(record()).rejects.toThrow('INTERVENTION_REVIEW_DISPOSITION_UNVERIFIED')
  const {draftIssuanceRule}=await import('../../lib/authority/store/lifecycle')
  const rule=await k.as(U.president)(tx=>draftIssuanceRule(tx,k.deps,{organizationId:ORG,draftedBy:U.president,domain:'governance_review',operation:'issue',issuerCapacities:['executive'],allowedPowers:['enforce'],maxTermDays:365,requiresAcceptance:true,requiredIndependentApprovals:1}))
  await k.adoptRule(rule,'Synthetic independently adopted review closure rule')
  await k.grantMandate('governance_review',U.reviewer,['enforce'],{scope:{resourceIds:[f.reviewId]},issuer:U.president,approver:U.vp})
  await expect(k.as(U.member)(tx=>closeInterventionReview(tx,k.deps,{organizationId:ORG,actorUserId:U.member,reviewId:f.reviewId,evidence:'Synthetic closure with no enforcement authority'}))).rejects.toThrow()
  await k.as(U.reviewer)(tx=>closeInterventionReview(tx,k.deps,{organizationId:ORG,actorUserId:U.reviewer,reviewId:f.reviewId,evidence:'Synthetic governed review closure evidence'}))
  audit.mockRejectedValueOnce(new Error('Controlled transition audit failure'))
  await expect(record()).rejects.toThrow('Controlled transition audit failure')
  const saved=await record()
  expect(saved).toMatchObject({replayed:false,grantsAuthority:false})
  expect(await record()).toEqual({...saved,replayed:true})
  const rows=await k.as(U.treasurer)(tx=>tx.query<{approved_at:string|null;approval_request_id:string|null;content:{grantsAuthority:boolean}}>('SELECT approved_at,approval_request_id,content FROM ue_governance_instrument_versions WHERE id=$1',[saved.receiptId]))
  expect(rows.rows).toMatchObject([{approved_at:null,approval_request_id:null,content:{grantsAuthority:false}}])
  await expect(k.as(U.treasurer)(tx=>recordInterventionTransition(tx,{...k.deps,memberships:async(...args)=>{
    const members=await k.deps.memberships(...args)
    return members.map(m=>m.userId===U.treasurer?{...m,status:'inactive' as const}:m)
  }},input,audit))).rejects.toThrow('INTERVENTION_TRANSITION_OFFICE_AUTHORITY_REQUIRED')
  await k.asAdmin(()=>db.query('UPDATE organizations SET parent_id=NULL WHERE id=$1',[ORG]))
  await expect(record()).rejects.toThrow('INTERVENTION_TRANSITION_PARENT_CHANGED')
  await k.asAdmin(()=>db.query('UPDATE organizations SET parent_id=$1 WHERE id=$2',[ORG_B,ORG]))

  await k.as(U.president)(async tx=>{
    const {changeMandate}=await import('../../lib/authority/store/lifecycle')
    await changeMandate(tx,k.deps,{organizationId:ORG,issuerUserId:U.president,mandateId:f.officeMandateId,change:'revoke'})
  })
  await expect(record()).rejects.toThrow('INTERVENTION_RESTORED_OFFICE_ACCEPTANCE_REQUIRED')
})

it('refuses generic receipt append and approval so transition observations cannot become governing authority',async()=>{
  const key=`institutional-restoration-receipt.${randomUUID()}`
  await expect(k.as(U.president)(tx=>appendInstrumentVersion(tx,k.deps,{organizationId:ORG,authorUserId:U.president,kind:'policy',key,content:{grantsAuthority:false},approval:'kernel'},audit))).rejects.toThrow('INSTRUMENT_KIND_RESERVED')
  await expect(k.as(U.vp)(tx=>approveInstrumentVersion(tx,k.deps,{organizationId:ORG,actorUserId:U.vp,kind:'policy',key,versionId:randomUUID(),approval:'kernel'},audit))).rejects.toThrow('INSTRUMENT_KIND_RESERVED')
})


it('settles an accepted successor through the actual kernel, refuses unaccepted or revoked authority and preserves review confidentiality',async()=>{
  const f=await transitionFixture()
  const content={...f.content,targetMandate:{...f.content.targetMandate,id:randomUUID(),trusteeUserId:U.steward}}
  const next=await f.adopt(`institutional-intervention.${ORG}`,content)
  const successor={policyVersionId:next.versionId,policyContentSha256:next.contentSha256,mandateId:content.targetMandate.id}
  const plan={...f.plan,purpose:'successor',successor,officeMandates:[],reviewDispositions:[{reviewId:f.reviewId,disposition:'transfer_to_successor'}]}
  const transition=await f.adopt(`institutional-restoration.${ORG}`,plan)
  const input={organizationId:ORG,actorUserId:U.treasurer,transitionVersionId:transition.versionId,transitionContentSha256:transition.contentSha256}
  const record=()=>k.as(U.treasurer)(tx=>recordInterventionTransition(tx,k.deps,input,audit))
  const monitor=()=>k.as(U.steward)(tx=>enforceAuthority(tx,k.deps,{principalUserId:U.steward,organizationId:ORG,action:'review:monitor',
    resource:{type:'governance_review',id:f.reviewId,organizationId:ORG}},{authenticated:true}))
  await f.revoke()
  await expect(record()).rejects.toThrow('INTERVENTION_SUCCESSOR_ACCEPTANCE_REQUIRED')
  const i={...f.input,policyVersionId:next.versionId,policyContentSha256:next.contentSha256}
  const request=await k.as(U.president)(tx=>requestTargetInterventionMandate(tx,k.deps,{...i,namedApproverIds:[U.treasurer]}))
  await k.as(U.treasurer)(tx=>recordApprovalDecision(tx,k.deps,{organizationId:ORG,approvalRequestId:request.approvalRequestId,approverUserId:U.treasurer,decision:'approved'}))
  await k.as(U.president)(tx=>issueTargetInterventionMandate(tx,k.deps,{...i,approvalRequestId:request.approvalRequestId}))
  expect((await monitor()).effect).toBe('deny')
  await expect(record()).rejects.toThrow('INTERVENTION_SUCCESSOR_ACCEPTANCE_REQUIRED')
  await k.as(U.steward)(tx=>acceptInstrument(tx,{organizationId:ORG,instrumentType:'mandate',instrumentId:successor.mandateId,holderUserId:U.steward}))
  expect((await monitor()).effect).toBe('allow')
  const hiddenRecorder='synthetic-office-without-review-visibility'
  await k.asAdmin(()=>seedMembership(db,hiddenRecorder,ORG,'vice_president'))
  const hiddenRecorderOffice=await k.grantOffice(hiddenRecorder)
  const hiddenPlan=await f.adopt(`institutional-restoration.${ORG}`,{...plan,recorderUserId:hiddenRecorder,recorderMandateId:hiddenRecorderOffice})
  await expect(k.as(hiddenRecorder)(tx=>recordInterventionTransition(tx,k.deps,{...input,actorUserId:hiddenRecorder,
    transitionVersionId:hiddenPlan.versionId,transitionContentSha256:hiddenPlan.contentSha256},audit))).rejects.toThrow('INTERVENTION_REVIEW_DISPOSITION_UNVERIFIED')
  const currentPlan=await f.adopt(`institutional-restoration.${ORG}`,plan)
  Object.assign(input,{transitionVersionId:currentPlan.versionId,transitionContentSha256:currentPlan.contentSha256})
  await expect(k.as(U.treasurer)(tx=>recordInterventionTransition(tx,{...k.deps,memberships:async(...args)=>(await k.deps.memberships(...args))
    .map(m=>m.userId===U.steward?{...m,status:'inactive' as const}:m)},input,audit))).rejects.toThrow('INTERVENTION_SUCCESSOR_ACCEPTANCE_REQUIRED')
  audit.mockRejectedValueOnce(new Error('Controlled successor receipt audit failure'))
  await expect(record()).rejects.toThrow('Controlled successor receipt audit failure')
  const saved=await record()
  expect(saved).toMatchObject({replayed:false,grantsAuthority:false})
  expect(await record()).toEqual({...saved,replayed:true})
  const receipt=await k.as(U.treasurer)(tx=>tx.query<{approved_at:string|null;approval_request_id:string|null;content:Record<string,unknown>}>(
    'SELECT approved_at,approval_request_id,content FROM ue_governance_instrument_versions WHERE id=$1',[saved.receiptId]))
  expect(receipt.rows).toMatchObject([{approved_at:null,approval_request_id:null,content:{purpose:'successor',grantsAuthority:false,transitionVersionId:input.transitionVersionId}}])
  await k.asAdmin(()=>db.query('UPDATE organizations SET parent_id=NULL WHERE id=$1',[ORG]))
  await expect(record()).rejects.toThrow('INTERVENTION_TRANSITION_PARENT_CHANGED')
  await k.asAdmin(()=>db.query('UPDATE organizations SET parent_id=$1 WHERE id=$2',[ORG_B,ORG]))
  await k.as(U.president)(tx=>revokeTargetInterventionMandate(tx,k.deps,{organizationId:ORG,actorUserId:U.president,mandateId:successor.mandateId}))
  expect((await monitor()).effect).toBe('deny')
  await expect(record()).rejects.toThrow('INTERVENTION_SUCCESSOR_ACCEPTANCE_REQUIRED')
  expect((await k.as(U.steward2)(tx=>tx.query('SELECT id FROM ue_authority_reviews WHERE id=$1',[f.reviewId]))).rows).toEqual([])
  await f.adopt(`institutional-intervention.${ORG}`,{...content,targetMandate:{...content.targetMandate,id:randomUUID(),trusteeUserId:U.steward2}})
  await expect(record()).rejects.toThrow('INTERVENTION_SUCCESSOR_POLICY_STALE')
})

it('reconciles an actual trusteeship ending through kernel-approved restoration and revocation before issuing a restoration observation',async()=>{
  const f=await transitionFixture()
  const removed='synthetic-removed-office-holder'
  await k.asAdmin(()=>seedMembership(db,removed,ORG,'vice_president'))
  const removedOffice=await k.grantOffice(removed)
  const {proposeTrusteeship,activateTrusteeship,requestTrusteeshipEnd,endTrusteeship}=await import('../../lib/authority/store/trusteeship')
  const trusteeship=await k.as(U.president)(tx=>proposeTrusteeship(tx,k.deps,{organizationId:ORG,proposerUserId:U.president,trusteeUserId:U.member,
    scope:{powers:['coordinate_governance_restoration']},sourceInstrument:`institutional-intervention:${f.policy.versionId}:${f.policy.contentSha256}`,
    reason:'Synthetic target-owned suspension and ending lifecycle',effectiveAt:new Date(Date.now()-60000),expiresAt:new Date(Date.now()+86400000),
    suspendMandateIds:[f.officeMandateId,removedOffice],namedApproverIds:[U.treasurer]},audit))
  await k.as(U.treasurer)(tx=>recordApprovalDecision(tx,k.deps,{organizationId:ORG,approvalRequestId:trusteeship.approvalRequestId,approverUserId:U.treasurer,decision:'approved'}))
  await k.as(U.president)(tx=>activateTrusteeship(tx,k.deps,{organizationId:ORG,actorUserId:U.president,trusteeshipId:trusteeship.trusteeshipId},audit))
  const status=async(id:string)=>(await k.as(U.treasurer)(tx=>tx.query<{status:string}>('SELECT status FROM ue_authority_mandates WHERE id=$1',[id]))).rows[0].status
  expect(await status(f.officeMandateId)).toBe('suspended')
  expect(await status(removedOffice)).toBe('suspended')
  await f.revoke()
  const {draftIssuanceRule}=await import('../../lib/authority/store/lifecycle')
  const rule=await k.as(U.president)(tx=>draftIssuanceRule(tx,k.deps,{organizationId:ORG,draftedBy:U.president,domain:'governance_review',operation:'issue',issuerCapacities:['executive'],allowedPowers:['enforce'],maxTermDays:365,requiresAcceptance:true,requiredIndependentApprovals:1}))
  await k.adoptRule(rule,'Synthetic independently adopted trusteeship review closure rule')
  await k.grantMandate('governance_review',U.reviewer,['enforce'],{scope:{resourceIds:[f.reviewId]},issuer:U.president,approver:U.vp})
  await expect(k.as(U.president)(tx=>closeInterventionReview(tx,k.deps,{organizationId:ORG,actorUserId:U.president,reviewId:f.reviewId,evidence:'Synthetic title-only closure attempt'}))).rejects.toThrow()
  const closure=await k.as(U.reviewer)(tx=>closeInterventionReview(tx,k.deps,{organizationId:ORG,actorUserId:U.reviewer,reviewId:f.reviewId,evidence:'Synthetic independently governed trustee review closure'}))
  expect(closure).toMatchObject({reviewId:f.reviewId,status:'closed',closedAt:expect.any(String)})
  expect(await k.as(U.reviewer)(tx=>readInterventionReviewClosure(tx,k.deps,{organizationId:ORG,actorUserId:U.reviewer,reviewId:f.reviewId}))).toEqual(closure)
  await expect(k.as(U.steward2)(tx=>readInterventionReviewClosure(tx,k.deps,{organizationId:ORG,actorUserId:U.steward2,reviewId:f.reviewId}))).rejects.toThrow()
  const plan={...f.plan,suspendedMandateIds:[f.officeMandateId,removedOffice]}
  const transition=await f.adopt(`institutional-restoration.${ORG}`,plan)
  const input={organizationId:ORG,actorUserId:U.treasurer,transitionVersionId:transition.versionId,transitionContentSha256:transition.contentSha256}
  const record=()=>k.as(U.treasurer)(tx=>recordInterventionTransition(tx,k.deps,input,audit))
  await expect(record()).rejects.toThrow('INTERVENTION_TRUSTEESHIP_ENDING_REQUIRED')
  const request=await k.as(U.president)(tx=>requestTrusteeshipEnd(tx,k.deps,{organizationId:ORG,actorUserId:U.president,trusteeshipId:trusteeship.trusteeshipId,namedApproverIds:[U.treasurer]}))
  const end=()=>k.as(U.president)(tx=>endTrusteeship(tx,k.deps,{organizationId:ORG,actorUserId:U.president,trusteeshipId:trusteeship.trusteeshipId,
    approvalRequestId:request.approvalRequestId,restore:[f.officeMandateId],revoke:[removedOffice],reason:'Synthetic verified office restoration and removal'},audit))
  await expect(end()).rejects.toThrow('APPROVAL_NOT_SATISFIED')
  await k.as(U.treasurer)(tx=>recordApprovalDecision(tx,k.deps,{organizationId:ORG,approvalRequestId:request.approvalRequestId,approverUserId:U.treasurer,decision:'approved'}))
  const falseEnding=async(approvalRequestId:string)=>k.as(U.treasurer)(async tx=>{
    // The retained row and matching IDs alone cannot manufacture verified ending authority or actual mandate disposition.
    await tx.query(`UPDATE ue_governance_trusteeships SET status='ended',end_approval_request_id=$2,ended_at=statement_timestamp(),ended_by=$3,
      end_reason='Synthetic adversarial metadata-only ending',restored_mandate_ids=$4::uuid[],revoked_mandate_ids=$5::uuid[] WHERE id=$1`,
      [trusteeship.trusteeshipId,approvalRequestId,U.treasurer,[f.officeMandateId],[removedOffice]])
    return recordInterventionTransition(tx,k.deps,input,audit)
  })
  await expect(falseEnding(trusteeship.approvalRequestId)).rejects.toThrow('INTERVENTION_TRUSTEESHIP_ENDING_AUTHORITY_REQUIRED')
  await expect(falseEnding(request.approvalRequestId)).rejects.toThrow('INTERVENTION_REVOKED_MANDATE_FACTS_REQUIRED')
  expect(await status(f.officeMandateId)).toBe('suspended')
  expect(await status(removedOffice)).toBe('suspended')
  audit.mockRejectedValueOnce(new Error('Controlled trusteeship ending audit failure'))
  await expect(end()).rejects.toThrow('Controlled trusteeship ending audit failure')
  expect(await status(f.officeMandateId)).toBe('suspended')
  expect(await status(removedOffice)).toBe('suspended')
  await expect(record()).rejects.toThrow('INTERVENTION_TRUSTEESHIP_ENDING_REQUIRED')
  expect(await end()).toMatchObject({status:'ended',restored:[f.officeMandateId],revoked:[removedOffice]})
  expect(await status(f.officeMandateId)).toBe('active')
  expect(await status(removedOffice)).toBe('revoked')
  const incomplete=await f.adopt(`institutional-restoration.${ORG}`,{...plan,officeMandates:[...plan.officeMandates,
    {mandateId:removedOffice,holderUserId:removed,scopeSha256:instrumentContentHash({})}]})
  await expect(k.as(U.treasurer)(tx=>recordInterventionTransition(tx,k.deps,{...input,transitionVersionId:incomplete.versionId,
    transitionContentSha256:incomplete.contentSha256},audit))).rejects.toThrow('INTERVENTION_RESTORED_OFFICE_COVERAGE_REQUIRED')
  const currentPlan=await f.adopt(`institutional-restoration.${ORG}`,plan)
  Object.assign(input,{transitionVersionId:currentPlan.versionId,transitionContentSha256:currentPlan.contentSha256})
  const saved=await record()
  expect(saved).toMatchObject({grantsAuthority:false,replayed:false})
  expect(await record()).toEqual({...saved,replayed:true})
  const {changeMandate}=await import('../../lib/authority/store/lifecycle')
  await k.as(U.president)(tx=>changeMandate(tx,k.deps,{organizationId:ORG,issuerUserId:U.president,mandateId:f.officeMandateId,change:'revoke'}))
  await expect(record()).rejects.toThrow('INTERVENTION_RESTORED_OFFICE_ACCEPTANCE_REQUIRED')
})


it('admits only explicitly adopted existing trustee review powers within the current kernel rule and exact review scope',async()=>{
  const f=await transitionFixture()
  const privileged=await k.as(U.president)(tx=>registerReview(tx,k.deps,{organizationId:ORG,openedBy:U.president,reviewType:'synthetic privileged review',classification:'privileged'}))
  const adverse=await k.as(U.president)(tx=>registerReview(tx,k.deps,{organizationId:ORG,openedBy:U.president,reviewType:'synthetic adverse review',adverseUserIds:[U.steward]}))
  const outside=await k.as(U.president)(tx=>registerReview(tx,k.deps,{organizationId:ORG,openedBy:U.president,reviewType:'synthetic outside-scope review'}))
  const powers=['monitor','access_evidence','issue_finding','request_corrective_action','enforce']
  const content={...f.content,targetMandate:{id:randomUUID(),trusteeUserId:U.steward,reviewIds:[f.reviewId,privileged,adverse],powers}}
  const unadopted=await k.as(U.president)(tx=>appendInstrumentVersion(tx,k.deps,{organizationId:ORG,authorUserId:U.president,kind:'policy',
    key:`institutional-intervention.${ORG}`,content,approval:'kernel',namedApproverIds:[U.vp]},audit))
  const i={...f.input,policyVersionId:unadopted.versionId,policyContentSha256:unadopted.contentSha256}
  const request=()=>k.as(U.president)(tx=>requestTargetInterventionMandate(tx,k.deps,{...i,namedApproverIds:[U.treasurer]}))
  await expect(request()).rejects.toThrow('INTERVENTION_TARGET_POLICY_STALE_OR_MISSING')
  await k.as(U.vp)(tx=>recordApprovalDecision(tx,k.deps,{organizationId:ORG,approvalRequestId:unadopted.approvalRequestId!,approverUserId:U.vp,decision:'approved'}))
  await k.as(U.vp)(tx=>approveInstrumentVersion(tx,k.deps,{organizationId:ORG,actorUserId:U.vp,kind:'policy',key:`institutional-intervention.${ORG}`,versionId:unadopted.versionId,approval:'kernel'},audit))
  await f.adopt(`institutional-restoration.${ORG}`,{...f.plan,purpose:'successor',officeMandates:[],
    successor:{policyVersionId:unadopted.versionId,policyContentSha256:unadopted.contentSha256,mandateId:content.targetMandate.id},
    reviewDispositions:[{reviewId:f.reviewId,disposition:'transfer_to_successor'}]})
  await f.revoke()
  await expect(request()).rejects.toThrow('EXCEEDS_RULE_CEILING')
  const {draftIssuanceRule}=await import('../../lib/authority/store/lifecycle')
  const rule=await k.as(U.president)(tx=>draftIssuanceRule(tx,k.deps,{organizationId:ORG,draftedBy:U.president,domain:'governance_review',operation:'issue',
    issuerCapacities:['executive'],allowedPowers:powers,maxTermDays:365,requiresAcceptance:true,requiredIndependentApprovals:1}))
  await expect(request()).rejects.toThrow('EXCEEDS_RULE_CEILING')
  await k.adoptRule(rule,'Synthetic independently adopted exact trustee review power ceiling')
  const approval=await request()
  await expect(k.as(U.president)(tx=>issueTargetInterventionMandate(tx,k.deps,{...i,approvalRequestId:approval.approvalRequestId}))).rejects.toThrow('INTERVENTION_INDEPENDENT_APPROVAL_REQUIRED')
  await k.as(U.treasurer)(tx=>recordApprovalDecision(tx,k.deps,{organizationId:ORG,approvalRequestId:approval.approvalRequestId,approverUserId:U.treasurer,decision:'approved'}))
  await k.as(U.president)(tx=>issueTargetInterventionMandate(tx,k.deps,{...i,approvalRequestId:approval.approvalRequestId}))
  const review=(action:import('../../lib/authority/ontology').Action,id=f.reviewId)=>k.as(U.steward)(tx=>enforceAuthority(tx,k.deps,
    {principalUserId:U.steward,organizationId:ORG,action,resource:{type:'governance_review',id,organizationId:ORG}},{authenticated:true}))
  expect((await review('review:enforce')).effect).toBe('deny')
  await k.as(U.steward)(tx=>acceptInstrument(tx,{organizationId:ORG,instrumentType:'mandate',instrumentId:content.targetMandate.id,holderUserId:U.steward}))
  for(const action of ['review:monitor','review:access_evidence','review:issue_finding','review:request_corrective_action','review:enforce','review:verify_remediation'] as const){
    expect((await review(action)).effect).toBe('allow')
    expect((await review(action,outside)).effect).toBe('deny')
    expect((await review(action,adverse)).effect).toBe('deny')
  }
  expect((await review('review:access_evidence',privileged)).effect).toBe('deny')
  const recusal=await k.as(U.steward)(tx=>insertRecusal(tx,{organizationId:ORG,principalUserId:U.steward,resourceType:'governance_review',resourceId:f.reviewId,reason:'Synthetic post-acceptance trustee conflict'}))
  expect((await review('review:enforce')).effect).toBe('deny')
  await k.as(U.vp)(tx=>liftRecusal(tx,k.deps,{organizationId:ORG,issuerUserId:U.vp,recusalId:recusal}))
  expect((await review('review:enforce')).effect).toBe('allow')
  await k.as(U.steward)(tx=>closeInterventionReview(tx,k.deps,{organizationId:ORG,actorUserId:U.steward,reviewId:f.reviewId,evidence:'Synthetic closure through the explicitly adopted scoped trustee enforcement power'}))
  await k.as(U.president)(tx=>revokeTargetInterventionMandate(tx,k.deps,{organizationId:ORG,actorUserId:U.president,mandateId:content.targetMandate.id}))
  expect((await review('review:enforce')).effect).toBe('deny')
})
