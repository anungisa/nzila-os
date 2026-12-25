/**
 * Voter eligibility snapshot for a DRAFT voting session, derived from the membership facts as they stood at a cut-off
 * instant, by bargaining unit, under the rights policy the organization had adopted at that instant
 * (lib/membership/lifecycle/rights-policy.ts). Replaces hand-loaded eligibility.
 *
 * Fail closed: no policy adopted at the cut-off refuses the snapshot; a member whose determination requires review is
 * recorded as undecided (is_eligible NULL, verification pending) for a person to resolve (eligibility-resolution.ts), never
 * presumed either way; a snapshot is taken once per session and, like every eligibility row, is locked once the session opens.
 *   - A strike or ratification electorate is not an officer-election electorate: each session type takes only its own right.
 *   - Attendance the adopted policy requires (an information session) is supplied as an evidenced list for the event.
 *   - Two adopted policies that confer the right on different terms raise an exception; neither is picked.
 *   - Membership facts are readable by membership administrators only, so nobody else can take a snapshot: read as anyone
 *     else, every member would look undecided and the once-only list would be spent.
 * Employment is read as currently recorded (no employment history is kept); facts are read as recorded by the cut-off.
 */
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { ApiError } from '@/lib/api/errors'
import { persistAtomicAudit } from '@/lib/audit/atomic-audit'
import { sqlIn } from '@/lib/db/sql-in'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { determineMemberRights, RIGHTS_POLICY_KEY, RIGHTS_POLICY_SCHEMA, rightsPolicySchema, type EmploymentFact } from '@/lib/membership/lifecycle/rights-policy'
import { requireRosterAdministratorIn } from './eligibility-resolution'
import type { FactEvent } from '@/lib/membership/lifecycle/contract'

export const eligibilitySnapshotInput = z
  .object({
    cutoffAt: z.string().datetime({ offset: true }),
    right: z.enum(['democratic_vote', 'strike_ratification_vote', 'office_candidacy']),
    unitIds: z.array(z.guid()).max(50).optional(),
    excludeUnitIds: z.array(z.guid()).max(50).optional(),
    /** The evidenced attendance record of each attestation the adopted policy names: who attended, when, and where the record is. */
    attestations: z
      .array(
        z.object({
          name: z.string().regex(/^[a-z][a-z0-9_]{1,63}$/),
          heldAt: z.string().datetime({ offset: true }),
          evidenceRef: z.string().trim().min(3).max(200),
          memberIds: z.array(z.guid()).max(20_000).optional(),
          /** The same people by membership number, as an attendance sheet lists them. */
          membershipNumbers: z.array(z.string().trim().min(1).max(100)).max(20_000).optional(),
        }).strict().refine((a) => a.memberIds !== undefined || a.membershipNumbers !== undefined, 'an attendance record says who attended'),
      )
      .max(10)
      .refine((list) => new Set(list.map((a) => a.name)).size === list.length, 'each attestation once')
      .optional(),
  })
  .strict()
export type EligibilitySnapshotInput = z.infer<typeof eligibilitySnapshotInput>

const rows = <T>(r: unknown): T[] => (Array.isArray(r) ? r : ((r as { rows?: T[] }).rows ?? [])) as T[]
const MAX_MEMBERS = 20_000
const INSERT_BATCH = 1_000
const STRIKE_OR_RATIFICATION = ['ratification', 'strike_authorization']

/** Canonical text of a rule, so two policies written in a different order still compare equal. */
const ruleText = (rule: unknown) => {
  const text = (condition: Record<string, unknown>) =>
    JSON.stringify(Object.keys(condition).sort().map((key) => [key, Array.isArray(condition[key]) ? [...(condition[key] as unknown[])].sort() : condition[key]]))
  return JSON.stringify(((rule as { allOf?: Record<string, unknown>[] } | undefined)?.allOf ?? []).map(text).sort())
}

export interface EligibilitySnapshot {
  sessionId: string
  cutoffAt: string
  right: EligibilitySnapshotInput['right']
  policyVersion: number
  eligible: number
  notEligible: number
  requiresReview: number
  escalations: Array<{ memberId: string; reasons: string[] }>
}

