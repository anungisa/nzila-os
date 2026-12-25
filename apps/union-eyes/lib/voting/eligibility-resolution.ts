/**
 * The voter list of a DRAFT session after its snapshot: who is on it, and the decision a person takes on a voter the snapshot
 * could not decide or refused.
 *
 * The list is append-only (the runtime holds INSERT and SELECT on it, nothing more). A decision is therefore a new entry with
 * its basis, evidence and reason; the newest entry of a member answers everywhere (voting-service.ts, governed-matters/store.ts)
 * and the snapshot entry stays readable underneath it. Nobody decides their own entry, and the list locks when the session opens.
 */
import { sql } from 'drizzle-orm'
import { ApiError } from '@/lib/api/errors'
import { persistAtomicAudit } from '@/lib/audit/atomic-audit'
import type { RLSTx } from '@/lib/db/with-rls-context'
import type { EligibilityResolutionInput, VoterListState } from './eligibility-resolution-contract'

export { eligibilityResolutionInput, RESOLUTION_BASES, VOTER_LIST_STATES, type EligibilityResolutionInput, type VoterListState } from './eligibility-resolution-contract'

const rows = <T>(r: unknown): T[] => (Array.isArray(r) ? r : ((r as { rows?: T[] }).rows ?? [])) as T[]

const PAGE_SIZE = 50

/** Membership facts and the voter list drawn from them are kept by membership administrators, as the storage policy also says. */
export async function requireRosterAdministratorIn(tx: RLSTx, organizationId: string): Promise<void> {
  const [row] = rows<{ allowed: boolean }>(
    await tx.execute(sql`SELECT user_management.auth_business_org_authorized(${organizationId}::uuid, ARRAY['admin']::text[]) AS allowed`),
  )
  if (row?.allowed !== true) throw ApiError.forbidden('Only an administrator of this organization’s membership can read or decide the voter list.')
}

const newestEntries = (sessionId: string) => sql`(SELECT DISTINCT ON (ve.member_id) ve.member_id, ve.is_eligible, ve.eligibility_reason, ve.voter_metadata, ve.created_at
    FROM public.voter_eligibility ve WHERE ve.session_id = ${sessionId}::uuid ORDER BY ve.member_id, ve.created_at DESC, ve.id DESC)`

export interface VoterListEntry {
  memberId: string
  name: string | null
  state: VoterListState
  reasons: string[]
  decidedBy: string | null
}
export interface VoterList {
  counts: Record<VoterListState, number>
  state: VoterListState
  page: number
  pageSize: number
  entries: VoterListEntry[]
}

const stateOf = (eligible: boolean | null): VoterListState => (eligible === null ? 'undecided' : eligible ? 'eligible' : 'not_eligible')

export async function readVoterListIn(tx: RLSTx, organizationId: string, sessionId: string, query: { state: VoterListState; page: number }): Promise<VoterList> {
  await requireRosterAdministratorIn(tx, organizationId)
  const [session] = rows<{ id: string }>(
    await tx.execute(sql`SELECT id::text FROM public.voting_sessions WHERE id=${sessionId}::uuid AND organization_id=${organizationId}::uuid`),
  )
  if (!session) throw ApiError.notFound('Voting session')
  const tally = rows<{ eligible: boolean | null; n: number }>(
    await tx.execute(sql`SELECT e.is_eligible AS eligible, count(*)::int AS n FROM ${newestEntries(sessionId)} e GROUP BY e.is_eligible`),
  )
  const counts: VoterList['counts'] = { undecided: 0, eligible: 0, not_eligible: 0 }
  for (const t of tally) counts[stateOf(t.eligible)] = Number(t.n)
  const wanted = query.state === 'undecided' ? sql`e.is_eligible IS NULL` : query.state === 'eligible' ? sql`e.is_eligible IS TRUE` : sql`e.is_eligible IS FALSE`
  const found = rows<{ memberId: string; name: string | null; eligible: boolean | null; metadata: Record<string, unknown> | null }>(
    await tx.execute(sql`SELECT e.member_id::text AS "memberId", m.name, e.is_eligible AS eligible, e.voter_metadata AS metadata
      FROM ${newestEntries(sessionId)} e JOIN public.organization_members m ON m.id = e.member_id
      WHERE ${wanted} ORDER BY m.name NULLS LAST, e.member_id LIMIT ${PAGE_SIZE} OFFSET ${(query.page - 1) * PAGE_SIZE}`),
  )
  return {
    counts,
    state: query.state,
    page: query.page,
    pageSize: PAGE_SIZE,
    entries: found.map((row) => {
      const snapshot = row.metadata?.snapshot as { reasons?: string[] } | undefined
      const resolution = row.metadata?.resolution as { decidedBy?: string } | undefined
      return { memberId: row.memberId, name: row.name, state: stateOf(row.eligible), reasons: snapshot?.reasons ?? [], decidedBy: resolution?.decidedBy ?? null }
    }),
  }
}

