import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { ORG, ORG_B, U } from './authority-kernel-harness'
import { freshDb, kit } from './authority-kernel-testkit'
import { acceptParentTrusteeship, proposeParentTrusteeship, readParentTrusteeshipProposals } from '../../lib/authority/store/parent-trusteeship'
import { recordApprovalDecision } from '../../lib/authority/store/mutations'

let db: PGlite
let k: ReturnType<typeof kit>
const parentOf = async (target: string) => target === ORG_B ? ORG : undefined
const actor = (userId: string, organizationId = ORG) => ({ organizationId, userId })
const audit = vi.fn(async () => {})

beforeAll(async () => {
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
afterAll(async () => { await db?.close() })

it('records only the active nominee’s acceptance of the exact independently reviewed proposal, with rollback and replay', async () => {
  const clock = { ...k.deps, now: () => new Date('2026-06-01T00:00:00Z') }
  const saved = await k.as(U.president)((tx) => proposeParentTrusteeship(tx, clock, actor(U.president), ORG_B, {
    operationId: randomUUID(), trusteeUserId: U.member, sourceInstrument: 'Synthetic institutional resolution',
    evidence: [{ documentId: randomUUID(), sha256: 'a'.repeat(64) }], reason: 'Synthetic recovery proposal for testing',
    powers: ['review_governance_recovery'], effectiveAt: '2026-01-01T00:00:00Z', expiresAt: '2027-01-01T00:00:00Z',
    namedApproverIds: [U.vp, U.treasurer],
  }, parentOf, audit))
  const read = (who: string) => k.as(who)((tx) => readParentTrusteeshipProposals(tx, clock, actor(who), ORG_B))
  const input = { proposalId: saved.versionId, proposalContentSha256: saved.contentSha256 }
  const accept = (who: string, supplied = input, deps = clock) =>
    k.as(who)((tx) => acceptParentTrusteeship(tx, deps, actor(who), ORG_B, supplied, parentOf, audit))
  expect(await read(U.steward)).toEqual([])
  expect(await read(U.member)).toMatchObject([{ canAccept: false, acceptance: null, grantsAuthority: false }])
  await expect(accept(U.member)).rejects.toThrow('PARENT_TRUSTEESHIP_INDEPENDENT_REVIEW_REQUIRED')

  for (const approverUserId of [U.vp, U.treasurer]) {
    await k.as(approverUserId)((tx) => recordApprovalDecision(tx, k.deps, {
      organizationId: ORG, approvalRequestId: saved.approvalRequestId!, approverUserId, decision: 'approved',
    }))
  }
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
  expect(await k.as(U.president, ORG_B)((tx) => tx.query('SELECT 1 FROM public.ue_authority_mandates WHERE organization_id = $1 AND principal_user_id = $2', [ORG_B, U.member])))
    .toMatchObject({ rows: [] })
})