/** The one current member each number names. A number that names nobody, or two people, refuses the whole record: a guess would change who may vote. */
async function membersByNumberIn(tx: RLSTx, organizationId: string, numbers: string[]): Promise<Map<string, string>> {
  if (numbers.length === 0) return new Map()
  const found = rows<{ number: string; id: string }>(
    await tx.execute(sql`SELECT m.membership_number AS number, m.id::text FROM public.organization_members m
      WHERE m.organization_id=${organizationId}::uuid AND m.deleted_at IS NULL
        AND m.membership_number IN (SELECT jsonb_array_elements_text(${JSON.stringify(numbers)}::jsonb))`),
  )
  const members = new Map(found.map((m) => [m.number, m.id]))
  const unresolved = numbers.filter((n) => !members.has(n) || found.filter((m) => m.number === n).length > 1)
  if (unresolved.length > 0)
    throw ApiError.badRequest('The attendance record holds a membership number that does not name exactly one member.', { code: 'ATTENDANCE_NUMBER_UNRESOLVED', membershipNumbers: unresolved.slice(0, 50) })
  return members
}

export async function deriveEligibilitySnapshotIn(
  tx: RLSTx,
  actor: { organizationId: string; userId: string },
  sessionId: string,
  input: EligibilitySnapshotInput,
): Promise<EligibilitySnapshot> {
  await requireRosterAdministratorIn(tx, actor.organizationId)
  const cutoff = new Date(input.cutoffAt)
  const [session] = rows<{ status: string; type: string }>(
    await tx.execute(sql`SELECT status, type FROM public.voting_sessions WHERE id=${sessionId}::uuid AND organization_id=${actor.organizationId}::uuid FOR UPDATE`),
  )
  if (!session) throw ApiError.notFound('Voting session')
  if (session.status !== 'draft') throw ApiError.conflict('Eligibility cannot change once the session has opened.', { code: 'INSTRUMENT_LOCKED' })
  if (STRIKE_OR_RATIFICATION.includes(session.type) !== (input.right === 'strike_ratification_vote'))
    throw ApiError.badRequest('A strike or ratification vote takes the strike and ratification electorate, and no other vote does.', { code: 'RIGHT_DOES_NOT_FIT_SESSION' })
  const [db] = rows<{ now: string }>(await tx.execute(sql`SELECT transaction_timestamp() AS now`))
  if (cutoff.getTime() > new Date(db.now).getTime()) throw ApiError.badRequest('The cut-off must not be in the future.')
  const [existing] = rows<{ n: number }>(await tx.execute(sql`SELECT count(*)::int AS n FROM public.voter_eligibility WHERE session_id=${sessionId}::uuid`))
  if (Number(existing.n) > 0) throw ApiError.conflict('This session already has an eligibility list.', { code: 'ELIGIBILITY_ALREADY_RECORDED' })

  const adoptedPolicies = rows<{ id: string; key: string; version: number; content: unknown }>(
    await tx.execute(sql`SELECT DISTINCT ON (instrument_key) id::text, instrument_key AS key, version, content FROM public.ue_governance_instrument_versions
      WHERE organization_id=${actor.organizationId}::uuid AND instrument_kind='policy'
        AND (instrument_key=${RIGHTS_POLICY_KEY} OR content->>'schema'=${RIGHTS_POLICY_SCHEMA})
        AND approved_at IS NOT NULL AND approved_at <= ${cutoff.toISOString()}::timestamptz
      ORDER BY instrument_key, version DESC`),
  )
  const policy = adoptedPolicies.find((p) => p.key === RIGHTS_POLICY_KEY)
  if (!policy) throw ApiError.conflict('No rights policy was adopted at the cut-off; eligibility cannot be derived.', { code: 'NO_ADOPTED_RIGHTS_POLICY' })
  const ruleOf = (content: unknown) => {
    const parsed = rightsPolicySchema.safeParse(content)
    return parsed.success ? parsed.data.rights[input.right] : undefined
  }
  const conflicting = adoptedPolicies.filter((p) => p !== policy && ruleOf(p.content) && ruleText(ruleOf(p.content)) !== ruleText(ruleOf(policy.content)))
  if (conflicting.length > 0)
    throw ApiError.conflict('Two adopted policies confer this right on different terms. Settle which one applies before taking the snapshot.', {
      code: 'CONFLICTING_RIGHTS_POLICIES',
      policies: [policy, ...conflicting].map((p) => ({ key: p.key, version: p.version })),
    })

  const include = input.unitIds?.length ? input.unitIds : null
  const exclude = input.excludeUnitIds ?? []
  const members = rows<{ id: string; userId: string }>(
    await tx.execute(sql`SELECT m.id::text, m.user_id AS "userId" FROM public.organization_members m
      WHERE m.organization_id=${actor.organizationId}::uuid AND m.deleted_at IS NULL AND m.created_at <= ${cutoff.toISOString()}::timestamptz
        AND (${include === null} OR EXISTS (SELECT FROM public.member_employment e WHERE e.organization_id=m.organization_id AND e.member_id=m.id
              AND ${sqlIn(sql`e.bargaining_unit_id`, include ?? [])}))
        AND NOT EXISTS (SELECT FROM public.member_employment e WHERE e.organization_id=m.organization_id AND e.member_id=m.id
              AND ${sqlIn(sql`e.bargaining_unit_id`, exclude)})
      ORDER BY m.id LIMIT ${MAX_MEMBERS + 1}`),
  )
  if (members.length > MAX_MEMBERS) throw ApiError.badRequest('The membership is too large for one snapshot; narrow it by bargaining unit.')

  const facts = rows<Pick<FactEvent, 'facet' | 'value' | 'reviewState'> & { memberUserId: string; until: string | null }>(
    await tx.execute(sql`SELECT * FROM (
        SELECT DISTINCT ON (member_user_id, facet) member_user_id AS "memberUserId", facet, value, review_state AS "reviewState", effective_until AS until
          FROM public.ue_member_lifecycle_events
         WHERE organization_id=${actor.organizationId}::uuid AND effective_from <= ${cutoff.toISOString()}::timestamptz
           AND recorded_at <= ${cutoff.toISOString()}::timestamptz
         ORDER BY member_user_id, facet, effective_from DESC, revision DESC) latest
      WHERE until IS NULL OR until > ${cutoff.toISOString()}::timestamptz`),
  )
  const employment = rows<EmploymentFact & { memberId: string }>(
    await tx.execute(sql`SELECT member_id::text AS "memberId", bargaining_unit_id::text AS "bargainingUnitId",
        employment_status::text AS "employmentStatus", employment_type::text AS "employmentType"
      FROM public.member_employment WHERE organization_id=${actor.organizationId}::uuid`),
  )
  const factsBy = new Map<string, typeof facts>()
  for (const f of facts) factsBy.set(f.memberUserId, [...(factsBy.get(f.memberUserId) ?? []), f])
  const byNumber = await membersByNumberIn(tx, actor.organizationId, [...new Set((input.attestations ?? []).flatMap((a) => a.membershipNumbers ?? []))])
  const attended = (input.attestations ?? []).map((a) => ({
    name: a.name,
    members: new Set([...(a.memberIds ?? []).map((id) => id.toLowerCase()), ...(a.membershipNumbers ?? []).map((n) => byNumber.get(n)!)]),
  }))
  for (const record of input.attestations ?? [])
    if (new Date(record.heldAt).getTime() > cutoff.getTime()) throw ApiError.badRequest('An attendance record cannot be later than the cut-off.', { attestation: record.name })
  const named = [...new Set(attended.flatMap((a) => [...a.members]))]
  if (named.length > 0) {
    const [known] = rows<{ n: number }>(
      await tx.execute(sql`SELECT count(*)::int AS n FROM public.organization_members m
        WHERE m.organization_id=${actor.organizationId}::uuid AND m.id IN (SELECT value::uuid FROM jsonb_array_elements_text(${JSON.stringify(named)}::jsonb))`),
    )
    if (Number(known.n) !== named.length) throw ApiError.badRequest('The attendance record names someone who is not on this organization’s roster.')
  }
  const employmentBy = new Map<string, EmploymentFact[]>()
  for (const e of employment) employmentBy.set(e.memberId, [...(employmentBy.get(e.memberId) ?? []), e])

  let eligible = 0, notEligible = 0, requiresReview = 0
  const escalations: EligibilitySnapshot['escalations'] = []
  const adopted = { version: policy.version, versionId: policy.id, content: policy.content }
  const attestationSources = (input.attestations ?? []).map((a) => ({ name: a.name, heldAt: new Date(a.heldAt).toISOString(), evidenceRef: a.evidenceRef }))
  const entries: Array<{ member_id: string; is_eligible: boolean | null; reason: string; status: string; metadata: unknown }> = []
  for (const member of members) {
    const determination = determineMemberRights({
      facts: factsBy.get(member.userId) ?? [],
      employment: employmentBy.get(member.id) ?? [],
      policy: adopted,
      unitIds: include ?? undefined,
      attestations: new Map(attended.map((a) => [a.name, a.members.has(member.id)])),
    }).find((d) => d.right === input.right)!
    const outcome = determination.outcome === 'eligible' ? 'eligible' : determination.outcome === 'not_eligible' ? 'not_eligible' : 'requires_review'
    if (outcome === 'eligible') eligible++
    else if (outcome === 'not_eligible') notEligible++
    else {
      requiresReview++
      if (escalations.length < 200) escalations.push({ memberId: member.id, reasons: determination.reasons })
    }
    const snapshot = { cutoffAt: cutoff.toISOString(), right: input.right, policyVersion: policy.version, policyVersionId: policy.id, unitIds: include, excludedUnitIds: exclude, outcome, reasons: determination.reasons,
      ...(attestationSources.length ? { attestations: attestationSources } : {}) }
    entries.push({
      member_id: member.id,
      is_eligible: outcome === 'eligible' ? true : outcome === 'not_eligible' ? false : null,
      reason: `member-rights policy v${policy.version} at ${cutoff.toISOString()}: ${outcome}${determination.reasons.length ? ` (${determination.reasons.join(', ')})` : ''}`,
      status: outcome === 'eligible' ? 'verified' : outcome === 'not_eligible' ? 'rejected' : 'pending',
      metadata: { snapshot },
    })
  }
  for (let at = 0; at < entries.length; at += INSERT_BATCH)
    await tx.execute(sql`INSERT INTO public.voter_eligibility (session_id, member_id, is_eligible, eligibility_reason, verification_status, voter_metadata)
      SELECT ${sessionId}::uuid, e.member_id, e.is_eligible, e.reason, e.status, e.metadata
        FROM jsonb_to_recordset(${JSON.stringify(entries.slice(at, at + INSERT_BATCH))}::jsonb)
          AS e(member_id uuid, is_eligible boolean, reason text, status text, metadata jsonb)`)
  await tx.execute(sql`UPDATE public.voting_sessions SET total_eligible_voters=${eligible}, updated_at=now() WHERE id=${sessionId}::uuid AND organization_id=${actor.organizationId}::uuid`)
  await persistAtomicAudit(tx, {
    organizationId: actor.organizationId,
    userId: actor.userId,
    action: 'voting_session.eligibility_snapshot',
    resourceType: 'voting_sessions',
    resourceId: sessionId,
    details: { cutoffAt: cutoff.toISOString(), right: input.right, policyVersion: policy.version, unitIds: include, excludedUnitIds: exclude, eligible, notEligible, requiresReview,
      attestations: attestationSources.map((a, i) => ({ ...a, attended: attended[i].members.size })) },
  })
  return { sessionId, cutoffAt: cutoff.toISOString(), right: input.right, policyVersion: policy.version, eligible, notEligible, requiresReview, escalations }
}