export async function resolveVoterIn(
  tx: RLSTx,
  actor: { organizationId: string; userId: string },
  sessionId: string,
  input: EligibilityResolutionInput,
): Promise<{ memberId: string; state: VoterListState; eligible: number }> {
  await requireRosterAdministratorIn(tx, actor.organizationId)
  const [session] = rows<{ status: string }>(
    await tx.execute(sql`SELECT status FROM public.voting_sessions WHERE id=${sessionId}::uuid AND organization_id=${actor.organizationId}::uuid FOR UPDATE`),
  )
  if (!session) throw ApiError.notFound('Voting session')
  if (session.status !== 'draft') throw ApiError.conflict('The voter list cannot change once the session has opened.', { code: 'INSTRUMENT_LOCKED' })
  const [entry] = rows<{ userId: string; eligible: boolean | null; metadata: Record<string, unknown> | null }>(
    await tx.execute(sql`SELECT m.user_id AS "userId", e.is_eligible AS eligible, e.voter_metadata AS metadata
      FROM ${newestEntries(sessionId)} e JOIN public.organization_members m ON m.id = e.member_id AND m.organization_id = ${actor.organizationId}::uuid
      WHERE e.member_id = ${input.memberId}::uuid`),
  )
  if (!entry) throw ApiError.notFound('Voter list entry')
  if (entry.userId === actor.userId) throw ApiError.conflict('Nobody decides their own place on a voter list. Another administrator must.', { code: 'OWN_ELIGIBILITY' })
  if (entry.eligible === input.eligible) throw ApiError.conflict('The voter list already says so.', { code: 'ALREADY_DECIDED' })
  const from = stateOf(entry.eligible)
  const metadata = {
    snapshot: entry.metadata?.snapshot ?? null,
    resolution: { basis: input.basis, evidenceRef: input.evidenceRef, reason: input.reason, decidedBy: actor.userId, from },
  }
  await tx.execute(sql`INSERT INTO public.voter_eligibility (session_id, member_id, is_eligible, eligibility_reason, verification_status, voter_metadata, created_at)
    VALUES (${sessionId}::uuid, ${input.memberId}::uuid, ${input.eligible}, ${`${input.basis}: ${input.reason}`},
      ${input.eligible ? 'verified' : 'rejected'}, ${JSON.stringify(metadata)}::jsonb, clock_timestamp())`)
  const [total] = rows<{ n: number }>(await tx.execute(sql`SELECT count(*)::int AS n FROM ${newestEntries(sessionId)} e WHERE e.is_eligible IS TRUE`))
  await tx.execute(sql`UPDATE public.voting_sessions SET total_eligible_voters=${Number(total.n)}, updated_at=now() WHERE id=${sessionId}::uuid AND organization_id=${actor.organizationId}::uuid`)
  await persistAtomicAudit(tx, {
    organizationId: actor.organizationId,
    userId: actor.userId,
    action: 'voting_session.voter_resolved',
    resourceType: 'voting_sessions',
    resourceId: sessionId,
    details: { memberId: input.memberId, from, to: stateOf(input.eligible), basis: input.basis, evidenceRef: input.evidenceRef },
  })
  return { memberId: input.memberId, state: stateOf(input.eligible), eligible: Number(total.n) }
}

/** What decides whether a draft may open, read from storage in the transaction that opens it. */
export async function readOpeningFactsIn(tx: RLSTx, sessionId: string): Promise<{ options: number; listed: number; undecided: number }> {
  const [row] = rows<{ options: number; listed: number; undecided: number }>(
    await tx.execute(sql`SELECT (SELECT count(*)::int FROM public.voting_options WHERE session_id=${sessionId}::uuid) AS options,
      count(*)::int AS listed, count(*) FILTER (WHERE e.is_eligible IS NULL)::int AS undecided FROM ${newestEntries(sessionId)} e`),
  )
  return { options: Number(row.options), listed: Number(row.listed), undecided: Number(row.undecided) }
}
