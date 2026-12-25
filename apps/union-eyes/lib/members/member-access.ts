/**
 * Ending and restoring a member's access to one organization, by that organization's own administrator.
 *
 * The enforcement is the one revocation service every other caller uses (sessions, the durable membership, the directory row, each audited and
 * safe to repeat). This module adds only who may ask: the same live membership administrator who records membership facts, never for their own
 * membership, and never to bring back someone who holds an office, which needs an approval by somebody else.
 */
import { and, eq, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { organizationMembers } from '@/db/schema'
import { ApiError, ErrorCode } from '@/lib/api/errors'
import { withRLSContext } from '@/lib/db/with-rls-context'
import { drizzleExecutor } from '@/lib/authority/store/route-adapter'
import { organizationMemberAdminIn } from '@/lib/membership/lifecycle/service'
import { isPrivilegedRole } from './privileged-role'
import { reactivateMemberAccess, revokeMemberAccess } from '@/lib/services/member-access-revocation-service'

export const memberAccessCommand = z.object({
  action: z.enum(['end', 'restore']),
  reason: z.string().trim().min(3).max(500),
}).strict()
export type MemberAccessCommand = z.infer<typeof memberAccessCommand>

export interface MemberAccessView {
  memberId: string
  /** `ended`: the person can no longer enter this organization. Their record, cases and history stay. */
  access: 'open' | 'ended'
  own: boolean
  /** Holds an officer role or above: their access can be ended here, and is not restored here. */
  office: boolean
}

type Actor = { organizationId: string; userId: string }

async function target(actor: Actor, membershipId: string) {
  if (!z.guid().safeParse(membershipId).success) throw ApiError.notFound('Member')
  return withRLSContext({ organizationId: actor.organizationId }, async (tx) => {
    await organizationMemberAdminIn(tx, { organizationId: actor.organizationId, actorUserId: actor.userId }, false)
    const [row] = await tx
      .select({ id: organizationMembers.id, userId: organizationMembers.userId, status: organizationMembers.status, role: organizationMembers.role })
      .from(organizationMembers)
      .where(and(eq(organizationMembers.id, membershipId), eq(organizationMembers.organizationId, actor.organizationId), isNull(organizationMembers.deletedAt)))
      .limit(1)
    if (!row) throw ApiError.notFound('Member')
    // Access is decided on the canonical membership's title, which an accepted invitation can raise without touching the directory row: whoever
    // holds an office in either record holds an office.
    const { rows: titles } = await drizzleExecutor(tx).query<{ role: string | null }>(
      'SELECT role FROM user_management.ue_authority_membership_rows($1::uuid,$2::text[])', [actor.organizationId, [row.userId]])
    const { role, ...person } = row
    return { ...person, office: isPrivilegedRole(role) || titles.some((held) => isPrivilegedRole(held.role)) }
  })
}

export async function readMemberAccess(actor: Actor, membershipId: string): Promise<MemberAccessView> {
  const row = await target(actor, membershipId)
  return { memberId: row.id, access: row.status === 'inactive' ? 'ended' : 'open', own: row.userId === actor.userId, office: row.office }
}

export async function changeMemberAccess(actor: Actor, membershipId: string, command: MemberAccessCommand): Promise<MemberAccessView> {
  const row = await target(actor, membershipId)
  if (row.userId === actor.userId) throw ApiError.conflict('Another administrator must change your own access')
  const ended = row.status === 'inactive'
  const view = (access: MemberAccessView['access']): MemberAccessView => ({ memberId: row.id, access, own: false, office: row.office })
  const input = { membershipId: row.id, authUserId: row.userId, organizationId: actor.organizationId, actorUserId: actor.userId, reason: command.reason }

  // Repeated on purpose when access already ended: an earlier attempt may have stopped part-way, and ending it again is safe.
  if (command.action === 'end') {
    const result = await revokeMemberAccess({ ...input, newLocalStatus: 'inactive', sessionScope: 'organization' })
    if (!result.success) throw new ApiError(ErrorCode.EXTERNAL_SERVICE_ERROR, 'This person’s access was not fully ended. End it again now.')
    return view('ended')
  }

  if (!ended) throw ApiError.conflict('This person’s access has not ended')
  if (row.office) throw ApiError.conflict('Restoring the access of someone who holds an office needs an independent approval')
  const result = await reactivateMemberAccess(input)
  if (result.success) return view('open')
  if (typeof result.dormantAuthority === 'number' && result.dormantAuthority > 0)
    throw ApiError.conflict('This person still holds mandates, delegations or case assignments from before. End each of them through governance, then restore access.')
  if (result.errors.some((error) => error.includes('auth_membership_row_not_found')))
    throw ApiError.conflict('This person has no account here. Send them an invitation instead.')
  throw new ApiError(ErrorCode.EXTERNAL_SERVICE_ERROR, 'This person’s access could not be restored. Nothing changed. Try again.')
}
