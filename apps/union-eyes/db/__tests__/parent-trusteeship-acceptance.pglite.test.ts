import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ORG, ORG_B, U } from './authority-kernel-harness'
import { freshDb, kit } from './authority-kernel-testkit'
import { acceptParentTrusteeship, parentTrusteeshipProposalBody, proposeParentTrusteeship, readParentTrusteeshipProposals } from '../../lib/authority/store/parent-trusteeship'
import { appendInstrumentVersion, PARENT_TRUSTEESHIP_SUBJECT } from '../../lib/authority/store/governance-instruments'
import { recordApprovalDecision } from '../../lib/authority/store/mutations'
import type { z } from 'zod'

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

beforeEach(async () => {
  audit.mockClear()
  db = await freshDb()
  k = kit(db)
  await k.asAdmin(async () => {
    await db.exec('CREATE TABLE public.organizations (id uuid PRIMARY KEY)')
    await db.query('INSERT INTO public.organizations (id) VALUES ($1), ($2)', [ORG, ORG_B])
    await db.exec(readFileSync(new URL('../migrations-platform/0093_governance_instrument_versions.sql', import.meta.url), 'utf8'))
    await db.exec(`ALTER TABLE public.ue_governance_instrument_versions ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.ue_governance_instrument_versions FORCE ROW LEVEL SECURITY;
      CREATE POLICY test_instrument_tenant ON public.ue_governance_instrument_versions
      TO union_eyes_runtime USING (organization_id::text = current_setting('app.current_org_id', true));
      GRANT SELECT, INSERT ON public.ue_governance_instrument_versions TO union_eyes_runtime;`)
  })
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
