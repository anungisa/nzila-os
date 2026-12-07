/**
 * The auth-plane member revocation a tenant exit uses (OPS-07): every membership row of the organization is offboarded through the
 * one existing enforcement primitive, revokeMemberAccess (sessions, platform-auth membership, local row, each idempotent and fail
 * closed). A membership whose platform-auth membership could not be disabled counts as remaining, so the exit refuses to record
 * access as revoked. It reads the organization's membership rows in the exit's own tenant transaction.
 */
import { sql } from 'drizzle-orm'
import type { RLSTx } from '@/lib/db/with-rls-context'
import { revokeMemberAccess } from '@/lib/services/member-access-revocation-service'
import type { MemberAccessRevoker } from './programme'

export function memberAccessRevoker(tx: RLSTx, revoke: typeof revokeMemberAccess = revokeMemberAccess): MemberAccessRevoker {
  return async (organizationId, actorUserId) => {
    const found = await tx.execute(sql`SELECT id::text, user_id FROM public.organization_members
      WHERE organization_id = ${organizationId}::uuid AND user_id IS NOT NULL ORDER BY (user_id = ${actorUserId}), id`)
    const members = (Array.isArray(found) ? found : (found as { rows: unknown[] }).rows) as { id: string; user_id: string }[]
    let remaining = 0
    // The acting administrator is ordered last, so every other member is offboarded while the actor's own access still holds.
    for (const member of members) {
      const result = await revoke({ membershipId: member.id, authUserId: member.user_id, organizationId, newLocalStatus: 'inactive', actorUserId })
      if (!result.authMembershipDisabled) remaining++
    }
    return { live: members.length, remaining }
  }
}
